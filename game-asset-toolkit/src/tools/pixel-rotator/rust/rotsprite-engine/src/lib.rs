//! Pixel-art rotation for the Pixel Art Rotator.
//!
//! RotSprite, as Xenowhirl described it: the sprite is enlarged 8× with Scale2x
//! applied three times (treating similar colors as equal), the rotation offset is
//! chosen so samples avoid the boundaries between colors, and the big image is
//! rotated and shrunk back in one nearest-neighbor pass. Lost single-pixel details
//! are then put back. No new colors are ever made. This is an independent
//! implementation of that description.
//!
//! A plain `wasm32-unknown-unknown` library with a C ABI, like the other engines:
//! `rot_prepare` copies a sprite in and builds the 8× image once, then each
//! `rot_rotate` call writes one rotation for `output_ptr` as width, height (u32
//! little-endian) and RGBA.

use std::cell::RefCell;

const ABI_VERSION: u32 = 1;
/// Largest sprite: the 8× image of a 512 × 512 sprite is 64 MiB.
pub const MAX_SOURCE_PIXELS: usize = 512 * 512;
pub const MAX_SIDE: usize = 2048;
/// Largest output, in pixels.
pub const MAX_OUTPUT_PIXELS: usize = 4096 * 4096;

pub const FLAG_ROTSPRITE: u32 = 1;
pub const FLAG_BEST_OFFSET: u32 = 2;
pub const FLAG_RESTORE: u32 = 4;

pub const ERR_ARGS: i32 = -1;
pub const ERR_SOURCE_TOO_BIG: i32 = -2;
pub const ERR_OUTPUT_TOO_BIG: i32 = -3;
pub const ERR_MEMORY: i32 = -4;
pub const ERR_NOT_PREPARED: i32 = -5;

/// A prepared sprite: its pixels, the 8× image and which big pixels sit on a color boundary.
pub struct Sprite {
    pub width: usize,
    pub height: usize,
    pub pixels: Vec<u32>,
    big: Vec<u32>,
    edge: Vec<bool>,
}

/// One rotation: its size and pixels (RGBA packed little-endian in a u32).
pub struct Rotated {
    pub width: usize,
    pub height: usize,
    pub pixels: Vec<u32>,
}

thread_local! {
    static SPRITE: RefCell<Option<Sprite>> = const { RefCell::new(None) };
    static OUTPUT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

#[no_mangle]
pub extern "C" fn abi_version() -> u32 { ABI_VERSION }

#[no_mangle]
pub extern "C" fn rot_alloc(len: usize) -> *mut u8 {
    let mut buffer: Vec<u8> = Vec::new();
    if buffer.try_reserve_exact(len.max(1)).is_err() { return std::ptr::null_mut(); }
    buffer.resize(len.max(1), 0);
    Box::into_raw(buffer.into_boxed_slice()) as *mut u8
}

/// # Safety
/// `ptr` and `len` must come from `rot_alloc`.
#[no_mangle]
pub unsafe extern "C" fn rot_free(ptr: *mut u8, len: usize) {
    if !ptr.is_null() { drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len.max(1)))); }
}

/// Copies `width × height` RGBA pixels in and builds the 8× image. Returns 0 or an error code.
///
/// # Safety
/// `ptr` must point at `width * height * 4` readable bytes.
#[no_mangle]
pub unsafe extern "C" fn rot_prepare(ptr: *const u8, width: u32, height: u32, tolerance: u32) -> i32 {
    let (width, height) = (width as usize, height as usize);
    if ptr.is_null() || width == 0 || height == 0 { return ERR_ARGS; }
    if width > MAX_SIDE || height > MAX_SIDE || width * height > MAX_SOURCE_PIXELS { return ERR_SOURCE_TOO_BIG; }
    let bytes = std::slice::from_raw_parts(ptr, width * height * 4);
    match Sprite::new(bytes, width, height, tolerance.min(255) as u8) {
        Ok(sprite) => { SPRITE.with(|slot| *slot.borrow_mut() = Some(sprite)); 0 }
        Err(code) => code,
    }
}

