//! Multi-channel signed distance field glyphs for the Bitmap Font Generator.
//!
//! A plain `wasm32-unknown-unknown` library with a C ABI, like the other
//! engines: JavaScript copies a font in, opens it, then asks for metrics,
//! glyph distance fields and kerning pairs. Glyph outlines come from
//! `ttf-parser` (TrueType and CFF), distance fields from `fdsm`, a Rust
//! implementation of Chlumský's msdfgen with its error and sign correction.

use std::cell::RefCell;

use fdsm::bezier::scanline::FillRule;
use fdsm::correct_error::{correct_error_msdf, correct_error_mtsdf, ErrorCorrectionConfig};
use fdsm::generate::{generate_msdf, generate_mtsdf, generate_sdf};
use fdsm::render::{correct_sign_msdf, correct_sign_mtsdf, correct_sign_sdf};
use fdsm::shape::Shape;
use fdsm::transform::Transform;
use image::{ImageBuffer, Luma, Rgb, Rgba};
use nalgebra::{Affine2, Matrix3};
use ttf_parser::gpos::{PairAdjustment, PositioningSubtable};
use ttf_parser::{Face, GlyphId, Tag};

const ABI_VERSION: u32 = 1;

struct Font {
    face: Face<'static>,
    /// The leaked copy of the font bytes `face` borrows; freed on close.
    bytes: *mut [u8],
}

thread_local! {
    static FONTS: RefCell<Vec<Option<Font>>> = const { RefCell::new(Vec::new()) };
    static BITMAP: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
    static OUTPUT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

#[no_mangle]
pub extern "C" fn abi_version() -> u32 { ABI_VERSION }

#[no_mangle]
pub extern "C" fn msdf_alloc(len: usize) -> *mut u8 {
    let mut buffer: Vec<u8> = Vec::new();
    if buffer.try_reserve_exact(len.max(1)).is_err() { return std::ptr::null_mut(); }
    buffer.resize(len.max(1), 0);
    Box::into_raw(buffer.into_boxed_slice()) as *mut u8
}

/// # Safety
/// `ptr` and `len` must come from `msdf_alloc`.
#[no_mangle]
pub unsafe extern "C" fn msdf_free(ptr: *mut u8, len: usize) {
    if !ptr.is_null() { drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len.max(1)))); }
}

/// Opens face `index` of the font copied to `ptr`, taking ownership of that
/// buffer. Returns a handle (1 or more), or -1 if it isn't a font.
///
/// # Safety
/// `ptr` and `len` must come from `msdf_alloc`; the caller must not free them.
#[no_mangle]
pub unsafe extern "C" fn font_open(ptr: *mut u8, len: usize, index: u32) -> i32 {
    let bytes: *mut [u8] = std::ptr::slice_from_raw_parts_mut(ptr, len.max(1));
    let data: &'static [u8] = &*bytes;
    match Face::parse(&data[..len], index) {
        Ok(face) => FONTS.with(|fonts| {
            let mut fonts = fonts.borrow_mut();
            fonts.push(Some(Font { face, bytes }));
            fonts.len() as i32
        }),
        Err(_) => { drop(Box::from_raw(bytes)); -1 }
    }
}

#[no_mangle]
pub extern "C" fn font_close(handle: i32) {
    FONTS.with(|fonts| {
        if let Some(slot) = fonts.borrow_mut().get_mut((handle - 1) as usize) {
            if let Some(font) = slot.take() {
                drop(font.face);
                unsafe { drop(Box::from_raw(font.bytes)); }
            }
        }
    });
}

