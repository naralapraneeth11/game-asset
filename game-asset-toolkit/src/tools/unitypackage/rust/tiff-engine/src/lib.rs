//! TIFF textures for the Unitypackage tools.
//!
//! A plain `wasm32-unknown-unknown` library with a C ABI, like the other
//! engines: JavaScript copies a file in, `tiff_decode` reads its first image
//! with the `tiff` crate (LZW, Deflate, PackBits and JPEG compression; strips
//! or tiles; 1 to 32 bits) and leaves it as 8-bit RGBA for `output_ptr`.

use std::cell::RefCell;
use std::io::Cursor;

use tiff::decoder::{Decoder, DecodingResult, Limits};
use tiff::tags::Tag;
use tiff::ColorType;

const ABI_VERSION: u32 = 1;
/// The largest side accepted, which keeps the RGBA output under 1 GiB.
const MAX_SIDE: u32 = 16384;

thread_local! {
    static OUTPUT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

#[no_mangle]
pub extern "C" fn abi_version() -> u32 { ABI_VERSION }

#[no_mangle]
pub extern "C" fn tiff_alloc(len: usize) -> *mut u8 {
    let mut buffer: Vec<u8> = Vec::new();
    if buffer.try_reserve_exact(len.max(1)).is_err() { return std::ptr::null_mut(); }
    buffer.resize(len.max(1), 0);
    Box::into_raw(buffer.into_boxed_slice()) as *mut u8
}

/// # Safety
/// `ptr` and `len` must come from `tiff_alloc`.
#[no_mangle]
pub unsafe extern "C" fn tiff_free(ptr: *mut u8, len: usize) {
    if !ptr.is_null() { drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len.max(1)))); }
}

#[no_mangle]
pub extern "C" fn output_ptr() -> *const u8 { OUTPUT.with(|output| output.borrow().as_ptr()) }

/// Decodes the TIFF in `ptr`. On success the output holds width and height
/// (little-endian u32 each) and then the RGBA pixels, and 0 is returned.
/// -1: not a TIFF or damaged; -2: a kind of TIFF this can't convert;
/// -3: larger than 16384 pixels on a side.
///
/// # Safety
/// `ptr` must point to `len` readable bytes.
#[no_mangle]
pub unsafe extern "C" fn tiff_decode(ptr: *const u8, len: usize) -> i32 {
    let bytes = std::slice::from_raw_parts(ptr, len);
    match decode(bytes) {
        Ok((width, height, rgba)) => {
            OUTPUT.with(|output| {
                let mut output = output.borrow_mut();
                output.clear();
                output.extend_from_slice(&width.to_le_bytes());
                output.extend_from_slice(&height.to_le_bytes());
                output.extend_from_slice(&rgba);
            });
            0
        }
        Err(code) => code,
    }
}

/// Every sample as a value from 0 to 1.
fn normalized(result: DecodingResult, bits: u8) -> Vec<f32> {
    let max = |b: u8| ((1u64 << b.min(63)) - 1) as f32;
    match result {
        DecodingResult::U8(v) => v.into_iter().map(|x| x as f32 / max(bits.min(8))).collect(),
        DecodingResult::U16(v) => v.into_iter().map(|x| x as f32 / 65535.0).collect(),
        DecodingResult::U32(v) => v.into_iter().map(|x| x as f32 / u32::MAX as f32).collect(),
        DecodingResult::U64(v) => v.into_iter().map(|x| x as f32 / u64::MAX as f32).collect(),
        DecodingResult::I8(v) => v.into_iter().map(|x| (x as f32 / 127.0).max(0.0)).collect(),
        DecodingResult::I16(v) => v.into_iter().map(|x| (x as f32 / 32767.0).max(0.0)).collect(),
        DecodingResult::I32(v) => v.into_iter().map(|x| (x as f32 / i32::MAX as f32).max(0.0)).collect(),
        DecodingResult::I64(v) => v.into_iter().map(|x| (x as f32 / i64::MAX as f32).max(0.0)).collect(),
        DecodingResult::F16(v) => v.into_iter().map(|x| f32::from(x)).collect(),
        DecodingResult::F32(v) => v,
        DecodingResult::F64(v) => v.into_iter().map(|x| x as f32).collect(),
    }
}