/// Rotates the prepared sprite `angle` degrees clockwise and enlarges it `scale` times.
/// A zero `cell_width`/`cell_height` fits the rotated sprite; otherwise the sprite is
/// centered in a cell of that size (in sprite pixels). Returns 0 or an error code.
#[no_mangle]
pub extern "C" fn rot_rotate(angle: f64, scale: u32, flags: u32, cell_width: u32, cell_height: u32) -> i32 {
    let result = SPRITE.with(|slot| {
        let slot = slot.borrow();
        let sprite = slot.as_ref().ok_or(ERR_NOT_PREPARED)?;
        let cell = if cell_width > 0 && cell_height > 0 { Some((cell_width as usize, cell_height as usize)) } else { None };
        sprite.rotate(angle, scale as usize, flags, cell)
    });
    match result {
        Ok(rotated) => {
            OUTPUT.with(|output| {
                let mut output = output.borrow_mut();
                output.clear();
                if output.try_reserve_exact(8 + rotated.pixels.len() * 4).is_err() { return ERR_MEMORY; }
                output.extend_from_slice(&(rotated.width as u32).to_le_bytes());
                output.extend_from_slice(&(rotated.height as u32).to_le_bytes());
                for pixel in &rotated.pixels { output.extend_from_slice(&pixel.to_le_bytes()); }
                0
            })
        }
        Err(code) => code,
    }
}

#[no_mangle]
pub extern "C" fn output_ptr() -> *const u8 { OUTPUT.with(|output| output.borrow().as_ptr()) }

#[no_mangle]
pub extern "C" fn output_len() -> usize { OUTPUT.with(|output| output.borrow().len()) }

/// Releases the prepared sprite and the last output.
#[no_mangle]
pub extern "C" fn rot_reset() {
    SPRITE.with(|slot| *slot.borrow_mut() = None);
    OUTPUT.with(|output| *output.borrow_mut() = Vec::new());
}

/* ------------------------------------------------------------------ Colors */

/// Packs RGBA bytes, with every fully transparent pixel made the same color.
fn pack(bytes: &[u8]) -> u32 {
    if bytes[3] == 0 { 0 } else { u32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]) }
}

/// Whether two colors count as the same: equal, or within `tolerance` on every channel.
#[inline]
fn similar(a: u32, b: u32, tolerance: u8) -> bool {
    if a == b { return true; }
    if tolerance == 0 || a == 0 || b == 0 { return false; }
    let t = tolerance as i32;
    (0..4).all(|i| {
        let (x, y) = ((a >> (i * 8)) & 0xff, (b >> (i * 8)) & 0xff);
        (x as i32 - y as i32).abs() <= t
    })
}

/// One Scale2x pass, comparing colors with `tolerance`. Edges repeat the border pixel.
pub fn scale2x(pixels: &[u32], width: usize, height: usize, tolerance: u8) -> Vec<u32> {
    let mut out = vec![0u32; width * height * 4];
    let at = |x: isize, y: isize| pixels[(y.clamp(0, height as isize - 1) as usize) * width + x.clamp(0, width as isize - 1) as usize];
    let same = |a: u32, b: u32| similar(a, b, tolerance);
    for y in 0..height as isize {
        for x in 0..width as isize {
            let p = at(x, y);
            let (a, b, c, d) = (at(x, y - 1), at(x + 1, y), at(x - 1, y), at(x, y + 1));
            let e0 = if same(c, a) && !same(c, d) && !same(a, b) { a } else { p };
            let e1 = if same(a, b) && !same(a, c) && !same(b, d) { b } else { p };
            let e2 = if same(d, c) && !same(d, b) && !same(c, a) { c } else { p };
            let e3 = if same(b, d) && !same(b, a) && !same(d, c) { d } else { p };
            let (ox, oy) = (x as usize * 2, y as usize * 2);
            out[oy * width * 2 + ox] = e0;
            out[oy * width * 2 + ox + 1] = e1;
            out[(oy + 1) * width * 2 + ox] = e2;
            out[(oy + 1) * width * 2 + ox + 1] = e3;
        }
    }
    out
}

