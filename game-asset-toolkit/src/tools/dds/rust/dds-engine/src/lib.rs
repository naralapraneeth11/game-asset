//! The DDS Converter's engine. It reads DDS files in any common format,
//! builds mipmaps in linear light, block-compresses surfaces with the
//! pure-Rust `dds` crate (BC1–BC5, BC7) and writes DX10 or legacy headers.
//!
//! Everything is a plain C-ABI function over the WebAssembly heap, like the
//! palette engine, so the page needs no bindings generator. Pointers come
//! from `dds_alloc` and go back through `dds_free`. Negative return values are
//! error codes (see `Error`).

use dds::header::{Dx9PixelFormat, Header, ParseOptions};
use dds::{ColorFormat, CompressionQuality, DataLayout, DataRegion, DecodeOptions, EncodeOptions, ErrorMetric, Format, ImageView, ImageViewMut, Size, TextureArrayKind};
use std::io::Cursor;

pub const ABI: u32 = 1;

#[repr(i32)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Error {
    BadArgument = -1,
    NotDds = -2,
    Unsupported = -3,
    NoSuchSurface = -4,
    TooSmall = -5,
    Failed = -6,
    NoLegacyHeader = -7,
}

#[no_mangle]
pub extern "C" fn abi_version() -> u32 {
    ABI
}

/// Allocates `len` bytes; returns null when memory runs out instead of aborting.
#[no_mangle]
pub extern "C" fn dds_alloc(len: usize) -> *mut u8 {
    let mut buffer: Vec<u8> = Vec::new();
    if buffer.try_reserve_exact(len.max(1)).is_err() {
        return std::ptr::null_mut();
    }
    let pointer = buffer.as_mut_ptr();
    std::mem::forget(buffer);
    pointer
}

/// # Safety
/// `pointer` and `len` must come from one `dds_alloc` call.
#[no_mangle]
pub unsafe extern "C" fn dds_free(pointer: *mut u8, len: usize) {
    if !pointer.is_null() {
        drop(Vec::from_raw_parts(pointer, 0, len.max(1)));
    }
}

// ---------------------------------------------------------------------------
// Formats

/// The formats the converter writes. sRGB is a header flag on top of these.
pub fn format_for(code: u32) -> Option<Format> {
    Some(match code {
        1 => Format::BC1_UNORM,
        2 => Format::BC2_UNORM,
        3 => Format::BC3_UNORM,
        4 => Format::BC4_UNORM,
        5 => Format::BC5_UNORM,
        7 => Format::BC7_UNORM,
        20 => Format::R8G8B8A8_UNORM,
        21 => Format::B8G8R8A8_UNORM,
        22 => Format::R8_UNORM,
        23 => Format::R8G8_UNORM,
        _ => return None,
    })
}

/// Bytes one surface takes: whole 4 × 4 blocks for BCn, plain pixels otherwise.
pub fn surface_size(code: u32, width: u32, height: u32) -> Option<u64> {
    let (w, h) = (width as u64, height as u64);
    let blocks = w.div_ceil(4) * h.div_ceil(4);
    Some(match code {
        1 | 4 => blocks * 8,
        2 | 3 | 5 | 7 => blocks * 16,
        20 | 21 => w * h * 4,
        22 => w * h,
        23 => w * h * 2,
        _ => return None,
    })
}

#[no_mangle]
pub extern "C" fn dds_surface_size(code: u32, width: u32, height: u32) -> f64 {
    surface_size(code, width, height).map_or(-1.0, |size| size as f64)
}

// ---------------------------------------------------------------------------
// Encoding

pub fn encode(rgba: &[u8], width: u32, height: u32, code: u32, quality: u32, perceptual: bool) -> Result<Vec<u8>, Error> {
    let format = format_for(code).ok_or(Error::BadArgument)?;
    let view = ImageView::new(rgba, Size::new(width, height), ColorFormat::RGBA_U8).ok_or(Error::BadArgument)?;
    let mut options = EncodeOptions::default();
    options.quality = match quality {
        0 => CompressionQuality::Fast,
        1 => CompressionQuality::Normal,
        _ => CompressionQuality::High,
    };
    options.error_metric = if perceptual { ErrorMetric::Perceptual } else { ErrorMetric::Uniform };
    options.parallel = false;
    let mut out = Vec::with_capacity(surface_size(code, width, height).unwrap_or(0) as usize);
    dds::encode(&mut out, view, format, None, &options).map_err(|_| Error::Failed)?;
    Ok(out)
}