/// Samples below 8 bits come packed, each row starting on a byte.
fn unpack(packed: &[u8], width: usize, height: usize, channels: usize, bits: u8) -> Vec<u8> {
    let row = (width * channels * bits as usize).div_ceil(8);
    let mut out = Vec::with_capacity(width * height * channels);
    for y in 0..height {
        let line = &packed[(y * row).min(packed.len())..((y + 1) * row).min(packed.len())];
        for i in 0..width * channels {
            let bit = i * bits as usize;
            let byte = line.get(bit / 8).copied().unwrap_or(0);
            let shift = 8 - bits as usize - (bit % 8);
            out.push((byte >> shift) & ((1u16 << bits) - 1) as u8);
        }
    }
    out
}

/// The `tiff` crate reads palette images only at some bit depths. A copy
/// with the first IFD's PhotometricInterpretation set to BlackIsZero reads
/// as gray indices, which `decode` maps through the ColorMap itself.
fn palette_as_gray(bytes: &[u8]) -> Option<Vec<u8>> {
    let little = match bytes.get(0..4)? { b"II*\0" => true, b"MM\0*" => false, _ => return None };
    let u16_at = |at: usize| bytes.get(at..at + 2).map(|b| if little { u16::from_le_bytes([b[0], b[1]]) } else { u16::from_be_bytes([b[0], b[1]]) });
    let u32_at = |at: usize| bytes.get(at..at + 4).map(|b| if little { u32::from_le_bytes([b[0], b[1], b[2], b[3]]) } else { u32::from_be_bytes([b[0], b[1], b[2], b[3]]) });
    let ifd = u32_at(4)? as usize;
    let count = u16_at(ifd)? as usize;
    for entry in 0..count {
        let at = ifd + 2 + entry * 12;
        if u16_at(at)? == 262 && u16_at(at + 8)? == 3 {
            let mut copy = bytes.to_vec();
            let one = if little { [1, 0] } else { [0, 1] };
            copy[at + 8..at + 10].copy_from_slice(&one);
            return Some(copy);
        }
    }
    None
}

/// A TIFF's first IFD, read just far enough to split a planar image.
struct Ifd { little: bool, entries: Vec<(u16, u16, u32, Vec<u32>)> }

impl Ifd {
    fn read(bytes: &[u8]) -> Option<Ifd> {
        let little = match bytes.get(0..4)? { b"II*\0" => true, b"MM\0*" => false, _ => return None };
        let u16_at = |at: usize| bytes.get(at..at + 2).map(|b| if little { u16::from_le_bytes([b[0], b[1]]) } else { u16::from_be_bytes([b[0], b[1]]) });
        let u32_at = |at: usize| bytes.get(at..at + 4).map(|b| if little { u32::from_le_bytes([b[0], b[1], b[2], b[3]]) } else { u32::from_be_bytes([b[0], b[1], b[2], b[3]]) });
        let ifd = u32_at(4)? as usize;
        let count = u16_at(ifd)? as usize;
        let mut entries = Vec::with_capacity(count);
        for entry in 0..count {
            let at = ifd + 2 + entry * 12;
            let (tag, kind, n) = (u16_at(at)?, u16_at(at + 2)?, u32_at(at + 4)?);
            let size = match kind { 1 | 2 | 6 | 7 => 1, 3 | 8 => 2, 4 | 9 | 11 => 4, _ => 8 } as usize;
            let total = size * n as usize;
            let base = if total <= 4 { at + 8 } else { u32_at(at + 8)? as usize };
            let values = (0..(n as usize).min(1 << 20)).filter_map(|i| match size { 1 => bytes.get(base + i).map(|&b| b as u32), 2 => u16_at(base + i * 2).map(u32::from), 4 => u32_at(base + i * 4), _ => None }).collect();
            entries.push((tag, kind, n, values));
        }
        Some(Ifd { little, entries })
    }
    fn get(&self, tag: u16) -> Option<&Vec<u32>> { self.entries.iter().find(|e| e.0 == tag).map(|e| &e.3) }
    fn one(&self, tag: u16) -> Option<u32> { self.get(tag).and_then(|v| v.first().copied()) }
}