impl Sprite {
    pub fn new(bytes: &[u8], width: usize, height: usize, tolerance: u8) -> Result<Sprite, i32> {
        if bytes.len() < width * height * 4 { return Err(ERR_ARGS); }
        let mut pixels = Vec::new();
        pixels.try_reserve_exact(width * height).map_err(|_| ERR_MEMORY)?;
        pixels.extend(bytes.chunks_exact(4).take(width * height).map(pack));
        let mut big = pixels.clone();
        for step in 0..3 { big = scale2x(&big, width << step, height << step, tolerance); }
        let (bw, bh) = (width * 8, height * 8);
        let mut edge = vec![false; bw * bh];
        for y in 0..bh {
            for x in 0..bw {
                let p = big[y * bw + x];
                edge[y * bw + x] = (x > 0 && big[y * bw + x - 1] != p) || (x + 1 < bw && big[y * bw + x + 1] != p)
                    || (y > 0 && big[(y - 1) * bw + x] != p) || (y + 1 < bh && big[(y + 1) * bw + x] != p);
            }
        }
        Ok(Sprite { width, height, pixels, big, edge })
    }

    /// The size that fits the sprite rotated `angle` degrees, keeping the parity of the side it
    /// mostly lies along so pixel centers stay on pixel centers.
    pub fn fitted_size(&self, angle: f64) -> (usize, usize) {
        let (sin, cos) = angle.to_radians().sin_cos();
        let (s, c) = (sin.abs(), cos.abs());
        let (w, h) = (self.width as f64, self.height as f64);
        let fit = |extent: f64, parity: usize| {
            let mut size = (extent - 1e-6).ceil().max(1.0) as usize;
            if size % 2 != parity % 2 { size += 1; }
            size
        };
        let (along_w, along_h) = if c >= s { (self.width, self.height) } else { (self.height, self.width) };
        (fit(w * c + h * s, along_w), fit(w * s + h * c, along_h))
    }