fn with_face<T>(handle: i32, f: impl FnOnce(&Face<'static>) -> T) -> Option<T> {
    FONTS.with(|fonts| fonts.borrow().get((handle - 1) as usize).and_then(|slot| slot.as_ref()).map(|font| f(&font.face)))
}

/// Writes units per em, ascender, descender, line gap, cap height, x height,
/// glyph count and the number of faces in the file. Returns 0, or -1 for a bad handle.
///
/// # Safety
/// `out` must point to 8 writable f64 values.
#[no_mangle]
pub unsafe extern "C" fn font_metrics(handle: i32, out: *mut f64) -> i32 {
    with_face(handle, |face| {
        let values = [
            face.units_per_em() as f64,
            face.ascender() as f64,
            face.descender() as f64,
            face.line_gap() as f64,
            face.capital_height().unwrap_or(0) as f64,
            face.x_height().unwrap_or(0) as f64,
            face.number_of_glyphs() as f64,
            0.0,
        ];
        std::ptr::copy_nonoverlapping(values.as_ptr(), out, values.len());
        0
    }).unwrap_or(-1)
}

/// The family name (UTF-8) into the output buffer; returns its length.
#[no_mangle]
pub extern "C" fn font_name(handle: i32) -> i32 {
    let name = with_face(handle, |face| {
        let names = face.names();
        let pick = |id: u16| (0..names.len()).filter_map(|i| names.get(i)).filter(|n| n.name_id == id).find_map(|n| n.to_string());
        pick(16).or_else(|| pick(1)).unwrap_or_default()
    }).unwrap_or_default();
    OUTPUT.with(|out| { let mut out = out.borrow_mut(); out.clear(); out.extend_from_slice(name.as_bytes()); out.len() as i32 })
}

#[no_mangle]
pub extern "C" fn output_ptr() -> *const u8 { OUTPUT.with(|out| out.borrow().as_ptr()) }
#[no_mangle]
pub extern "C" fn bitmap_ptr() -> *const u8 { BITMAP.with(|b| b.borrow().as_ptr()) }

/// Renders one character as a distance field at `scale` pixels per font unit
/// with a `range` pixel distance band. `mode`: 0 single-channel SDF, 1 MSDF,
/// 2 MTSDF (MSDF plus a true distance in alpha).
///
/// Writes six f64 values: advance (px), left and top of the bitmap relative to
/// the pen position on the baseline (px, y up), bitmap width and height, and
/// the glyph id. The RGBA bitmap, rows top to bottom, is at `bitmap_ptr`.
///
/// Returns 1 with a bitmap, 0 for a glyph with no outline (like a space),
/// -1 when the font has no glyph for the character, -2 for a bad handle.
///
/// # Safety
/// `out` must point to 6 writable f64 values.
#[no_mangle]
pub unsafe extern "C" fn glyph_render(handle: i32, codepoint: u32, scale: f64, range: f64, mode: u32, out: *mut f64) -> i32 {
    let result = with_face(handle, |face| {
        let Some(id) = char::from_u32(codepoint).and_then(|c| face.glyph_index(c)) else { return -1 };
        let advance = face.glyph_hor_advance(id).unwrap_or(0) as f64 * scale;
        let write = |values: [f64; 6]| std::ptr::copy_nonoverlapping(values.as_ptr(), out, 6);
        let shape = fdsm_ttf_parser::load_shape_from_face(face, id);
        let bbox = face.glyph_bounding_box(id);
        let (Some(mut shape), Some(bbox)) = (shape, bbox) else {
            write([advance, 0.0, 0.0, 0.0, 0.0, id.0 as f64]);
            return 0;
        };
        if shape.contours.is_empty() {
            write([advance, 0.0, 0.0, 0.0, 0.0, id.0 as f64]);
            return 0;
        }
        // Whole-pixel bounds with half the range as margin all round, so offsets stay integers.
        let margin = range / 2.0;
        let left = (bbox.x_min as f64 * scale - margin).floor();
        let right = (bbox.x_max as f64 * scale + margin).ceil();
        let top = (bbox.y_max as f64 * scale + margin).ceil();
        let bottom = (bbox.y_min as f64 * scale - margin).floor();
        let width = (right - left).max(1.0) as u32;
        let height = (top - bottom).max(1.0) as u32;
        // Font units (y up) to bitmap pixels (y down).
        let transform = Affine2::from_matrix_unchecked(Matrix3::new(scale, 0.0, -left, 0.0, -scale, top, 0.0, 0.0, 1.0));
        shape.transform(&transform);
        let mut pixels = vec![0u8; (width * height * 4) as usize];
        match mode {
            0 => {
                let prepared = shape.prepare();
                let mut field: ImageBuffer<Luma<f32>, Vec<f32>> = ImageBuffer::new(width, height);
                generate_sdf(&prepared, range, &mut field);
                correct_sign_sdf(&mut field, &prepared, FillRule::Nonzero);
                // Red, green and blue, with opaque alpha: engines that premultiply alpha
                // on upload (PixiJS) would otherwise scale the distance by itself.
                for (i, p) in field.pixels().enumerate() { let v = to_byte(p[0]); pixels[i * 4..i * 4 + 4].copy_from_slice(&[v, v, v, 255]); }
            }
            1 => {
                let colored = Shape::edge_coloring_simple(shape, 0.03, 69441337420);
                let prepared = colored.prepare();
                let mut field: ImageBuffer<Rgb<f32>, Vec<f32>> = ImageBuffer::new(width, height);
                generate_msdf(&prepared, range, &mut field);
                correct_error_msdf(&mut field, &colored, &prepared, range, &ErrorCorrectionConfig::default());
                correct_sign_msdf(&mut field, &prepared, FillRule::Nonzero);
                for (i, p) in field.pixels().enumerate() { pixels[i * 4..i * 4 + 4].copy_from_slice(&[to_byte(p[0]), to_byte(p[1]), to_byte(p[2]), 255]); }
            }
            _ => {
                let colored = Shape::edge_coloring_simple(shape, 0.03, 69441337420);
                let prepared = colored.prepare();
                let mut field: ImageBuffer<Rgba<f32>, Vec<f32>> = ImageBuffer::new(width, height);
                generate_mtsdf(&prepared, range, &mut field);
                correct_error_mtsdf(&mut field, &colored, &prepared, range, &ErrorCorrectionConfig::default());
                correct_sign_mtsdf(&mut field, &prepared, FillRule::Nonzero);
                for (i, p) in field.pixels().enumerate() { pixels[i * 4..i * 4 + 4].copy_from_slice(&[to_byte(p[0]), to_byte(p[1]), to_byte(p[2]), to_byte(p[3])]); }
            }
        }
        BITMAP.with(|b| *b.borrow_mut() = pixels);
        write([advance, left, top, width as f64, height as f64, id.0 as f64]);
        1
    });
    result.unwrap_or(-2)
}

fn to_byte(value: f32) -> u8 { (value.clamp(0.0, 1.0) * 255.0).round() as u8 }

/// Kerning between two glyphs in font units: the GPOS `kern` feature's pair
/// adjustments when the font has them (what browsers use), else the old `kern` table.
fn pair_kerning(face: &Face, left: GlyphId, right: GlyphId) -> i32 {
    if let Some(gpos) = face.tables().gpos {
        let mut found = false;
        let mut total = 0i32;
        let kern = Tag::from_bytes(b"kern");
        let mut seen: Vec<u16> = Vec::new();
        for feature in gpos.features.into_iter().filter(|f| f.tag == kern) {
            for index in feature.lookup_indices {
                if seen.contains(&index) { continue; }
                seen.push(index);
                found = true;
                let Some(lookup) = gpos.lookups.get(index) else { continue };
                for i in 0..lookup.subtables.len() {
                    let Some(PositioningSubtable::Pair(pair)) = lookup.subtables.get::<PositioningSubtable>(i) else { continue };
                    let value = match pair {
                        PairAdjustment::Format1 { coverage, sets } => coverage.get(left).and_then(|k| sets.get(k)).and_then(|set| set.get(right)).map(|(a, _)| a.x_advance),
                        PairAdjustment::Format2 { coverage, classes, matrix } => {
                            if coverage.get(left).is_none() { None } else { matrix.get((classes.0.get(left), classes.1.get(right))).map(|(a, _)| a.x_advance) }
                        }
                    };
                    // Within a lookup, the first subtable that covers the pair applies.
                    if let Some(v) = value { total += v as i32; break; }
                }
            }
        }
        if found { return total; }
    }
    if let Some(kern) = face.tables().kern {
        for subtable in kern.subtables {
            if subtable.horizontal && !subtable.variable {
                if let Some(v) = subtable.glyphs_kerning(left, right) { return v as i32; }
            }
        }
    }
    0
}

/// Kerning for every ordered pair of the `count` code points at `ptr`, in font
/// units. Writes (first index, second index, amount) triples of i32 for the
/// non-zero pairs into the output buffer and returns how many there are.
///
/// # Safety
/// `ptr` must point to `count` u32 values.
#[no_mangle]
pub unsafe extern "C" fn font_kerning(handle: i32, ptr: *const u32, count: usize) -> i32 {
    let points = std::slice::from_raw_parts(ptr, count);
    let pairs = with_face(handle, |face| {
        let ids: Vec<Option<GlyphId>> = points.iter().map(|&p| char::from_u32(p).and_then(|c| face.glyph_index(c))).collect();
        let mut out: Vec<i32> = Vec::new();
        for (i, a) in ids.iter().enumerate() {
            let Some(a) = a else { continue };
            for (j, b) in ids.iter().enumerate() {
                let Some(b) = b else { continue };
                let amount = pair_kerning(face, *a, *b);
                if amount != 0 { out.extend_from_slice(&[i as i32, j as i32, amount]); }
            }
        }
        out
    });
    let Some(pairs) = pairs else { return -1 };
    OUTPUT.with(|out| {
        let mut out = out.borrow_mut();
        out.clear();
        for v in &pairs { out.extend_from_slice(&v.to_le_bytes()); }
    });
    (pairs.len() / 3) as i32
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture(name: &str) -> Vec<u8> {
        std::fs::read(format!("{}/../../tests/data/{name}", env!("CARGO_MANIFEST_DIR"))).expect("test font")
    }
    fn font() -> Vec<u8> { fixture("FixtureSansTT.ttf") }

    fn open(bytes: &[u8]) -> i32 {
        let ptr = msdf_alloc(bytes.len());
        unsafe { std::ptr::copy_nonoverlapping(bytes.as_ptr(), ptr, bytes.len()); font_open(ptr, bytes.len(), 0) }
    }

    #[test]
    fn opens_and_reads_metrics() {
        let handle = open(&font());
        assert!(handle > 0);
        let mut m = [0f64; 8];
        assert_eq!(unsafe { font_metrics(handle, m.as_mut_ptr()) }, 0);
        assert_eq!(m[0], 2048.0);
        assert!(m[1] > 0.0 && m[2] < 0.0);
        let len = font_name(handle);
        let name = OUTPUT.with(|o| String::from_utf8(o.borrow()[..len as usize].to_vec()).unwrap());
        assert_eq!(name, "Fixture Sans TT");
        font_close(handle);
    }

    #[test]
    fn reads_cff_outlines() {
        let handle = open(&fixture("FixtureSansCFF.otf"));
        assert!(handle > 0);
        let mut m = [0f64; 6];
        assert_eq!(unsafe { glyph_render(handle, 'g' as u32, 40.0 / 1000.0, 4.0, 1, m.as_mut_ptr()) }, 1);
        // m[2] is the bitmap's top above the baseline; top minus height is its bottom.
        assert!(m[2] - m[4] < 0.0, "a g reaches below the baseline: top {} height {}", m[2], m[4]);
        font_close(handle);
    }

    #[test]
    fn rejects_non_fonts() {
        assert_eq!(open(b"definitely not a font file"), -1);
    }

    #[test]
    fn renders_msdf_glyphs_with_inside_and_outside() {
        let handle = open(&font());
        let mut m = [0f64; 6];
        let scale = 48.0 / 2048.0;
        for mode in 0..3 {
            assert_eq!(unsafe { glyph_render(handle, 'O' as u32, scale, 4.0, mode, m.as_mut_ptr()) }, 1);
            let (w, h) = (m[3] as usize, m[4] as usize);
            let bitmap = BITMAP.with(|b| b.borrow().clone());
            assert_eq!(bitmap.len(), w * h * 4);
            // Corners are outside (below 0.5); the ring of the O is inside.
            let median = |i: usize| { let mut c = [bitmap[i * 4], bitmap[i * 4 + 1], bitmap[i * 4 + 2]]; c.sort(); c[1] };
            assert!(median(0) < 128);
            let ring = (h / 2) * w + 4;
            assert!(median(ring) > 127, "mode {mode}: the left side of the O is inside");
            let hole = (h / 2) * w + w / 2;
            assert!(median(hole) < 128, "mode {mode}: the counter of the O is outside");
        }
        // A space has an advance but no outline; a missing character is reported.
        assert_eq!(unsafe { glyph_render(handle, ' ' as u32, scale, 4.0, 1, m.as_mut_ptr()) }, 0);
        assert!(m[0] > 5.0);
        assert_eq!(unsafe { glyph_render(handle, 0x4E2D, scale, 4.0, 1, m.as_mut_ptr()) }, -1);
        font_close(handle);
    }

    #[test]
    fn reads_gpos_kerning() {
        let handle = open(&font());
        let points: Vec<u32> = "AVTo".chars().map(|c| c as u32).collect();
        let count = unsafe { font_kerning(handle, points.as_ptr(), points.len()) };
        let triples = OUTPUT.with(|o| o.borrow().chunks(4).map(|b| i32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect::<Vec<_>>());
        assert!(count > 0);
        let av = triples.chunks(3).find(|t| t[0] == 0 && t[1] == 1).map(|t| t[2]);
        assert!(av.unwrap_or(0) < 0, "A then V kerns tighter: {av:?}");
        font_close(handle);
    }
}