/// Encodes one surface, or a strip of rows of one (any height that is a
/// multiple of 4, or the last strip), into `out`. Returns the bytes written.
///
/// # Safety
/// `rgba` must hold `width * height * 4` bytes and `out` `capacity` bytes.
#[no_mangle]
pub unsafe extern "C" fn dds_encode(rgba: *const u8, width: u32, height: u32, code: u32, quality: u32, perceptual: u32, out: *mut u8, capacity: usize) -> i64 {
    if rgba.is_null() || out.is_null() || width == 0 || height == 0 {
        return Error::BadArgument as i64;
    }
    let source = std::slice::from_raw_parts(rgba, width as usize * height as usize * 4);
    match encode(source, width, height, code, quality, perceptual != 0) {
        Ok(bytes) if bytes.len() <= capacity => {
            std::ptr::copy_nonoverlapping(bytes.as_ptr(), out, bytes.len());
            bytes.len() as i64
        }
        Ok(_) => Error::TooSmall as i64,
        Err(error) => error as i64,
    }
}

pub fn header(code: u32, width: u32, height: u32, mips: u32, cube: bool, srgb: bool, legacy: bool) -> Result<Vec<u8>, Error> {
    let format = format_for(code).ok_or(Error::BadArgument)?;
    if width == 0 || height == 0 || mips == 0 {
        return Err(Error::BadArgument);
    }
    let mut header = if cube { Header::new_cube_map(width, height, format) } else { Header::new_image(width, height, format) }.with_mipmap_count(mips);
    if srgb {
        if let Header::Dx10(dx10) = &mut header {
            dx10.dxgi_format = dx10.dxgi_format.to_srgb();
        }
    }
    if legacy {
        header = Header::Dx9(header.to_dx9().ok_or(Error::NoLegacyHeader)?);
    }
    let mut out = Vec::new();
    header.write(&mut out).map_err(|_| Error::Failed)?;
    Ok(out)
}

/// Writes a complete header (with the "DDS " magic). Returns its length.
///
/// # Safety
/// `out` must hold `capacity` bytes.
#[no_mangle]
pub unsafe extern "C" fn dds_header(code: u32, width: u32, height: u32, mips: u32, cube: u32, srgb: u32, legacy: u32, out: *mut u8, capacity: usize) -> i32 {
    match header(code, width, height, mips, cube != 0, srgb != 0, legacy != 0) {
        Ok(bytes) if bytes.len() <= capacity && !out.is_null() => {
            std::ptr::copy_nonoverlapping(bytes.as_ptr(), out, bytes.len());
            bytes.len() as i32
        }
        Ok(_) => Error::TooSmall as i32,
        Err(error) => error as i32,
    }
}

// ---------------------------------------------------------------------------
// Mipmaps

/// How a texture's values are filtered for mipmaps.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MipMode {
    /// sRGB color: filtered in linear light.
    Color,
    /// Linear data such as roughness or masks: filtered as stored.
    Data,
    /// Tangent-space normals: filtered as vectors and renormalized.
    Normal,
}

#[derive(Debug, Clone, Copy)]
pub struct MipOptions {
    pub mode: MipMode,
    /// Premultiply straight alpha while filtering, so transparent pixels don't bleed color.
    pub straight_alpha: bool,
    /// Keep the share of pixels at or above this alpha in every level (alpha-tested cutouts). 0 is off.
    pub coverage_cutoff: f32,
    /// Filter across the edges, for textures that tile.
    pub wrap: bool,
}

fn srgb_to_linear(value: f32) -> f32 {
    if value <= 0.04045 { value / 12.92 } else { ((value + 0.055) / 1.055).powf(2.4) }
}