    pub fn rotate(&self, angle: f64, scale: usize, flags: u32, cell: Option<(usize, usize)>) -> Result<Rotated, i32> {
        if !angle.is_finite() || !(1..=8).contains(&scale) { return Err(ERR_ARGS); }
        let angle = angle.rem_euclid(360.0);
        let (cw, ch) = cell.unwrap_or_else(|| self.fitted_size(angle));
        let (ow, oh) = (cw * scale, ch * scale);
        if ow * oh > MAX_OUTPUT_PIXELS { return Err(ERR_OUTPUT_TOO_BIG); }
        let quarter = (angle / 90.0).round();
        if (angle - quarter * 90.0).abs() < 1e-9 {
            return Ok(self.quarter_turn(quarter as usize % 4, scale, cw, ch));
        }
        let (sin, cos) = angle.to_radians().sin_cos();
        let (w, h) = (self.width as f64, self.height as f64);
        // Sprite coordinates of output pixel (x, y)'s center.
        let source = |x: usize, y: usize| {
            let px = (x as f64 + 0.5) / scale as f64 - cw as f64 / 2.0;
            let py = (y as f64 + 0.5) / scale as f64 - ch as f64 / 2.0;
            (px * cos + py * sin + w / 2.0, -px * sin + py * cos + h / 2.0)
        };
        let mut pixels = vec![0u32; ow * oh];
        let mut shift = (0.0, 0.0);
        if flags & FLAG_ROTSPRITE == 0 {
            for y in 0..oh {
                for x in 0..ow {
                    let (u, v) = source(x, y);
                    if u >= 0.0 && v >= 0.0 && u < w && v < h { pixels[y * ow + x] = self.pixels[v as usize * self.width + u as usize]; }
                }
            }
        } else {
            let (bw, bh) = (self.width as isize * 8, self.height as isize * 8);
            let points: Vec<(f64, f64)> = (0..oh).flat_map(|y| (0..ow).map(move |x| (x, y))).map(|(x, y)| source(x, y)).collect();
            let sample = |(u, v): (f64, f64), (dx, dy): (isize, isize)| -> Option<usize> {
                let (bx, by) = ((u * 8.0).floor() as isize + dx, (v * 8.0).floor() as isize + dy);
                if bx < 0 || by < 0 || bx >= bw || by >= bh { None } else { Some(by as usize * bw as usize + bx as usize) }
            };
            let mut best = (0isize, 0isize);
            if flags & FLAG_BEST_OFFSET != 0 {
                // Every shift within one sprite pixel for small outputs, every other one for large.
                let step = if ow * oh > 512 * 512 { 2 } else { 1 };
                let mut candidates: Vec<(isize, isize)> = Vec::new();
                for dy in (-4..4).step_by(step) { for dx in (-4..4).step_by(step) { candidates.push((dx, dy)); } }
                candidates.sort_by_key(|&(dx, dy)| dx.abs() + dy.abs());
                let mut lowest = usize::MAX;
                for offset in candidates {
                    let hits = points.iter().filter(|&&point| sample(point, offset).is_some_and(|i| self.edge[i])).count();
                    if hits < lowest { lowest = hits; best = offset; }
                }
            }
            shift = (best.0 as f64 / 8.0, best.1 as f64 / 8.0);
            for (i, &point) in points.iter().enumerate() {
                if let Some(index) = sample(point, best) { pixels[i] = self.big[index]; }
            }
        }
        let mut rotated = Rotated { width: ow, height: oh, pixels };
        if flags & FLAG_RESTORE != 0 { self.restore(&mut rotated, sin, cos, scale, (cw, ch), shift); }
        Ok(rotated)
    }

    /// Exact rotations by quarter turns, enlarged by repeating pixels, centered in the cell.
    fn quarter_turn(&self, turns: usize, scale: usize, cw: usize, ch: usize) -> Rotated {
        let (w, h) = (self.width, self.height);
        let (rw, rh) = if turns % 2 == 1 { (h, w) } else { (w, h) };
        let (ox, oy) = ((cw as isize - rw as isize).div_euclid(2), (ch as isize - rh as isize).div_euclid(2));
        let (ow, oh) = (cw * scale, ch * scale);
        let mut pixels = vec![0u32; ow * oh];
        for y in 0..rh {
            for x in 0..rw {
                let (sx, sy) = match turns { 0 => (x, y), 1 => (y, h - 1 - x), 2 => (w - 1 - x, h - 1 - y), _ => (w - 1 - y, x) };
                let (tx, ty) = (x as isize + ox, y as isize + oy);
                if tx < 0 || ty < 0 || tx >= cw as isize || ty >= ch as isize { continue; }
                let color = self.pixels[sy * w + sx];
                for j in 0..scale { for i in 0..scale { pixels[(ty as usize * scale + j) * ow + tx as usize * scale + i] = color; } }
            }
        }
        Rotated { width: ow, height: oh, pixels }
    }

