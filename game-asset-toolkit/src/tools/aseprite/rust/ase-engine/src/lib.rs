//! The Aseprite Converter's engine. It reads .aseprite and .ase files with the
//! `asefile` crate, whose frames match Aseprite's own rendering (blend modes,
//! group visibility, linked cels, tilemaps and indexed color), and describes
//! layers, tags and slices as JSON.
//!
//! Layer visibility is changed by flipping the visible bit in the file's layer
//! chunks and reading it again, so hidden layers are left out exactly as
//! Aseprite would leave them out.
//!
//! Everything is a plain C-ABI function over the WebAssembly heap. One file is
//! open at a time.

use asefile::{AnimationDirection, AsepriteFile, BlendMode, LayerType, PixelFormat};
use std::cell::RefCell;

pub const ABI: u32 = 1;

struct Open {
    bytes: Vec<u8>,
    file: AsepriteFile,
}

thread_local! {
    static OPEN: RefCell<Option<Open>> = const { RefCell::new(None) };
    static ERROR: RefCell<String> = const { RefCell::new(String::new()) };
}

fn fail(message: impl Into<String>) -> i32 {
    ERROR.with(|error| *error.borrow_mut() = message.into());
    -1
}

#[no_mangle]
pub extern "C" fn abi_version() -> u32 {
    ABI
}

#[no_mangle]
pub extern "C" fn ase_alloc(len: usize) -> *mut u8 {
    let mut buffer: Vec<u8> = Vec::new();
    if buffer.try_reserve_exact(len.max(1)).is_err() {
        return std::ptr::null_mut();
    }
    let pointer = buffer.as_mut_ptr();
    std::mem::forget(buffer);
    pointer
}

/// # Safety
/// `pointer` and `len` must come from one `ase_alloc` call.
#[no_mangle]
pub unsafe extern "C" fn ase_free(pointer: *mut u8, len: usize) {
    if !pointer.is_null() {
        drop(Vec::from_raw_parts(pointer, 0, len.max(1)));
    }
}

/// The offsets of every layer chunk's flags, in layer order. Layer chunks
/// (type 0x2004) appear in the first frame; their first word is the flags.
pub fn layer_flag_offsets(bytes: &[u8]) -> Result<Vec<usize>, String> {
    let word = |at: usize| -> Result<u16, String> { bytes.get(at..at + 2).map(|b| u16::from_le_bytes([b[0], b[1]])).ok_or_else(|| "The file is cut short.".to_string()) };
    let dword = |at: usize| -> Result<u32, String> { bytes.get(at..at + 4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]])).ok_or_else(|| "The file is cut short.".to_string()) };
    if bytes.len() < 128 || word(4)? != 0xA5E0 {
        return Err("This isn’t an Aseprite file.".into());
    }
    let frames = word(6)? as usize;
    let mut offsets = Vec::new();
    let mut at = 128;
    for _ in 0..frames {
        let frame_size = dword(at)? as usize;
        if word(at + 4)? != 0xF1FA || frame_size < 16 {
            return Err("The file is damaged (a frame header is wrong).".into());
        }
        let old = word(at + 6)? as usize;
        let new = dword(at + 12)? as usize;
        let chunks = if new != 0 { new } else { old };
        let end = at + frame_size;
        let mut chunk = at + 16;
        for _ in 0..chunks {
            if chunk + 6 > end {
                break;
            }
            let size = dword(chunk)? as usize;
            if word(chunk + 4)? == 0x2004 {
                offsets.push(chunk + 6);
            }
            if size < 6 {
                return Err("The file is damaged (a chunk is too small).".into());
            }
            chunk += size;
        }
        at = end;
    }
    Ok(offsets)
}

fn read(bytes: &[u8]) -> Result<AsepriteFile, String> {
    // asefile can panic on some malformed files; with panic = "abort" that traps, which the page reports.
    AsepriteFile::read(bytes).map_err(|error| format!("This file couldn’t be read: {error}"))
}

/// Opens a file. Returns 0, or -1 with a message from `ase_error`.
///
/// # Safety
/// `bytes` must hold `len` bytes.
#[no_mangle]
pub unsafe extern "C" fn ase_open(bytes: *const u8, len: usize) -> i32 {
    if bytes.is_null() {
        return fail("No file was given.");
    }
    let data = std::slice::from_raw_parts(bytes, len).to_vec();
    if let Err(message) = layer_flag_offsets(&data) {
        return fail(message);
    }
    match read(&data) {
        Ok(file) => {
            OPEN.with(|open| *open.borrow_mut() = Some(Open { bytes: data, file }));
            0
        }
        Err(message) => fail(message),
    }
}