fn linear_to_srgb(value: f32) -> f32 {
    if value <= 0.0031308 { value * 12.92 } else { 1.055 * value.powf(1.0 / 2.4) - 0.055 }
}

/// Mitchell–Netravali (B = C = 1/3): sharp without visible ringing.
fn mitchell(x: f32) -> f32 {
    let x = x.abs();
    let (b, c) = (1.0 / 3.0, 1.0 / 3.0);
    if x < 1.0 {
        ((12.0 - 9.0 * b - 6.0 * c) * x * x * x + (-18.0 + 12.0 * b + 6.0 * c) * x * x + (6.0 - 2.0 * b)) / 6.0
    } else if x < 2.0 {
        ((-b - 6.0 * c) * x * x * x + (6.0 * b + 30.0 * c) * x * x + (-12.0 * b - 48.0 * c) * x + (8.0 * b + 24.0 * c)) / 6.0
    } else {
        0.0
    }
}

/// Taps (source index, weight) for each output position along one axis.
fn taps(source: usize, target: usize, wrap: bool) -> Vec<Vec<(usize, f32)>> {
    let scale = source as f32 / target as f32;
    let support = scale.max(1.0);
    (0..target)
        .map(|i| {
            let center = (i as f32 + 0.5) * scale - 0.5;
            let first = (center - 2.0 * support).floor() as isize + 1;
            let last = (center + 2.0 * support).floor() as isize;
            let mut list = Vec::new();
            let mut total = 0.0;
            for j in first..=last {
                let weight = mitchell((j as f32 - center) / support);
                if weight == 0.0 {
                    continue;
                }
                let index = if wrap { j.rem_euclid(source as isize) } else { j.clamp(0, source as isize - 1) } as usize;
                list.push((index, weight));
                total += weight;
            }
            for tap in &mut list {
                tap.1 /= total;
            }
            list
        })
        .collect()
}

fn downsample(pixels: &[[f32; 4]], width: usize, height: usize, to_width: usize, to_height: usize, wrap: bool) -> Vec<[f32; 4]> {
    let across = taps(width, to_width, wrap);
    let mut rows = vec![[0.0f32; 4]; to_width * height];
    for y in 0..height {
        let line = &pixels[y * width..(y + 1) * width];
        for (x, list) in across.iter().enumerate() {
            let mut sum = [0.0f32; 4];
            for &(index, weight) in list {
                for c in 0..4 {
                    sum[c] += line[index][c] * weight;
                }
            }
            rows[y * to_width + x] = sum;
        }
    }
    let down = taps(height, to_height, wrap);
    let mut out = vec![[0.0f32; 4]; to_width * to_height];
    for (y, list) in down.iter().enumerate() {
        for x in 0..to_width {
            let mut sum = [0.0f32; 4];
            for &(index, weight) in list {
                let pixel = rows[index * to_width + x];
                for c in 0..4 {
                    sum[c] += pixel[c] * weight;
                }
            }
            out[y * to_width + x] = sum;
        }
    }
    out
}

fn coverage(alpha: impl Iterator<Item = f32>, cutoff: f32) -> f32 {
    let (mut above, mut count) = (0usize, 0usize);
    for value in alpha {
        count += 1;
        if value >= cutoff {
            above += 1;
        }
    }
    if count == 0 { 0.0 } else { above as f32 / count as f32 }
}