    /// Puts back single-pixel details the rotation skipped: a pixel that differs from at least
    /// three of its neighbors, whose color is nowhere near where it lands, on a flat spot.
    fn restore(&self, rotated: &mut Rotated, sin: f64, cos: f64, scale: usize, (cw, ch): (usize, usize), shift: (f64, f64)) {
        let (w, h) = (self.width, self.height);
        let (ow, oh) = (rotated.width as isize, rotated.height as isize);
        let k = scale as isize;
        for sy in 0..h {
            for sx in 0..w {
                let color = self.pixels[sy * w + sx];
                let neighbors = [(sx as isize - 1, sy as isize), (sx as isize + 1, sy as isize), (sx as isize, sy as isize - 1), (sx as isize, sy as isize + 1)];
                let differ = neighbors.iter().filter(|&&(x, y)| x < 0 || y < 0 || x >= w as isize || y >= h as isize || self.pixels[y as usize * w + x as usize] != color).count();
                if differ < 3 { continue; }
                // Where the pixel's center lands, in output pixels.
                let (px, py) = (sx as f64 + 0.5 - shift.0 - w as f64 / 2.0, sy as f64 + 0.5 - shift.1 - h as f64 / 2.0);
                let (rx, ry) = (px * cos - py * sin + cw as f64 / 2.0, px * sin + py * cos + ch as f64 / 2.0);
                let (cx, cy) = ((rx * scale as f64).floor() as isize, (ry * scale as f64).floor() as isize);
                if cx < 0 || cy < 0 || cx >= ow || cy >= oh { continue; }
                let at = |x: isize, y: isize| -> Option<u32> { if x < 0 || y < 0 || x >= ow || y >= oh { None } else { Some(rotated.pixels[(y * ow + x) as usize]) } };
                let here = rotated.pixels[(cy * ow + cx) as usize];
                if here == color { continue; }
                let flat = [(cx - k, cy), (cx + k, cy), (cx, cy - k), (cx, cy + k)].iter().filter(|&&(x, y)| at(x, y) == Some(here)).count();
                if flat < 3 { continue; }
                let nearby = (-k..=k).any(|dy| (-k..=k).any(|dx| at(cx + dx, cy + dy) == Some(color)));
                if nearby { continue; }
                let (bx, by) = ((rx * scale as f64 - scale as f64 / 2.0).round() as isize, (ry * scale as f64 - scale as f64 / 2.0).round() as isize);
                for y in by..by + k { for x in bx..bx + k { if x >= 0 && y >= 0 && x < ow && y < oh { rotated.pixels[(y * ow + x) as usize] = color; } } }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    const ALL: u32 = FLAG_ROTSPRITE | FLAG_BEST_OFFSET | FLAG_RESTORE;

    fn sprite(width: usize, height: usize, pixel: impl Fn(usize, usize) -> [u8; 4]) -> Sprite {
        let bytes: Vec<u8> = (0..height).flat_map(|y| (0..width).map(move |x| (x, y))).flat_map(|(x, y)| pixel(x, y)).collect();
        Sprite::new(&bytes, width, height, 0).unwrap()
    }
    /// A little ship: a body, an outline and a one-pixel window.
    fn ship() -> Sprite {
        sprite(16, 12, |x, y| {
            let inside = (2..14).contains(&x) && (3..9).contains(&y);
            let border = inside && (x == 2 || x == 13 || y == 3 || y == 8);
            if (x, y) == (10, 5) { [255, 255, 0, 255] } else if border { [20, 20, 40, 255] } else if inside { [200, 40, 40, 255] } else { [0, 0, 0, 0] }
        })
    }
    fn colors(pixels: &[u32]) -> HashSet<u32> { pixels.iter().copied().collect() }

    #[test]
    fn zero_degrees_is_the_sprite_itself() {
        let s = ship();
        for flags in [0, ALL] {
            let r = s.rotate(0.0, 1, flags, None).unwrap();
            assert_eq!((r.width, r.height), (16, 12));
            assert_eq!(r.pixels, s.pixels);
        }
    }

    #[test]
    fn quarter_turns_are_exact() {
        let s = sprite(3, 2, |x, y| [x as u8 * 10 + y as u8, 0, 0, 255]);
        let r = s.rotate(90.0, 1, ALL, None).unwrap();
        assert_eq!((r.width, r.height), (2, 3));
        // Clockwise: the bottom-left pixel ends up top-left.
        let at = |x: usize, y: usize| r.pixels[y * 2 + x] & 0xff;
        assert_eq!([at(0, 0), at(1, 0), at(0, 2), at(1, 2)], [1, 0, 21, 20]);
        let half = s.rotate(-180.0, 2, ALL, None).unwrap();
        assert_eq!((half.width, half.height), (6, 4));
        assert_eq!(half.pixels[0] & 0xff, 21);
        assert_eq!(s.rotate(450.0, 1, ALL, None).unwrap().pixels, r.pixels);
    }

    #[test]
    fn no_new_colors_at_any_angle() {
        let s = ship();
        let mut allowed = colors(&s.pixels);
        allowed.insert(0);
        for angle in [7.5, 22.5, 33.0, 45.0, 67.0, 120.0, 200.0, 315.5] {
            for scale in [1, 2, 4] {
                let r = s.rotate(angle, scale, ALL, None).unwrap();
                assert!(colors(&r.pixels).is_subset(&allowed), "angle {angle} scale {scale}");
            }
        }
    }

    #[test]
    fn the_one_pixel_window_survives() {
        let s = ship();
        for angle in (5..360).step_by(5).map(f64::from) {
            let r = s.rotate(angle, 1, ALL, None).unwrap();
            assert!(r.pixels.contains(&pack(&[255, 255, 0, 255])), "window lost at {angle}°");
        }
    }

    #[test]
    fn a_rotated_square_keeps_its_area() {
        let s = sprite(20, 20, |x, y| if (4..16).contains(&x) && (4..16).contains(&y) { [9, 9, 9, 255] } else { [0, 0, 0, 0] });
        for angle in [15.0, 30.0, 45.0] {
            let r = s.rotate(angle, 1, ALL, None).unwrap();
            let area = r.pixels.iter().filter(|&&p| p != 0).count() as i32;
            assert!((area - 144).abs() <= 16, "{angle}°: {area} pixels instead of about 144");
        }
    }

    #[test]
    fn fitted_size_holds_the_corners_and_cells_center() {
        let s = ship();
        assert_eq!(s.fitted_size(45.0), (20, 20));
        assert_eq!(s.fitted_size(90.0), (12, 16));
        let r = s.rotate(30.0, 3, ALL, Some((21, 21))).unwrap();
        assert_eq!((r.width, r.height), (63, 63));
        let q = s.rotate(90.0, 1, 0, Some((20, 20))).unwrap();
        assert_eq!(q.pixels.iter().filter(|&&p| p != 0).count(), s.pixels.iter().filter(|&&p| p != 0).count());
    }

    #[test]
    fn scale2x_rounds_a_staircase() {
        // A diagonal: Scale2x fills the inner corners of the steps.
        let s = sprite(3, 3, |x, y| if x <= y { [255, 0, 0, 255] } else { [0, 0, 0, 0] });
        let big = scale2x(&s.pixels, 3, 3, 0);
        let red = pack(&[255, 0, 0, 255]);
        // The top-right quarter of the transparent pixel at (0, 1)... is unchanged; the empty (1, 0)
        // pixel's bottom-left quarter turns red because its left and bottom neighbors are red.
        assert_eq!(big[1 * 6 + 2], red);
        assert_eq!(big[0 * 6 + 3], 0);
    }

    #[test]
    fn tolerance_treats_near_shades_as_one() {
        assert!(similar(pack(&[100, 100, 100, 255]), pack(&[104, 98, 100, 255]), 4));
        assert!(!similar(pack(&[100, 100, 100, 255]), pack(&[105, 100, 100, 255]), 4));
        assert!(!similar(0, pack(&[1, 1, 1, 255]), 255));
    }

    #[test]
    fn nearest_mode_and_limits() {
        let s = ship();
        let r = s.rotate(45.0, 1, 0, None).unwrap();
        assert!(colors(&r.pixels).is_subset(&colors(&s.pixels).union(&HashSet::from([0])).copied().collect()));
        assert_eq!(s.rotate(10.0, 9, ALL, None).err(), Some(ERR_ARGS));
        assert_eq!(s.rotate(f64::NAN, 1, ALL, None).err(), Some(ERR_ARGS));
        assert_eq!(s.rotate(10.0, 8, ALL, Some((600, 600))).err(), Some(ERR_OUTPUT_TOO_BIG));
    }
}