/// Shows or hides layers (one byte per layer, 1 for visible) and reads the file again.
///
/// # Safety
/// `mask` must hold `count` bytes.
#[no_mangle]
pub unsafe extern "C" fn ase_set_visible(mask: *const u8, count: usize) -> i32 {
    let mask = if mask.is_null() { &[][..] } else { std::slice::from_raw_parts(mask, count) };
    OPEN.with(|open| {
        let mut open = open.borrow_mut();
        let Some(current) = open.as_mut() else { return fail("No file is open.") };
        let offsets = match layer_flag_offsets(&current.bytes) {
            Ok(offsets) => offsets,
            Err(message) => return fail(message),
        };
        let mut bytes = current.bytes.clone();
        for (index, &at) in offsets.iter().enumerate() {
            let Some(&visible) = mask.get(index) else { break };
            if visible != 0 { bytes[at] |= 1 } else { bytes[at] &= !1 }
        }
        match read(&bytes) {
            Ok(file) => {
                current.file = file;
                0
            }
            Err(message) => fail(message),
        }
    })
}

/// Renders one frame, all visible layers blended, as RGBA (width × height × 4 bytes).
///
/// # Safety
/// `out` must hold `capacity` bytes.
#[no_mangle]
pub unsafe extern "C" fn ase_render(frame: u32, out: *mut u8, capacity: usize) -> i32 {
    OPEN.with(|open| {
        let open = open.borrow();
        let Some(current) = open.as_ref() else { return fail("No file is open.") };
        if frame >= current.file.num_frames() {
            return fail("That frame isn’t in the file.");
        }
        let image = current.file.frame(frame).image();
        let raw = image.as_raw();
        if raw.len() > capacity || out.is_null() {
            return fail("The output buffer is too small.");
        }
        std::ptr::copy_nonoverlapping(raw.as_ptr(), out, raw.len());
        0
    })
}

/// Renders one layer of one frame on its own (blend mode and opacity applied over transparency).
///
/// # Safety
/// `out` must hold `capacity` bytes.
#[no_mangle]
pub unsafe extern "C" fn ase_render_layer(frame: u32, layer: u32, out: *mut u8, capacity: usize) -> i32 {
    OPEN.with(|open| {
        let open = open.borrow();
        let Some(current) = open.as_ref() else { return fail("No file is open.") };
        if frame >= current.file.num_frames() || layer >= current.file.num_layers() {
            return fail("That frame or layer isn’t in the file.");
        }
        let image = current.file.cel(frame, layer).image();
        let raw = image.as_raw();
        if raw.len() > capacity || out.is_null() {
            return fail("The output buffer is too small.");
        }
        std::ptr::copy_nonoverlapping(raw.as_ptr(), out, raw.len());
        0
    })
}

fn escape(text: &str) -> String {
    let mut out = String::with_capacity(text.len() + 2);
    out.push('"');
    for c in text.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

fn blend_name(mode: BlendMode) -> &'static str {
    match mode {
        BlendMode::Normal => "normal",
        BlendMode::Multiply => "multiply",
        BlendMode::Screen => "screen",
        BlendMode::Overlay => "overlay",
        BlendMode::Darken => "darken",
        BlendMode::Lighten => "lighten",
        BlendMode::ColorDodge => "color_dodge",
        BlendMode::ColorBurn => "color_burn",
        BlendMode::HardLight => "hard_light",
        BlendMode::SoftLight => "soft_light",
        BlendMode::Difference => "difference",
        BlendMode::Exclusion => "exclusion",
        BlendMode::Hue => "hue",
        BlendMode::Saturation => "saturation",
        BlendMode::Color => "color",
        BlendMode::Luminosity => "luminosity",
        BlendMode::Addition => "addition",
        BlendMode::Subtract => "subtract",
        BlendMode::Divide => "divide",
    }
}