/// Every mip level after the first, each half the size of the one before
/// (rounded down, never below 1), as 8-bit RGBA one after another.
pub fn mipmaps(rgba: &[u8], width: u32, height: u32, options: MipOptions) -> Vec<Vec<u8>> {
    let lut: Vec<f32> = (0..256).map(|v| srgb_to_linear(v as f32 / 255.0)).collect();
    let premultiply = options.straight_alpha && options.mode != MipMode::Normal;
    let mut current: Vec<[f32; 4]> = rgba
        .chunks_exact(4)
        .map(|p| {
            let a = p[3] as f32 / 255.0;
            let mut v = match options.mode {
                MipMode::Color => [lut[p[0] as usize], lut[p[1] as usize], lut[p[2] as usize], a],
                MipMode::Data => [p[0] as f32 / 255.0, p[1] as f32 / 255.0, p[2] as f32 / 255.0, a],
                MipMode::Normal => [p[0] as f32 / 127.5 - 1.0, p[1] as f32 / 127.5 - 1.0, p[2] as f32 / 127.5 - 1.0, a],
            };
            if premultiply {
                for c in 0..3 {
                    v[c] *= a;
                }
            }
            v
        })
        .collect();
    let target = if options.coverage_cutoff > 0.0 { Some(coverage(rgba.chunks_exact(4).map(|p| p[3] as f32 / 255.0), options.coverage_cutoff)) } else { None };
    let (mut w, mut h) = (width as usize, height as usize);
    let mut levels = Vec::new();
    while w > 1 || h > 1 {
        let (nw, nh) = ((w / 2).max(1), (h / 2).max(1));
        current = downsample(&current, w, h, nw, nh, options.wrap);
        (w, h) = (nw, nh);
        // Scale alpha so as many pixels pass the cutoff as in the full-size image.
        let mut alpha_scale = 1.0f32;
        if let Some(goal) = target {
            let (mut low, mut high) = (0.0f32, 16.0f32);
            for _ in 0..24 {
                let mid = (low + high) / 2.0;
                if coverage(current.iter().map(|p| (p[3] * mid).min(1.0)), options.coverage_cutoff) < goal { low = mid } else { high = mid }
            }
            // Coverage moves in steps; take whichever side of the goal lands closer.
            let measure = |scale: f32| coverage(current.iter().map(|p| (p[3] * scale).min(1.0)), options.coverage_cutoff);
            alpha_scale = if (measure(low) - goal).abs() < (measure(high) - goal).abs() { low } else { high };
        }
        let mut out = Vec::with_capacity(w * h * 4);
        for pixel in &current {
            let alpha = pixel[3].clamp(0.0, 1.0);
            let mut rgb = [pixel[0], pixel[1], pixel[2]];
            match options.mode {
                MipMode::Normal => {
                    let length = (rgb[0] * rgb[0] + rgb[1] * rgb[1] + rgb[2] * rgb[2]).sqrt();
                    if length > 1e-6 {
                        for c in &mut rgb {
                            *c /= length;
                        }
                    } else {
                        rgb = [0.0, 0.0, 1.0];
                    }
                    for c in &mut rgb {
                        *c = *c * 0.5 + 0.5;
                    }
                }
                _ => {
                    if premultiply && alpha > 1e-6 {
                        for c in &mut rgb {
                            *c /= alpha;
                        }
                    }
                    if options.mode == MipMode::Color {
                        for c in &mut rgb {
                            *c = linear_to_srgb(c.clamp(0.0, 1.0));
                        }
                    }
                }
            }
            for c in rgb {
                out.push((c.clamp(0.0, 1.0) * 255.0).round() as u8);
            }
            out.push(((alpha * alpha_scale).min(1.0) * 255.0).round() as u8);
        }
        levels.push(out);
    }
    levels
}

/// Writes every level after the first into `out`, one after another; the
/// caller sizes `out` for the whole chain. Returns how many levels it wrote.
///
/// # Safety
/// `rgba` must hold `width * height * 4` bytes and `out` `capacity` bytes.
#[no_mangle]
pub unsafe extern "C" fn dds_mipmaps(rgba: *const u8, width: u32, height: u32, mode: u32, straight_alpha: u32, cutoff_milli: u32, wrap: u32, out: *mut u8, capacity: usize) -> i32 {
    if rgba.is_null() || out.is_null() || width == 0 || height == 0 {
        return Error::BadArgument as i32;
    }
    let mode = match mode {
        0 => MipMode::Color,
        1 => MipMode::Data,
        2 => MipMode::Normal,
        _ => return Error::BadArgument as i32,
    };
    let source = std::slice::from_raw_parts(rgba, width as usize * height as usize * 4);
    let levels = mipmaps(source, width, height, MipOptions { mode, straight_alpha: straight_alpha != 0, coverage_cutoff: cutoff_milli as f32 / 1000.0, wrap: wrap != 0 });
    let total: usize = levels.iter().map(Vec::len).sum();
    if total > capacity {
        return Error::TooSmall as i32;
    }
    let mut at = 0;
    for level in &levels {
        std::ptr::copy_nonoverlapping(level.as_ptr(), out.add(at), level.len());
        at += level.len();
    }
    levels.len() as i32
}