/// A one-sample TIFF for plane `plane` of a planar image: the original bytes
/// with a new first IFD that lists only that plane's strips or tiles.
fn plane_file(bytes: &[u8], ifd: &Ifd, plane: usize, samples: usize) -> Option<Vec<u8>> {
    let tiled = ifd.get(324).is_some();
    let (offsets_tag, counts_tag) = if tiled { (324, 325) } else { (273, 279) };
    let offsets = ifd.get(offsets_tag)?;
    let counts = ifd.get(counts_tag)?;
    let per_plane = offsets.len() / samples;
    if per_plane == 0 || counts.len() < offsets.len() { return None; }
    let range = plane * per_plane..(plane + 1) * per_plane;
    let mut tags: Vec<(u16, u16, Vec<u32>)> = vec![
        (256, 4, vec![ifd.one(256)?]), (257, 4, vec![ifd.one(257)?]),
        (258, 3, vec![*ifd.get(258)?.get(plane).or(ifd.get(258)?.first())?]),
        (259, 3, vec![ifd.one(259).unwrap_or(1)]), (262, 3, vec![1]),
        (offsets_tag, 4, offsets[range.clone()].to_vec()), (277, 3, vec![1]),
        (counts_tag, 4, counts[range].to_vec()), (284, 3, vec![1]),
    ];
    if !tiled { tags.push((278, 4, vec![ifd.one(278).unwrap_or(u32::MAX)])); }
    if let Some(p) = ifd.one(317) { tags.push((317, 3, vec![p])); }
    if tiled { tags.push((322, 4, vec![ifd.one(322)?])); tags.push((323, 4, vec![ifd.one(323)?])); }
    if let Some(f) = ifd.get(339) { tags.push((339, 3, vec![*f.get(plane).or(f.first())?])); }
    tags.sort_by_key(|t| t.0);
    let little = ifd.little;
    let mut out = bytes.to_vec();
    while out.len() % 2 != 0 { out.push(0); }
    let put16 = |out: &mut Vec<u8>, v: u16| out.extend_from_slice(&if little { v.to_le_bytes() } else { v.to_be_bytes() });
    let put32 = |out: &mut Vec<u8>, v: u32| out.extend_from_slice(&if little { v.to_le_bytes() } else { v.to_be_bytes() });
    let ifd_at = out.len() as u32;
    let data_at = ifd_at + 2 + 12 * tags.len() as u32 + 4;
    let mut data: Vec<u8> = Vec::new();
    put16(&mut out, tags.len() as u16);
    for (tag, kind, values) in &tags {
        put16(&mut out, *tag); put16(&mut out, *kind); put32(&mut out, values.len() as u32);
        let size = if *kind == 3 { 2 } else { 4 };
        if values.len() * size <= 4 {
            let mut field = Vec::new();
            for &v in values { if size == 2 { put16(&mut field, v as u16) } else { put32(&mut field, v) } }
            field.resize(4, 0);
            out.extend_from_slice(&field);
        } else {
            put32(&mut out, data_at + data.len() as u32);
            for &v in values { if size == 2 { put16(&mut data, v as u16) } else { put32(&mut data, v) } }
        }
    }
    put32(&mut out, 0);
    out.extend_from_slice(&data);
    let header = if little { ifd_at.to_le_bytes() } else { ifd_at.to_be_bytes() };
    out[4..8].copy_from_slice(&header);
    Some(out)
}

/// The image's samples as values from 0 to 1, interleaved.
fn samples_of(decoder: &mut Decoder<Cursor<&[u8]>>, w: usize, h: usize, channels: usize, bits: u8) -> Result<Vec<f32>, i32> {
    let result = decoder.read_image().map_err(|_| -1)?;
    let samples = match (&result, bits) {
        (DecodingResult::U8(packed), b) if b < 8 => {
            let max = ((1u16 << b) - 1) as f32;
            unpack(packed, w, h, channels, b).into_iter().map(|x| x as f32 / max).collect()
        }
        _ => normalized(result, bits),
    };
    if samples.len() < w * h * channels { return Err(-1); }
    Ok(samples)
}