/// Describes the open file as JSON: size, color mode, frame durations, layers, tags and slices.
pub fn describe(file: &AsepriteFile) -> String {
    let mut json = String::new();
    let mode = match file.pixel_format() {
        PixelFormat::Rgba => "rgba",
        PixelFormat::Grayscale => "grayscale",
        PixelFormat::Indexed { .. } => "indexed",
    };
    json.push_str(&format!("{{\"width\":{},\"height\":{},\"colorMode\":\"{mode}\",\"frames\":[", file.width(), file.height()));
    let durations: Vec<String> = (0..file.num_frames()).map(|frame| file.frame(frame).duration().to_string()).collect();
    json.push_str(&durations.join(","));
    json.push_str("],\"layers\":[");
    let layers: Vec<String> = (0..file.num_layers())
        .map(|id| {
            let layer = file.layer(id);
            let kind = match layer.layer_type() {
                LayerType::Image => "normal",
                LayerType::Group => "group",
                LayerType::Tilemap(_) => "tilemap",
            };
            let own = layer.flags().contains(asefile::LayerFlags::VISIBLE);
            format!(
                "{{\"name\":{},\"type\":\"{kind}\",\"visible\":{own},\"parent\":{},\"blend\":\"{}\",\"opacity\":{}}}",
                escape(layer.name()),
                layer.parent().map_or(-1, |parent| parent.id() as i64),
                blend_name(layer.blend_mode()),
                layer.opacity()
            )
        })
        .collect();
    json.push_str(&layers.join(","));
    json.push_str("],\"tags\":[");
    let tags: Vec<String> = (0..file.num_tags())
        .map(|id| {
            let tag = file.tag(id);
            let direction = match tag.animation_direction() {
                AnimationDirection::Forward => "forward",
                AnimationDirection::Reverse => "reverse",
                AnimationDirection::PingPong => "pingpong",
            };
            format!("{{\"name\":{},\"from\":{},\"to\":{},\"direction\":\"{direction}\",\"repeat\":{}}}", escape(tag.name()), tag.from_frame(), tag.to_frame(), tag.repeat().map_or(0, |n| n.get()))
        })
        .collect();
    json.push_str(&tags.join(","));
    json.push_str("],\"slices\":[");
    let slices: Vec<String> = file
        .slices()
        .iter()
        .map(|slice| {
            let keys: Vec<String> = slice
                .keys
                .iter()
                .map(|key| {
                    let center = key.slice9.as_ref().map_or("null".to_string(), |nine| format!("[{},{},{},{}]", nine.center_x, nine.center_y, nine.center_width, nine.center_height));
                    let pivot = key.pivot.map_or("null".to_string(), |(x, y)| format!("[{x},{y}]"));
                    format!("{{\"frame\":{},\"x\":{},\"y\":{},\"w\":{},\"h\":{},\"center\":{center},\"pivot\":{pivot}}}", key.from_frame, key.origin.0, key.origin.1, key.size.0, key.size.1)
                })
                .collect();
            format!("{{\"name\":{},\"keys\":[{}]}}", escape(&slice.name), keys.join(","))
        })
        .collect();
    json.push_str(&slices.join(","));
    json.push_str("]}");
    json
}

/// Writes the open file's description (JSON) into `out`. Returns its length.
///
/// # Safety
/// `out` must hold `capacity` bytes.
#[no_mangle]
pub unsafe extern "C" fn ase_info(out: *mut u8, capacity: usize) -> i32 {
    OPEN.with(|open| {
        let open = open.borrow();
        let Some(current) = open.as_ref() else { return fail("No file is open.") };
        let json = describe(&current.file);
        if json.len() > capacity || out.is_null() {
            return -(json.len() as i32) - 2;
        }
        std::ptr::copy_nonoverlapping(json.as_ptr(), out, json.len());
        json.len() as i32
    })
}

/// Copies the last error message into `out`. Returns its length.
///
/// # Safety
/// `out` must hold `capacity` bytes.
#[no_mangle]
pub unsafe extern "C" fn ase_error(out: *mut u8, capacity: usize) -> i32 {
    ERROR.with(|error| {
        let error = error.borrow();
        let length = error.len().min(capacity);
        if !out.is_null() {
            std::ptr::copy_nonoverlapping(error.as_ptr(), out, length);
        }
        length as i32
    })
}

#[no_mangle]
pub extern "C" fn ase_close() {
    OPEN.with(|open| *open.borrow_mut() = None);
}

#[cfg(test)]
mod tests {
    use super::*;

    const DATA: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../tests/data/");

    fn load(name: &str) -> Vec<u8> {
        std::fs::read(format!("{DATA}{name}.aseprite")).unwrap_or_else(|_| panic!("missing test file {name}"))
    }

    #[test]
    fn finds_every_layer_chunk() {
        let bytes = load("layers_and_tags");
        let file = read(&bytes).unwrap();
        assert_eq!(layer_flag_offsets(&bytes).unwrap().len() as u32, file.num_layers());
        assert!(layer_flag_offsets(b"not an aseprite file at all, but long enough to have a header that is 128 bytes long........................................").is_err());
    }

    #[test]
    fn hiding_a_layer_matches_asefile_with_that_layer_hidden() {
        let bytes = load("layers_and_tags");
        let file = read(&bytes).unwrap();
        let offsets = layer_flag_offsets(&bytes).unwrap();
        let mut hidden = bytes.clone();
        hidden[offsets[0]] &= !1;
        let changed = read(&hidden).unwrap();
        assert!(!changed.layer(0).is_visible());
        assert!(file.layer(0).is_visible() || !file.layer(0).flags().contains(asefile::LayerFlags::VISIBLE));
        assert_eq!(changed.num_layers(), file.num_layers());
    }

    #[test]
    fn describes_layers_tags_and_frames() {
        let bytes = load("layers_and_tags");
        let file = read(&bytes).unwrap();
        let json = describe(&file);
        assert!(json.starts_with("{\"width\":"), "{json}");
        assert!(json.contains("\"tags\":[{\"name\":"), "{json}");
        assert!(json.contains("\"frames\":["), "{json}");
        assert_eq!(escape("a\"b\\c\nd"), "\"a\\\"b\\\\c\\nd\"");
    }
}