// ---------------------------------------------------------------------------
// Reading

/// What kind of resource a file holds.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Texture = 0,
    CubeMap = 1,
    Volume = 2,
    Array = 3,
    CubeArray = 4,
    PartialCube = 5,
}

#[derive(Debug, Clone)]
pub struct Info {
    pub width: u32,
    pub height: u32,
    pub depth: u32,
    pub mips: u32,
    /// 2D surfaces per mip level: array entries, cube faces or depth slices.
    pub layers: u32,
    pub kind: Kind,
    pub dx10: bool,
    pub srgb: bool,
    /// Bytes before the pixel data: magic, header and the DX10 extension.
    pub data_start: usize,
    pub name: String,
    pub format: Format,
    layout: DataLayout,
}

pub fn read_info(bytes: &[u8]) -> Result<Info, Error> {
    let header = Header::read(&mut Cursor::new(bytes), &ParseOptions::default()).map_err(|_| Error::NotDds)?;
    let format = Format::from_header(&header).map_err(|_| Error::Unsupported)?;
    let layout = DataLayout::from_header(&header).map_err(|_| Error::Unsupported)?;
    let (dx10, srgb, name) = match &header {
        Header::Dx10(dx10) => {
            // Debug prints "BC7_UNORM_SRGB (99)", or "DxgiFormat(n)" for unnamed values.
            let debug = format!("{:?}", dx10.dxgi_format);
            let name = debug.split(" (").next().unwrap_or(&debug).to_string();
            (true, name.ends_with("_SRGB"), name)
        }
        Header::Dx9(dx9) => {
            let name = match &dx9.pixel_format {
                Dx9PixelFormat::FourCC(four_cc) => {
                    let code: [u8; 4] = four_cc.0.to_le_bytes();
                    let text: String = code.iter().map(|&b| if b.is_ascii_graphic() { b as char } else { '?' }).collect();
                    format!("{text} ({format:?})")
                }
                _ => format!("{format:?}"),
            };
            (false, false, name)
        }
    };
    let (kind, layers, depth) = match &layout {
        DataLayout::Texture(_) => (Kind::Texture, 1, 1),
        DataLayout::Volume(volume) => (Kind::Volume, volume.main().depth(), volume.main().depth()),
        DataLayout::TextureArray(array) => {
            let kind = match array.kind() {
                TextureArrayKind::Textures => Kind::Array,
                TextureArrayKind::CubeMaps if array.len() == 6 => Kind::CubeMap,
                TextureArrayKind::CubeMaps => Kind::CubeArray,
                TextureArrayKind::PartialCubeMap(_) => Kind::PartialCube,
            };
            (kind, array.len() as u32, 1)
        }
    };
    Ok(Info {
        width: header.width(),
        height: header.height(),
        depth,
        mips: header.mipmap_count().get(),
        layers,
        kind,
        dx10,
        srgb,
        data_start: 4 + 124 + if dx10 { 20 } else { 0 },
        name,
        format,
        layout,
    })
}