pub fn decode(bytes: &[u8]) -> Result<(u32, u32, Vec<u8>), i32> {
    let probe = Decoder::new(Cursor::new(bytes)).map_err(|_| -1)?.colortype();
    if let Err(tiff::TiffError::UnsupportedError(tiff::TiffUnsupportedError::InterpretationWithBits(tiff::tags::PhotometricInterpretation::RGBPalette, _))) = probe {
        return decode_palette(bytes);
    }
    let mut decoder = Decoder::new(Cursor::new(bytes)).map_err(|_| -1)?.with_limits(Limits::unlimited());
    let (width, height) = decoder.dimensions().map_err(|_| -1)?;
    if width == 0 || height == 0 { return Err(-1); }
    if width > MAX_SIDE || height > MAX_SIDE { return Err(-3); }
    let color = decoder.colortype().map_err(|_| -2)?;
    // ExtraSamples 1 is premultiplied alpha; 0 (unspecified) and 2 are treated as straight alpha, as Unity does.
    let premultiplied = match decoder.find_tag(Tag::ExtraSamples) {
        Ok(Some(value)) => value.into_u32_vec().ok().and_then(|v| v.first().copied()) == Some(1),
        _ => false,
    };
    let (channels, bits) = match color {
        ColorType::Gray(b) => (1, b),
        ColorType::GrayA(b) => (2, b),
        ColorType::RGB(b) | ColorType::YCbCr(b) => (3, b),
        ColorType::RGBA(b) | ColorType::CMYK(b) => (4, b),
        ColorType::CMYKA(b) => (5, b),
        ColorType::Multiband { bit_depth, num_samples } => (num_samples as usize, bit_depth),
        _ => return Err(-2),
    };
    if channels == 0 { return Err(-2); }
    let (w, h) = (width as usize, height as usize);
    let planar = match decoder.find_tag(Tag::PlanarConfiguration) { Ok(Some(value)) => value.into_u32().ok() == Some(2), _ => false };
    let samples = if planar && channels > 1 {
        // The `tiff` crate reads only the first plane of a planar image, so each plane is read as its own image.
        let ifd = Ifd::read(bytes).ok_or(-2)?;
        let mut planes = Vec::with_capacity(channels);
        for plane in 0..channels {
            let file = plane_file(bytes, &ifd, plane, channels).ok_or(-2)?;
            let mut one = Decoder::new(Cursor::new(&file[..])).map_err(|_| -1)?.with_limits(Limits::unlimited());
            planes.push(samples_of(&mut one, w, h, 1, bits)?);
        }
        let mut interleaved = vec![0f32; w * h * channels];
        for (c, plane) in planes.iter().enumerate() { for i in 0..w * h { interleaved[i * channels + c] = plane[i]; } }
        interleaved
    } else {
        samples_of(&mut decoder, w, h, channels, bits)?
    };
    let byte = |v: f32| (v.clamp(0.0, 1.0) * 255.0 + 0.5) as u8;
    let has_alpha = matches!(color, ColorType::GrayA(_) | ColorType::RGBA(_) | ColorType::CMYKA(_)) || (matches!(color, ColorType::Multiband { .. }) && (channels == 2 || channels >= 4));
    let mut rgba = vec![0u8; w * h * 4];
    for (i, px) in rgba.chunks_exact_mut(4).enumerate() {
        let s = &samples[i * channels..(i + 1) * channels];
        let (r, g, b, a) = match color {
            ColorType::Gray(_) => (s[0], s[0], s[0], 1.0),
            ColorType::GrayA(_) => (s[0], s[0], s[0], s[1]),
            ColorType::CMYK(_) | ColorType::CMYKA(_) => {
                let k = 1.0 - s[3];
                ((1.0 - s[0]) * k, (1.0 - s[1]) * k, (1.0 - s[2]) * k, if channels > 4 { s[4] } else { 1.0 })
            }
            // JPEG-compressed TIFFs come back as full-range YCbCr (JFIF).
            ColorType::YCbCr(_) => {
                let (y, cb, cr) = (s[0], s[1] - 0.5, s[2] - 0.5);
                (y + 1.402 * cr, y - 0.344136 * cb - 0.714136 * cr, y + 1.772 * cb, 1.0)
            }
            _ => match channels {
                1 => (s[0], s[0], s[0], 1.0),
                2 => (s[0], s[0], s[0], s[1]),
                3 => (s[0], s[1], s[2], 1.0),
                _ => (s[0], s[1], s[2], s[3]),
            },
        };
        let (r, g, b) = if premultiplied && has_alpha && a > 0.0 { (r / a, g / a, b / a) } else { (r, g, b) };
        px.copy_from_slice(&[byte(r), byte(g), byte(b), byte(a)]);
    }
    Ok((width, height, rgba))
}