/// Decodes one 2D surface (array entry, cube face or depth slice) of one mip level to 8-bit RGBA.
pub fn decode(bytes: &[u8], info: &Info, layer: u32, mip: u32) -> Result<(u32, u32, Vec<u8>), Error> {
    let level = u8::try_from(mip).map_err(|_| Error::NoSuchSurface)?;
    let (size, offset, len) = match &info.layout {
        DataLayout::Texture(texture) if layer == 0 => {
            let surface = texture.get(level).ok_or(Error::NoSuchSurface)?;
            (surface.size(), surface.data_offset(), surface.data_len())
        }
        DataLayout::TextureArray(array) => {
            let surface = array.get(layer as usize).and_then(|texture| texture.get(level)).ok_or(Error::NoSuchSurface)?;
            (surface.size(), surface.data_offset(), surface.data_len())
        }
        DataLayout::Volume(volume) => {
            let slice = volume.get(level).and_then(|level| level.get_depth_slice(layer)).ok_or(Error::NoSuchSurface)?;
            (slice.size(), slice.data_offset(), slice.data_len())
        }
        _ => return Err(Error::NoSuchSurface),
    };
    let start = info.data_start as u64 + offset;
    let end = start.checked_add(len).ok_or(Error::Failed)?;
    if end > bytes.len() as u64 {
        return Err(Error::Failed);
    }
    let mut out = vec![0u8; size.pixels() as usize * 4];
    let view = ImageViewMut::new(&mut out, size, ColorFormat::RGBA_U8).ok_or(Error::Failed)?;
    dds::decode(&mut &bytes[start as usize..end as usize], view, info.format, &DecodeOptions::default()).map_err(|_| Error::Failed)?;
    Ok((size.width, size.height, out))
}

/// Fills `out` with 12 numbers: width, height, depth, mip count, layers,
/// kind, DX10 header, sRGB, data start, name length, high-dynamic-range
/// format, alpha channel. The format's name goes to `name`.
///
/// # Safety
/// `bytes` must hold `len` bytes, `out` 12 numbers and `name` 64 bytes.
#[no_mangle]
pub unsafe extern "C" fn dds_info(bytes: *const u8, len: usize, out: *mut u32, name: *mut u8) -> i32 {
    if bytes.is_null() || out.is_null() || name.is_null() {
        return Error::BadArgument as i32;
    }
    let info = match read_info(std::slice::from_raw_parts(bytes, len)) {
        Ok(info) => info,
        Err(error) => return error as i32,
    };
    let text = info.name.as_bytes();
    let length = text.len().min(64);
    std::ptr::copy_nonoverlapping(text.as_ptr(), name, length);
    let precision = info.format.precision();
    let values = [
        info.width,
        info.height,
        info.depth,
        info.mips,
        info.layers,
        info.kind as u32,
        info.dx10 as u32,
        info.srgb as u32,
        info.data_start as u32,
        length as u32,
        matches!(precision, dds::Precision::F32) as u32,
        matches!(info.format.channels(), dds::Channels::Rgba | dds::Channels::Alpha) as u32,
    ];
    for (index, value) in values.iter().enumerate() {
        *out.add(index) = *value;
    }
    0
}

/// Decodes one surface into `out` (which must hold its width × height × 4 bytes).
///
/// # Safety
/// `bytes` must hold `len` bytes and `out` `capacity` bytes.
#[no_mangle]
pub unsafe extern "C" fn dds_decode(bytes: *const u8, len: usize, layer: u32, mip: u32, out: *mut u8, capacity: usize) -> i32 {
    if bytes.is_null() || out.is_null() {
        return Error::BadArgument as i32;
    }
    let source = std::slice::from_raw_parts(bytes, len);
    let info = match read_info(source) {
        Ok(info) => info,
        Err(error) => return error as i32,
    };
    match decode(source, &info, layer, mip) {
        Ok((_, _, pixels)) if pixels.len() <= capacity => {
            std::ptr::copy_nonoverlapping(pixels.as_ptr(), out, pixels.len());
            0
        }
        Ok(_) => Error::TooSmall as i32,
        Err(error) => error as i32,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn gradient(width: u32, height: u32) -> Vec<u8> {
        let mut out = Vec::new();
        for y in 0..height {
            for x in 0..width {
                out.extend_from_slice(&[(x * 255 / (width - 1)) as u8, (y * 255 / (height - 1)) as u8, ((x + y) * 127 / (width + height - 2)) as u8, 255]);
            }
        }
        out
    }

    fn psnr(a: &[u8], b: &[u8]) -> f64 {
        let mut sum = 0.0;
        for (x, y) in a.iter().zip(b) {
            let d = *x as f64 - *y as f64;
            sum += d * d;
        }
        10.0 * (65025.0 / (sum / a.len() as f64)).log10()
    }

    fn file(code: u32, width: u32, height: u32, levels: &[Vec<u8>], srgb: bool, legacy: bool) -> Vec<u8> {
        let mut out = header(code, width, height, levels.len() as u32, false, srgb, legacy).unwrap();
        let (mut w, mut h) = (width, height);
        for level in levels {
            out.extend(encode(level, w, h, code, 1, true).unwrap());
            w = (w / 2).max(1);
            h = (h / 2).max(1);
        }
        out
    }

    #[test]
    fn bc7_round_trip_with_mipmaps() {
        let image = gradient(64, 32);
        let mut levels = vec![image.clone()];
        levels.extend(mipmaps(&image, 64, 32, MipOptions { mode: MipMode::Color, straight_alpha: true, coverage_cutoff: 0.0, wrap: false }));
        assert_eq!(levels.len(), 7);
        assert_eq!(levels.iter().map(|l| l.len() / 4).collect::<Vec<_>>(), vec![2048, 512, 128, 32, 8, 2, 1]);
        let bytes = file(7, 64, 32, &levels, true, false);
        let info = read_info(&bytes).unwrap();
        assert_eq!((info.width, info.height, info.mips, info.kind, info.dx10, info.srgb), (64, 32, 7, Kind::Texture, true, true));
        assert_eq!(info.name, "BC7_UNORM_SRGB");
        let (w, h, pixels) = decode(&bytes, &info, 0, 0).unwrap();
        assert_eq!((w, h), (64, 32));
        assert!(psnr(&image, &pixels) > 40.0);
        let (w, h, _) = decode(&bytes, &info, 0, 6).unwrap();
        assert_eq!((w, h), (1, 1));
        assert_eq!(decode(&bytes, &info, 0, 7).unwrap_err(), Error::NoSuchSurface);
    }

    #[test]
    fn legacy_headers_use_four_cc() {
        let image = gradient(16, 16);
        let bytes = file(3, 16, 16, &[image], false, true);
        assert_eq!(&bytes[0..4], b"DDS ");
        assert_eq!(&bytes[84..88], b"DXT5");
        let info = read_info(&bytes).unwrap();
        assert!(!info.dx10);
        assert_eq!(info.data_start, 128);
        assert!(info.name.starts_with("DXT5"));
        assert_eq!(header(7, 16, 16, 1, false, false, true).unwrap_err(), Error::NoLegacyHeader);
        assert_eq!(&header(1, 16, 16, 1, false, false, true).unwrap()[84..88], b"DXT1");
    }

    #[test]
    fn sizes_round_up_to_blocks() {
        assert_eq!(surface_size(1, 5, 5), Some(32));
        assert_eq!(surface_size(7, 4, 4), Some(16));
        assert_eq!(surface_size(21, 3, 3), Some(36));
        let odd = gradient(6, 10);
        assert_eq!(encode(&odd, 6, 10, 1, 0, false).unwrap().len(), 2 * 3 * 8);
    }

    #[test]
    fn strips_encode_like_the_whole_image() {
        let image = gradient(32, 24);
        let whole = encode(&image, 32, 24, 7, 1, true).unwrap();
        let mut strips = encode(&image[..32 * 8 * 4], 32, 8, 7, 1, true).unwrap();
        strips.extend(encode(&image[32 * 8 * 4..], 32, 16, 7, 1, true).unwrap());
        assert_eq!(whole, strips);
    }

    #[test]
    fn color_mipmaps_average_in_linear_light() {
        // A black and white checkerboard averages to 50% light, which is sRGB 188, not 128.
        let mut image = Vec::new();
        for y in 0..8 {
            for x in 0..8 {
                let v = if (x + y) % 2 == 0 { 255 } else { 0 };
                image.extend_from_slice(&[v, v, v, 255]);
            }
        }
        let color = mipmaps(&image, 8, 8, MipOptions { mode: MipMode::Color, straight_alpha: true, coverage_cutoff: 0.0, wrap: true });
        assert!((color[0][0] as i32 - 188).abs() <= 2, "{}", color[0][0]);
        let data = mipmaps(&image, 8, 8, MipOptions { mode: MipMode::Data, straight_alpha: true, coverage_cutoff: 0.0, wrap: true });
        assert!((data[0][0] as i32 - 128).abs() <= 2, "{}", data[0][0]);
    }

    #[test]
    fn normal_mipmaps_stay_unit_length() {
        let mut image = Vec::new();
        for i in 0..64 {
            // Alternate between normals tilted left and right.
            let (r, b) = if i % 2 == 0 { (218, 218) } else { (37, 218) };
            image.extend_from_slice(&[r, 128, b, 255]);
        }
        let levels = mipmaps(&image, 8, 8, MipOptions { mode: MipMode::Normal, straight_alpha: false, coverage_cutoff: 0.0, wrap: true });
        for pixel in levels[0].chunks_exact(4) {
            let v: Vec<f32> = pixel[..3].iter().map(|&c| c as f32 / 127.5 - 1.0).collect();
            let length = (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).sqrt();
            assert!((length - 1.0).abs() < 0.02, "{length}");
            assert!(pixel[2] > 250, "averaged normals point straight out");
        }
    }

    #[test]
    fn straight_alpha_does_not_bleed() {
        // Opaque red dots on fully transparent green.
        let mut image = Vec::new();
        for y in 0..16 {
            for x in 0..16 {
                if x % 4 == 0 && y % 4 == 0 { image.extend_from_slice(&[255, 0, 0, 255]) } else { image.extend_from_slice(&[0, 255, 0, 0]) }
            }
        }
        let levels = mipmaps(&image, 16, 16, MipOptions { mode: MipMode::Color, straight_alpha: true, coverage_cutoff: 0.0, wrap: true });
        for pixel in levels[0].chunks_exact(4).filter(|p| p[3] > 8) {
            assert!(pixel[0] > 240 && pixel[1] < 16, "{pixel:?}");
        }
    }

    #[test]
    fn alpha_coverage_is_kept_for_cutouts() {
        // A thin opaque ring, like leaves on a branch, thins out in plain mipmaps.
        let mut image = Vec::new();
        for y in 0..64 {
            for x in 0..64 {
                let d = ((x as f32 - 31.5).powi(2) + (y as f32 - 31.5).powi(2)).sqrt();
                image.extend_from_slice(&[40, 160, 40, if (d - 20.0).abs() < 1.5 { 255 } else { 0 }]);
            }
        }
        let target = coverage(image.chunks_exact(4).map(|p| p[3] as f32 / 255.0), 0.5);
        let at = |levels: &Vec<Vec<u8>>, level: usize| coverage(levels[level].chunks_exact(4).map(|p| p[3] as f32 / 255.0), 0.5);
        let plain = mipmaps(&image, 64, 64, MipOptions { mode: MipMode::Color, straight_alpha: true, coverage_cutoff: 0.0, wrap: false });
        let kept = mipmaps(&image, 64, 64, MipOptions { mode: MipMode::Color, straight_alpha: true, coverage_cutoff: 0.5, wrap: false });
        assert!(at(&plain, 2) < target * 0.6, "plain level 2 keeps {} of {target}", at(&plain, 2));
        for level in 0..2 {
            assert!((at(&kept, level) - target).abs() < target * 0.25, "level {level}: {} vs {target}", at(&kept, level));
        }
        // At 16 × 16 coverage moves in steps of whole pixels; it still lands much closer than without.
        assert!((at(&kept, 2) - target).abs() < (at(&plain, 2) - target).abs() / 2.0);
    }

    #[test]
    fn rejects_files_that_are_not_dds() {
        assert_eq!(read_info(b"PNG not a dds file at all").unwrap_err(), Error::NotDds);
    }
}