fn decode_palette(bytes: &[u8]) -> Result<(u32, u32, Vec<u8>), i32> {
    let gray = palette_as_gray(bytes).ok_or(-2)?;
    let mut decoder = Decoder::new(Cursor::new(&gray[..])).map_err(|_| -1)?.with_limits(Limits::unlimited());
    let map = decoder.find_tag(Tag::ColorMap).ok().flatten().and_then(|v| v.into_u16_vec().ok()).ok_or(-2)?;
    let (width, height) = decoder.dimensions().map_err(|_| -1)?;
    if width == 0 || height == 0 { return Err(-1); }
    if width > MAX_SIDE || height > MAX_SIDE { return Err(-3); }
    let bits = match decoder.colortype().map_err(|_| -2)? { ColorType::Gray(b) => b, _ => return Err(-2) };
    let (w, h) = (width as usize, height as usize);
    let indices: Vec<usize> = match decoder.read_image().map_err(|_| -1)? {
        DecodingResult::U8(v) if bits < 8 => unpack(&v, w, h, 1, bits).into_iter().map(usize::from).collect(),
        DecodingResult::U8(v) => v.into_iter().map(usize::from).collect(),
        DecodingResult::U16(v) => v.into_iter().map(usize::from).collect(),
        _ => return Err(-2),
    };
    let n = map.len() / 3;
    if n == 0 || indices.len() < w * h { return Err(-1); }
    let mut rgba = vec![255u8; w * h * 4];
    for (px, &index) in rgba.chunks_exact_mut(4).zip(&indices) {
        let i = index.min(n - 1);
        px[0] = (map[i] >> 8) as u8; px[1] = (map[n + i] >> 8) as u8; px[2] = (map[2 * n + i] >> 8) as u8;
    }
    Ok((width, height, rgba))
}

#[cfg(test)]
mod tests {
    use super::*;
    use tiff::encoder::{colortype, Compression, TiffEncoder};

    fn encode<C: colortype::ColorType>(width: u32, height: u32, data: &[C::Inner], lzw: bool) -> Vec<u8>
    where [C::Inner]: tiff::encoder::TiffValue {
        let mut out = Cursor::new(Vec::new());
        {
            let mut encoder = TiffEncoder::new(&mut out).unwrap();
            if lzw { encoder = encoder.with_compression(Compression::Lzw); }
            encoder.write_image::<C>(width, height, data).unwrap();
        }
        out.into_inner()
    }

    #[test]
    fn rgb8_and_lzw() {
        let data: Vec<u8> = (0..4 * 3 * 3).map(|i| (i * 7) as u8).collect();
        for lzw in [false, true] {
            let (w, h, rgba) = decode(&encode::<colortype::RGB8>(4, 3, &data, lzw)).unwrap();
            assert_eq!((w, h), (4, 3));
            assert_eq!(&rgba[0..8], &[0, 7, 14, 255, 21, 28, 35, 255]);
        }
    }

    #[test]
    fn rgba16_and_gray() {
        let data: Vec<u16> = vec![65535, 0, 32896, 16448, 0, 65535, 0, 65535];
        let (_, _, rgba) = decode(&encode::<colortype::RGBA16>(2, 1, &data, true)).unwrap();
        assert_eq!(rgba, vec![255, 0, 128, 64, 0, 255, 0, 255]);
        let (_, _, rgba) = decode(&encode::<colortype::Gray8>(2, 1, &[0, 200], false)).unwrap();
        assert_eq!(rgba, vec![0, 0, 0, 255, 200, 200, 200, 255]);
    }

    #[test]
    fn not_a_tiff() {
        assert_eq!(decode(b"definitely not a tiff").err(), Some(-1));
    }
}
