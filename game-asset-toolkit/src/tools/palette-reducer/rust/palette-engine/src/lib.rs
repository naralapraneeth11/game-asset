//! Palette engine for the Palette Reducer.
//!
//! Builds a palette for one or more RGBA images and maps pixels onto any
//! palette, with optional dithering. Distances are measured in Oklab, so
//! "nearest" matches what people see rather than raw RGB.
//!
//! Palette building:
//! 1. Every image is added to a shared histogram (6 bits per channel, or
//!    5 bits per channel plus 3 bits of alpha when soft alpha is kept).
//! 2. If the opaque colors already fit, they are returned exactly, so pixel
//!    art that is within the limit comes back untouched.
//! 3. Otherwise median cut splits the histogram into boxes at the point that
//!    removes the most error, and k-means refines the box centers.
//!
//! Remapping supports no dithering, ordered dithering (a Bayer pattern that
//! mixes the best pair of nearby palette colors, not just lighter and
//! darker) and serpentine Floyd–Steinberg error diffusion.
//!
//! The ABI is plain C: JavaScript allocates with `pal_alloc`, copies pixels
//! in, and reads results back from linear memory. Bump `ABI_VERSION`
//! whenever an export's signature or meaning changes.

use std::alloc::{alloc, dealloc, Layout};

const ABI_VERSION: u32 = 1;
const BINS: usize = 1 << 18;
const EXACT_CAPACITY: usize = 1024;
const EXACT_LIMIT: usize = 512;
const KMEANS_ROUNDS: usize = 10;

// ---------------------------------------------------------------- color math

type Vec4 = [f32; 4];

fn srgb_to_linear(channel: u8) -> f32 {
    let c = channel as f32 / 255.0;
    if c <= 0.04045 { c / 12.92 } else { ((c + 0.055) / 1.055).powf(2.4) }
}

fn linear_to_srgb(c: f32) -> u8 {
    let c = c.clamp(0.0, 1.0);
    let s = if c <= 0.003_130_8 { c * 12.92 } else { 1.055 * c.powf(1.0 / 2.4) - 0.055 };
    (s * 255.0 + 0.5).clamp(0.0, 255.0) as u8
}

struct Lut([f32; 256]);

impl Lut {
    fn new() -> Self {
        let mut table = [0.0; 256];
        for (i, value) in table.iter_mut().enumerate() { *value = srgb_to_linear(i as u8); }
        Lut(table)
    }

    fn oklab(&self, r: u8, g: u8, b: u8) -> [f32; 3] {
        let (r, g, b) = (self.0[r as usize], self.0[g as usize], self.0[b as usize]);
        let l = (0.412_221_47 * r + 0.536_332_55 * g + 0.051_445_99 * b).cbrt();
        let m = (0.211_903_5 * r + 0.680_699_5 * g + 0.107_396_96 * b).cbrt();
        let s = (0.088_302_46 * r + 0.281_718_85 * g + 0.629_978_7 * b).cbrt();
        [
            0.210_454_26 * l + 0.793_617_8 * m - 0.004_072_047 * s,
            1.977_998_5 * l - 2.428_592_2 * m + 0.450_593_7 * s,
            0.025_904_037 * l + 0.782_771_77 * m - 0.808_675_77 * s,
        ]
    }
}

fn oklab_to_srgb(lab: [f32; 3]) -> [u8; 3] {
    let l = lab[0] + 0.396_337_78 * lab[1] + 0.215_803_76 * lab[2];
    let m = lab[0] - 0.105_561_346 * lab[1] - 0.063_854_17 * lab[2];
    let s = lab[0] - 0.089_484_18 * lab[1] - 1.291_485_5 * lab[2];
    let (l, m, s) = (l * l * l, m * m * m, s * s * s);
    [
        linear_to_srgb(4.076_741_7 * l - 3.307_711_6 * m + 0.230_969_94 * s),
        linear_to_srgb(-1.268_438 * l + 2.609_757_4 * m - 0.341_319_38 * s),
        linear_to_srgb(-0.004_196_086 * l - 0.703_418_6 * m + 1.707_614_7 * s),
    ]
}

/// The point a color occupies in the search space. Cutout mode uses plain
/// Oklab; soft mode premultiplies by alpha, so color differences fade as
/// pixels become transparent, and adds alpha as a fourth axis.
fn point(lut: &Lut, r: u8, g: u8, b: u8, a: u8, soft: bool) -> Vec4 {
    let lab = lut.oklab(r, g, b);
    if soft {
        let alpha = a as f32 / 255.0;
        [lab[0] * alpha, lab[1] * alpha, lab[2] * alpha, alpha]
    } else {
        [lab[0], lab[1], lab[2], 0.0]
    }
}

fn distance(p: &Vec4, q: &Vec4) -> f32 {
    let d = [p[0] - q[0], p[1] - q[1], p[2] - q[2], p[3] - q[3]];
    d[0] * d[0] + d[1] * d[1] + d[2] * d[2] + d[3] * d[3]
}

fn point_to_rgba(p: &Vec4, soft: bool) -> [u8; 4] {
    if soft {
        let alpha = p[3].clamp(0.0, 1.0);
        if alpha < 1.0 / 510.0 { return [0, 0, 0, 0]; }
        let rgb = oklab_to_srgb([p[0] / alpha, p[1] / alpha, p[2] / alpha]);
        [rgb[0], rgb[1], rgb[2], (alpha * 255.0 + 0.5) as u8]
    } else {
        let rgb = oklab_to_srgb([p[0], p[1], p[2]]);
        [rgb[0], rgb[1], rgb[2], 255]
    }
}

// ----------------------------------------------------------------- histogram

#[derive(Clone, Copy, Default)]
struct Bin { count: u32, r: u64, g: u64, b: u64, a: u64 }

/// A small open-addressing set of exact RGBA colors, used to return palettes
/// unchanged when they already fit. It gives up once it holds more colors
/// than any palette can.
struct ExactSet { keys: Vec<u32>, counts: Vec<u32>, len: usize, overflow: bool }

impl ExactSet {
    fn new() -> Self { ExactSet { keys: vec![0; EXACT_CAPACITY], counts: vec![0; EXACT_CAPACITY], len: 0, overflow: false } }

    fn insert(&mut self, key: u32) {
        if self.overflow { return; }
        let mut slot = (key.wrapping_mul(0x9E37_79B1) >> 22) as usize & (EXACT_CAPACITY - 1);
        loop {
            if self.counts[slot] == 0 {
                if self.len >= EXACT_LIMIT { self.overflow = true; return; }
                self.keys[slot] = key;
                self.counts[slot] = 1;
                self.len += 1;
                return;
            }
            if self.keys[slot] == key { self.counts[slot] = self.counts[slot].saturating_add(1); return; }
            slot = (slot + 1) & (EXACT_CAPACITY - 1);
        }
    }
}

struct Histogram { soft: bool, bins: Vec<Bin>, exact: ExactSet, transparent: bool, pixels: u64 }

impl Histogram {
    fn new(soft: bool) -> Self { Histogram { soft, bins: vec![Bin::default(); BINS], exact: ExactSet::new(), transparent: false, pixels: 0 } }

    fn add(&mut self, rgba: &[u8]) {
        for px in rgba.chunks_exact(4) {
            let (r, g, b, a) = (px[0], px[1], px[2], px[3]);
            let key = if self.soft {
                if a == 0 { self.transparent = true; continue; }
                ((r as usize >> 3) << 13) | ((g as usize >> 3) << 8) | ((b as usize >> 3) << 3) | (a as usize >> 5)
            } else {
                if a < 128 { self.transparent = true; continue; }
                ((r as usize >> 2) << 12) | ((g as usize >> 2) << 6) | (b as usize >> 2)
            };
            let alpha = if self.soft { a } else { 255 };
            self.exact.insert(u32::from_le_bytes([r, g, b, alpha]));
            let bin = &mut self.bins[key];
            bin.count += 1;
            bin.r += r as u64;
            bin.g += g as u64;
            bin.b += b as u64;
            bin.a += alpha as u64;
            self.pixels += 1;
        }
    }

    /// The palette as RGBA bytes: the transparent entry first when any pixel
    /// was transparent, then the visible colors from darkest to lightest.
    fn build(&self, max_colors: usize) -> Vec<[u8; 4]> {
        let lut = Lut::new();
        let budget = max_colors.clamp(1, if self.transparent { 255 } else { 256 });
        let mut colors: Vec<[u8; 4]> = Vec::new();
        if self.pixels > 0 {
            if !self.exact.overflow && self.exact.len <= budget {
                for (slot, &count) in self.exact.counts.iter().enumerate() {
                    if count > 0 { colors.push(self.exact.keys[slot].to_le_bytes()); }
                }
            } else {
                colors = self.cluster(&lut, budget);
            }
        }
        let soft = self.soft;
        colors.sort_by(|a, b| {
            let (pa, pb) = (point(&lut, a[0], a[1], a[2], a[3], soft), point(&lut, b[0], b[1], b[2], b[3], soft));
            let (la, lb) = (if soft { pa[0] / pa[3].max(1e-6) } else { pa[0] }, if soft { pb[0] / pb[3].max(1e-6) } else { pb[0] });
            la.partial_cmp(&lb).unwrap_or(std::cmp::Ordering::Equal).then(a[3].cmp(&b[3]))
        });
        colors.dedup();
        if self.transparent { colors.insert(0, [0, 0, 0, 0]); }
        colors
    }

    fn cluster(&self, lut: &Lut, k: usize) -> Vec<[u8; 4]> {
        let mut items: Vec<(Vec4, f32)> = Vec::new();
        for bin in self.bins.iter().filter(|bin| bin.count > 0) {
            let n = bin.count as u64;
            let mean = |sum: u64| ((sum + n / 2) / n) as u8;
            items.push((point(lut, mean(bin.r), mean(bin.g), mean(bin.b), mean(bin.a), self.soft), bin.count as f32));
        }
        let mut centers = median_cut(&mut items, k);
        kmeans(&items, &mut centers);
        let mut colors: Vec<[u8; 4]> = centers.iter().map(|c| point_to_rgba(c, self.soft)).collect();
        colors.sort();
        colors.dedup();
        colors
    }
}

// ---------------------------------------------------------------- clustering

struct Box { start: usize, end: usize, error: f64 }

fn box_error(items: &[(Vec4, f32)]) -> f64 {
    let (mut weight, mut sum, mut squares) = (0f64, [0f64; 4], 0f64);
    for (p, w) in items {
        let w = *w as f64;
        weight += w;
        for (total, &x) in sum.iter_mut().zip(p) {
            *total += w * x as f64;
            squares += w * (x as f64) * (x as f64);
        }
    }
    if weight == 0.0 { return 0.0; }
    (squares - sum.iter().map(|s| s * s).sum::<f64>() / weight).max(0.0)
}

fn weighted_mean(items: &[(Vec4, f32)]) -> Vec4 {
    let (mut weight, mut sum) = (0f64, [0f64; 4]);
    for (p, w) in items {
        weight += *w as f64;
        for axis in 0..4 { sum[axis] += *w as f64 * p[axis] as f64; }
    }
    let weight = weight.max(1e-12);
    [(sum[0] / weight) as f32, (sum[1] / weight) as f32, (sum[2] / weight) as f32, (sum[3] / weight) as f32]
}

/// Splits the box with the most error until there are `k` boxes. Each split
/// is along the axis with the widest spread, at the point that leaves the
/// least error on that axis.
fn median_cut(items: &mut [(Vec4, f32)], k: usize) -> Vec<Vec4> {
    let mut boxes = vec![Box { start: 0, end: items.len(), error: box_error(items) }];
    while boxes.len() < k {
        let Some((index, _)) = boxes.iter().enumerate().filter(|(_, b)| b.end - b.start > 1 && b.error > 0.0)
            .max_by(|a, b| a.1.error.partial_cmp(&b.1.error).unwrap_or(std::cmp::Ordering::Equal)) else { break };
        let (start, end) = (boxes[index].start, boxes[index].end);
        let slice = &mut items[start..end];
        let mean = weighted_mean(slice);
        let mut spread = [0f64; 4];
        for (p, w) in slice.iter() { for axis in 0..4 { let d = (p[axis] - mean[axis]) as f64; spread[axis] += *w as f64 * d * d; } }
        let axis = (0..4).max_by(|&a, &b| spread[a].partial_cmp(&spread[b]).unwrap_or(std::cmp::Ordering::Equal)).unwrap_or(0);
        slice.sort_unstable_by(|a, b| a.0[axis].partial_cmp(&b.0[axis]).unwrap_or(std::cmp::Ordering::Equal));
        // Prefix sums give the one-axis error on each side of every cut.
        let (total_w, total_s, total_q) = slice.iter().fold((0f64, 0f64, 0f64), |(w, s, q), (p, pw)| {
            let (x, pw) = (p[axis] as f64, *pw as f64);
            (w + pw, s + pw * x, q + pw * x * x)
        });
        let (mut w, mut s, mut q) = (0f64, 0f64, 0f64);
        let (mut best, mut cut) = (f64::INFINITY, slice.len() / 2);
        for i in 0..slice.len() - 1 {
            let (x, pw) = (slice[i].0[axis] as f64, slice[i].1 as f64);
            w += pw; s += pw * x; q += pw * x * x;
            if slice[i].0[axis] == slice[i + 1].0[axis] { continue; }
            let (rw, rs, rq) = (total_w - w, total_s - s, total_q - q);
            let error = (q - s * s / w) + (rq - rs * rs / rw.max(1e-12));
            if error < best { best = error; cut = i + 1; }
        }
        if best.is_infinite() { boxes[index].error = 0.0; continue; }
        let middle = start + cut;
        boxes[index] = Box { start, end: middle, error: box_error(&items[start..middle]) };
        boxes.push(Box { start: middle, end, error: box_error(&items[middle..end]) });
    }
    boxes.iter().map(|b| weighted_mean(&items[b.start..b.end])).collect()
}

/// Lloyd's k-means over the weighted histogram, starting from the median-cut
/// centers. Stops early once no center moves noticeably.
fn kmeans(items: &[(Vec4, f32)], centers: &mut [Vec4]) {
    if centers.len() < 2 { return; }
    for _ in 0..KMEANS_ROUNDS {
        let search = Search::new(centers.to_vec(), None);
        let mut sums = vec![([0f64; 4], 0f64); centers.len()];
        for (p, w) in items {
            let nearest = search.nearest(p);
            let entry = &mut sums[nearest];
            for (total, &x) in entry.0.iter_mut().zip(p) { *total += *w as f64 * x as f64; }
            entry.1 += *w as f64;
        }
        let mut moved = 0f32;
        for (center, (sum, weight)) in centers.iter_mut().zip(sums) {
            if weight <= 0.0 { continue; }
            let next = [(sum[0] / weight) as f32, (sum[1] / weight) as f32, (sum[2] / weight) as f32, (sum[3] / weight) as f32];
            moved = moved.max(distance(center, &next));
            *center = next;
        }
        if moved < 1e-7 { break; }
    }
}

// ------------------------------------------------------------ nearest search

/// Nearest-color search over a palette. Entries are kept sorted by the first
/// axis (lightness, or premultiplied lightness), and the scan stops once that
/// axis alone is farther than the best match so far.
struct Search { points: Vec<Vec4>, order: Vec<usize>, keys: Vec<f32> }

impl Search {
    fn new(points: Vec<Vec4>, only: Option<&[bool]>) -> Self {
        let mut order: Vec<usize> = (0..points.len()).filter(|&i| only.is_none_or(|mask| mask[i])).collect();
        order.sort_by(|&a, &b| points[a][0].partial_cmp(&points[b][0]).unwrap_or(std::cmp::Ordering::Equal));
        let keys = order.iter().map(|&i| points[i][0]).collect();
        Search { points, order, keys }
    }

    fn is_empty(&self) -> bool { self.order.is_empty() }

    fn nearest(&self, p: &Vec4) -> usize {
        let n = self.order.len();
        let start = self.keys.partition_point(|&k| k < p[0]);
        let (mut best, mut best_d) = (self.order[start.min(n - 1)], f32::INFINITY);
        let (mut lo, mut hi) = (start as isize - 1, start);
        loop {
            let mut progressed = false;
            if hi < n {
                let gap = self.keys[hi] - p[0];
                if gap * gap < best_d {
                    let d = distance(p, &self.points[self.order[hi]]);
                    if d < best_d { best_d = d; best = self.order[hi]; }
                    hi += 1;
                    progressed = true;
                } else { hi = n; }
            }
            if lo >= 0 {
                let gap = p[0] - self.keys[lo as usize];
                if gap * gap < best_d {
                    let d = distance(p, &self.points[self.order[lo as usize]]);
                    if d < best_d { best_d = d; best = self.order[lo as usize]; }
                    lo -= 1;
                    progressed = true;
                } else { lo = -1; }
            }
            if !progressed { return best; }
        }
    }
}

// ------------------------------------------------------------------- remap

#[derive(Clone, Copy, PartialEq)]
enum Dither { None, Ordered, Diffusion }

fn bayer(size: usize) -> Vec<u32> {
    let mut matrix = vec![0u32];
    let mut n = 1;
    while n < size {
        let mut next = vec![0u32; 4 * n * n];
        for y in 0..n {
            for x in 0..n {
                let v = 4 * matrix[y * n + x];
                next[y * 2 * n + x] = v;
                next[y * 2 * n + x + n] = v + 2;
                next[(y + n) * 2 * n + x] = v + 3;
                next[(y + n) * 2 * n + x + n] = v + 1;
            }
        }
        matrix = next;
        n *= 2;
    }
    matrix
}

/// How to show one color with ordered dithering: `high` covers `share` of
/// the pattern (0–255) and `low` the rest.
#[derive(Clone, Copy, Default)]
struct Mix { low: u8, high: u8, share: u8 }

impl Mix {
    fn solid(index: u8) -> Self { Mix { low: index, high: index, share: 0 } }
}

/// Maps pixels to palette entries. `exact` lists visible entries by packed
/// RGBA, sorted for binary search.
struct Mapper { soft: bool, lut: Lut, exact: Vec<(u32, u8)>, points: Vec<Vec4>, visible: Search, transparent: Option<usize> }

impl Mapper {
    fn new(palette: &[[u8; 4]], soft: bool) -> Self {
        let lut = Lut::new();
        let points: Vec<Vec4> = palette.iter().map(|c| point(&lut, c[0], c[1], c[2], c[3], soft)).collect();
        let cutoff = if soft { 1 } else { 128 };
        let transparent = palette.iter().position(|c| c[3] < cutoff);
        let mask: Vec<bool> = palette.iter().map(|c| c[3] >= cutoff).collect();
        let visible = if mask.iter().any(|&m| m) { Search::new(points.clone(), Some(&mask)) } else { Search::new(points.clone(), None) };
        let mut exact: Vec<(u32, u8)> = palette.iter().enumerate().filter(|(_, c)| c[3] >= cutoff)
            .map(|(i, c)| (u32::from_le_bytes([c[0], c[1], c[2], if soft { c[3] } else { 255 }]), i as u8)).collect();
        exact.sort_unstable();
        exact.dedup_by_key(|entry| entry.0);
        Mapper { soft, lut, exact, points, visible, transparent }
    }

    fn is_clear(&self, a: u8) -> bool { if self.soft { a == 0 } else { a < 128 } }

    fn target(&self, px: &[u8]) -> Vec4 { point(&self.lut, px[0], px[1], px[2], if self.soft { px[3] } else { 255 }, self.soft) }

    #[allow(clippy::too_many_arguments)]
    fn remap(&self, rgba: &[u8], width: usize, height: usize, dither: Dither, pattern: usize, strength: f32, out: &mut [u8]) {
        if self.visible.is_empty() { out.fill(0); return; }
        match dither {
            Dither::Diffusion => self.diffuse(rgba, width, height, strength, out),
            _ => self.direct(rgba, width, height, dither, pattern, strength, out),
        }
    }

    /// No dithering, or ordered dithering. Both depend only on the pixel's
    /// color (ordered adds its position), so work is shared between pixels.
    ///
    /// Without dithering, results are cached by exact color. For ordered
    /// dithering, colors already in the palette stay exact, so flat areas of
    /// pixel art never pick up stray pattern pixels; other colors look up a
    /// mixing recipe in a table quantized to 5 bits per channel.
    #[allow(clippy::too_many_arguments)]
    fn direct(&self, rgba: &[u8], width: usize, height: usize, dither: Dither, pattern: usize, strength: f32, out: &mut [u8]) {
        const CACHE: usize = 1 << 16;
        let ordered = dither == Dither::Ordered;
        let pattern = pattern.clamp(2, 8).next_power_of_two();
        let matrix = bayer(pattern);
        let cells = (pattern * pattern) as u32;
        let mut keys = vec![u64::MAX; CACHE];
        let mut mixes = vec![Mix::default(); CACHE];
        let table_size = if !ordered { 0 } else if self.soft { 1 << 19 } else { 1 << 15 };
        let mut table = vec![Mix::default(); table_size];
        let mut filled = vec![false; table_size];
        for y in 0..height {
            for x in 0..width {
                let at = y * width + x;
                let px = &rgba[at * 4..at * 4 + 4];
                if self.is_clear(px[3]) {
                    out[at] = match self.transparent { Some(t) => t as u8, None => self.visible.nearest(&self.target(px)) as u8 };
                    continue;
                }
                let alpha = if self.soft { px[3] } else { 255 };
                let key = u32::from_le_bytes([px[0], px[1], px[2], alpha]) as u64;
                let slot = (key.wrapping_mul(0x9E37_79B9_7F4A_7C15) >> 48) as usize & (CACHE - 1);
                if keys[slot] != key {
                    keys[slot] = key;
                    mixes[slot] = match (ordered, self.exact(px)) {
                        (true, Some(index)) => Mix::solid(index),
                        (true, None) => {
                            let (r, g, b) = (px[0] >> 3, px[1] >> 3, px[2] >> 3);
                            let cell = if self.soft { ((r as usize) << 14) | ((g as usize) << 9) | ((b as usize) << 4) | (alpha as usize >> 4) } else { ((r as usize) << 10) | ((g as usize) << 5) | b as usize };
                            if !filled[cell] {
                                let center = [(r << 3) | 4, (g << 3) | 4, (b << 3) | 4, if self.soft { (alpha & 0xf0) | 8 } else { 255 }];
                                table[cell] = self.mix(&center, cells, strength);
                                filled[cell] = true;
                            }
                            table[cell]
                        }
                        (false, _) => Mix::solid(self.visible.nearest(&self.target(px)) as u8),
                    };
                }
                let mix = mixes[slot];
                // Show the second color where the threshold falls below its share.
                let threshold = 2 * matrix[(y % pattern) * pattern + x % pattern] + 1;
                out[at] = if ordered && threshold * 255 < 2 * mix.share as u32 * cells { mix.high } else { mix.low };
            }
        }
    }

    /// The palette index holding exactly this color, if any.
    fn exact(&self, px: &[u8]) -> Option<u8> {
        let key = u32::from_le_bytes([px[0], px[1], px[2], if self.soft { px[3] } else { 255 }]);
        self.exact.binary_search_by_key(&key, |entry| entry.0).ok().map(|i| self.exact[i].1)
    }

    /// Picks the two palette colors whose pattern best reproduces the target,
    /// in the spirit of Yliluoma's positional dithering. Only the eight
    /// nearest colors are paired, and each pair pays for the noise it adds
    /// (its variance, share × (1 − share) × distance²), so patterns use close
    /// colors and look like hand-placed pixel-art checkers rather than
    /// confetti. Lower strength snaps near-solid shares to solid.
    fn mix(&self, px: &[u8], levels: u32, strength: f32) -> Mix {
        const NOISE: f32 = 0.15;
        let target = self.target(px);
        let mut near: Vec<(f32, usize)> = self.visible.order.iter().map(|&i| (distance(&target, &self.points[i]), i)).collect();
        let k = near.len().min(8);
        if k < near.len() { near.select_nth_unstable_by(k - 1, |a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal)); }
        near.truncate(k);
        let dead = (1.0 - strength.clamp(0.0, 1.0)) * 0.5;
        let (mut best, mut best_cost) = (Mix::solid(near.iter().min_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal)).map_or(0, |n| n.1) as u8), f32::INFINITY);
        for (i, &(_, a)) in near.iter().enumerate() {
            for &(_, b) in &near[i..] {
                let (pa, pb) = (&self.points[a], &self.points[b]);
                let ab = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2], pb[3] - pa[3]];
                let length = ab.iter().map(|v| v * v).sum::<f32>();
                let mut share = if length > 0.0 { ((target[0] - pa[0]) * ab[0] + (target[1] - pa[1]) * ab[1] + (target[2] - pa[2]) * ab[2] + (target[3] - pa[3]) * ab[3]) / length } else { 0.0 };
                share = share.clamp(0.0, 1.0);
                share = if share <= dead { 0.0 } else if share >= 1.0 - dead { 1.0 } else { (share - dead) / (1.0 - 2.0 * dead) };
                share = (share * levels as f32).round() / levels as f32;
                let mixed = [pa[0] + share * ab[0], pa[1] + share * ab[1], pa[2] + share * ab[2], pa[3] + share * ab[3]];
                let cost = distance(&target, &mixed) + NOISE * share * (1.0 - share) * length;
                if cost < best_cost {
                    best_cost = cost;
                    // Keep the darker color first so neighboring colors share pattern phase.
                    let (low, high, share) = if pa[0] <= pb[0] { (a, b, share) } else { (b, a, 1.0 - share) };
                    best = Mix { low: low as u8, high: high as u8, share: (share * 255.0).round() as u8 };
                }
            }
        }
        best
    }

    /// Serpentine Floyd–Steinberg in Oklab. The wanted color is clamped to the
    /// palette's own range, so colors the palette cannot reach do not pile up
    /// error and smear across the image, while reachable ones keep their
    /// average exactly.
    fn diffuse(&self, rgba: &[u8], width: usize, height: usize, strength: f32, out: &mut [u8]) {
        let (mut low, mut high) = ([f32::INFINITY; 4], [f32::NEG_INFINITY; 4]);
        for &i in &self.visible.order {
            for axis in 0..4 { low[axis] = low[axis].min(self.points[i][axis]); high[axis] = high[axis].max(self.points[i][axis]); }
        }
        let mut current = vec![[0f32; 4]; width + 2];
        let mut next = vec![[0f32; 4]; width + 2];
        for y in 0..height {
            let forward = y % 2 == 0;
            for step in 0..width {
                let x = if forward { step } else { width - 1 - step };
                let at = y * width + x;
                let px = &rgba[at * 4..at * 4 + 4];
                if self.is_clear(px[3]) {
                    out[at] = match self.transparent { Some(t) => t as u8, None => self.visible.nearest(&self.target(px)) as u8 };
                    continue;
                }
                let base = self.target(px);
                let carried = current[x + 1];
                let mut wanted = [0f32; 4];
                for axis in 0..4 { wanted[axis] = (base[axis] + carried[axis]).clamp(low[axis], high[axis]); }
                let pick = self.visible.nearest(&wanted);
                out[at] = pick as u8;
                let chosen = &self.points[pick];
                let mut error = [0f32; 4];
                for axis in 0..4 { error[axis] = (wanted[axis] - chosen[axis]) * strength; }
                let (ahead, behind) = if forward { (x + 2, x) } else { (x, x + 2) };
                for axis in 0..4 {
                    current[ahead][axis] += error[axis] * 7.0 / 16.0;
                    next[behind][axis] += error[axis] * 3.0 / 16.0;
                    next[x + 1][axis] += error[axis] * 5.0 / 16.0;
                    next[ahead][axis] += error[axis] * 1.0 / 16.0;
                }
            }
            std::mem::swap(&mut current, &mut next);
            next.iter_mut().for_each(|e| *e = [0.0; 4]);
        }
    }
}

// ------------------------------------------------------------------ exports

static mut HISTOGRAM: Option<Histogram> = None;

#[allow(static_mut_refs)]
fn histogram() -> Option<&'static mut Histogram> { unsafe { HISTOGRAM.as_mut() } }

#[no_mangle]
pub extern "C" fn abi_version() -> u32 { ABI_VERSION }

/// Reserves `length` bytes and returns their address, or 0 on failure.
#[no_mangle]
pub extern "C" fn pal_alloc(length: usize) -> *mut u8 {
    if length == 0 { return std::ptr::null_mut(); }
    match Layout::from_size_align(length, 8) { Ok(layout) => unsafe { alloc(layout) }, Err(_) => std::ptr::null_mut() }
}

/// # Safety
/// `pointer` must come from `pal_alloc(length)` and not be freed twice.
#[no_mangle]
pub unsafe extern "C" fn pal_free(pointer: *mut u8, length: usize) {
    if pointer.is_null() || length == 0 { return; }
    if let Ok(layout) = Layout::from_size_align(length, 8) { dealloc(pointer, layout); }
}

/// Starts a new shared histogram. `soft` keeps partial transparency.
#[no_mangle]
pub extern "C" fn pal_histogram_begin(soft: u32) {
    unsafe { HISTOGRAM = Some(Histogram::new(soft != 0)); }
}

/// Adds `pixels` RGBA pixels to the current histogram.
///
/// # Safety
/// `rgba` must point to `pixels * 4` readable bytes.
#[no_mangle]
pub unsafe extern "C" fn pal_histogram_add(rgba: *const u8, pixels: usize) -> u32 {
    let Some(histogram) = histogram() else { return 1 };
    if rgba.is_null() { return 2; }
    histogram.add(std::slice::from_raw_parts(rgba, pixels * 4));
    0
}

/// Writes up to 256 RGBA palette entries to `out` and returns how many.
/// `max_colors` counts visible colors; a transparent entry is added first
/// when needed, within the 256-entry PNG limit.
///
/// # Safety
/// `out` must point to 1024 writable bytes.
#[no_mangle]
pub unsafe extern "C" fn pal_histogram_build(max_colors: u32, out: *mut u8) -> u32 {
    let Some(histogram) = histogram() else { return 0 };
    if out.is_null() { return 0; }
    let colors = histogram.build(max_colors as usize);
    let out = std::slice::from_raw_parts_mut(out, 1024);
    for (i, color) in colors.iter().enumerate().take(256) { out[i * 4..i * 4 + 4].copy_from_slice(color); }
    colors.len().min(256) as u32
}

/// Frees the histogram's memory.
#[no_mangle]
pub extern "C" fn pal_histogram_end() {
    unsafe { HISTOGRAM = None; }
}

/// Maps every pixel to a palette index.
/// `dither`: 0 none, 1 ordered, 2 Floyd–Steinberg. `pattern`: 2, 4 or 8.
/// `strength_milli`: 0–1000. Returns 0 on success.
///
/// # Safety
/// `rgba` must hold `width * height * 4` bytes, `palette` `colors * 4`
/// bytes, and `out` `width * height` writable bytes.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn pal_remap(rgba: *const u8, width: u32, height: u32, palette: *const u8, colors: u32, soft: u32, dither: u32, pattern: u32, strength_milli: u32, out: *mut u8) -> u32 {
    if rgba.is_null() || palette.is_null() || out.is_null() { return 1; }
    if colors == 0 || colors > 256 { return 2; }
    let (width, height) = (width as usize, height as usize);
    let pixels = std::slice::from_raw_parts(rgba, width * height * 4);
    let entries: Vec<[u8; 4]> = std::slice::from_raw_parts(palette, colors as usize * 4).chunks_exact(4).map(|c| [c[0], c[1], c[2], c[3]]).collect();
    let out = std::slice::from_raw_parts_mut(out, width * height);
    let dither = match dither { 1 => Dither::Ordered, 2 => Dither::Diffusion, _ => Dither::None };
    Mapper::new(&entries, soft != 0).remap(pixels, width, height, dither, pattern as usize, (strength_milli.min(1000) as f32) / 1000.0, out);
    0
}

// -------------------------------------------------------------------- tests

#[cfg(test)]
mod tests {
    use super::*;

    fn build(images: &[&[u8]], max: usize, soft: bool) -> Vec<[u8; 4]> {
        let mut histogram = Histogram::new(soft);
        for image in images { histogram.add(image); }
        histogram.build(max)
    }

    fn gradient(width: usize) -> Vec<u8> {
        (0..width).flat_map(|x| { let v = (x * 255 / (width - 1)) as u8; [v, (v / 2), 255 - v, 255] }).collect()
    }

    #[test]
    fn oklab_round_trips() {
        let lut = Lut::new();
        for &(r, g, b) in &[(0u8, 0u8, 0u8), (255, 255, 255), (255, 0, 77), (41, 173, 255), (128, 128, 128)] {
            assert_eq!(oklab_to_srgb(lut.oklab(r, g, b)), [r, g, b]);
        }
    }

    #[test]
    fn colors_that_fit_come_back_exactly() {
        let image = [255, 0, 77, 255, 0, 0, 0, 255, 255, 0, 77, 255, 41, 173, 255, 255];
        let palette = build(&[&image], 16, false);
        assert_eq!(palette.len(), 3);
        assert!(palette.contains(&[255, 0, 77, 255]) && palette.contains(&[41, 173, 255, 255]) && palette.contains(&[0, 0, 0, 255]));
    }

    #[test]
    fn transparency_takes_the_first_slot() {
        let image = [0, 0, 0, 0, 10, 20, 30, 255, 200, 100, 0, 20];
        let palette = build(&[&image], 8, false);
        assert_eq!(palette[0], [0, 0, 0, 0]);
        assert_eq!(palette.len(), 2);
    }

    #[test]
    fn reduces_a_gradient_to_the_requested_count() {
        let image = gradient(1024);
        for k in [2usize, 4, 16, 64] {
            let palette = build(&[&image], k, false);
            assert_eq!(palette.len(), k, "k = {k}");
        }
    }

    #[test]
    fn shared_histogram_covers_every_image() {
        let red = [255u8, 0, 0, 255].repeat(50);
        let blue = [0u8, 0, 255, 255].repeat(50);
        let palette = build(&[&red, &blue], 4, false);
        assert!(palette.contains(&[255, 0, 0, 255]) && palette.contains(&[0, 0, 255, 255]));
    }

    #[test]
    fn soft_alpha_keeps_partial_transparency() {
        let image: Vec<u8> = (0..64).flat_map(|i| [200u8, 40, 40, (i * 4) as u8]).collect();
        let palette = build(&[&image], 8, true);
        assert_eq!(palette[0], [0, 0, 0, 0]);
        assert!(palette.iter().any(|c| c[3] > 0 && c[3] < 255), "{palette:?}");
    }

    #[test]
    fn nearest_matches_brute_force() {
        let lut = Lut::new();
        let palette: Vec<[u8; 4]> = (0..40u32).map(|i| { let h = i.wrapping_mul(2_654_435_761); [(h >> 8) as u8, (h >> 16) as u8, (h >> 24) as u8, 255] }).collect();
        let points: Vec<Vec4> = palette.iter().map(|c| point(&lut, c[0], c[1], c[2], 255, false)).collect();
        let search = Search::new(points.clone(), None);
        for i in 0..2000u32 {
            let h = i.wrapping_mul(2_246_822_519);
            let p = point(&lut, h as u8, (h >> 8) as u8, (h >> 16) as u8, 255, false);
            let brute = (0..points.len()).min_by(|&a, &b| distance(&p, &points[a]).partial_cmp(&distance(&p, &points[b])).unwrap()).unwrap();
            assert!((distance(&p, &points[search.nearest(&p)]) - distance(&p, &points[brute])).abs() < 1e-9);
        }
    }

    fn remap(image: &[u8], width: usize, palette: &[[u8; 4]], dither: Dither, pattern: usize) -> Vec<u8> {
        let height = image.len() / 4 / width;
        let mut out = vec![0u8; width * height];
        Mapper::new(palette, false).remap(image, width, height, dither, pattern, 1.0, &mut out);
        out
    }

    #[test]
    fn ordered_dither_mixes_mid_gray_about_half_and_half() {
        let gray = [119u8, 119, 119, 255].repeat(64); // close to 50 % lightness
        let palette = [[0, 0, 0, 255], [255, 255, 255, 255]];
        let out = remap(&gray, 8, &palette, Dither::Ordered, 4);
        let white = out.iter().filter(|&&i| i == 1).count();
        assert!((24..=40).contains(&white), "{white} of 64 white");
        let plain = remap(&gray, 8, &palette, Dither::None, 4);
        assert!(plain.iter().all(|&i| i == plain[0]));
    }

    #[test]
    fn ordered_dither_leaves_palette_colors_untouched() {
        let palette = [[0, 0, 0, 255], [255, 0, 77, 255], [41, 173, 255, 255], [255, 255, 255, 255]];
        let image: Vec<u8> = (0..64).flat_map(|i| palette[i % 4]).collect();
        let out = remap(&image, 8, &palette, Dither::Ordered, 8);
        assert!(out.iter().enumerate().all(|(i, &index)| index as usize == i % 4));
    }

    #[test]
    fn ordered_dither_uses_at_most_two_colors_per_flat_area() {
        let pico: Vec<[u8; 4]> = ["000000", "1d2b53", "7e2553", "008751", "ab5236", "5f574f", "c2c3c7", "fff1e8", "ff004d", "ffa300", "ffec27", "00e436", "29adff", "83769c", "ff77a8", "ffccaa"]
            .iter().map(|h| { let v = u32::from_str_radix(h, 16).unwrap(); [(v >> 16) as u8, (v >> 8) as u8, v as u8, 255] }).collect();
        for color in [[127u8, 143, 176, 255], [255, 216, 120, 255], [90, 60, 110, 255], [200, 120, 90, 255]] {
            let image = color.repeat(64);
            let out = remap(&image, 8, &pico, Dither::Ordered, 4);
            let mut used: Vec<u8> = out.clone();
            used.sort();
            used.dedup();
            assert!(used.len() <= 2, "{color:?} used {used:?}");
        }
    }

    #[test]
    fn diffusion_keeps_the_average_lightness() {
        let lut = Lut::new();
        let gray = [80u8, 80, 80, 255].repeat(32 * 32);
        let palette = [[0, 0, 0, 255], [255, 255, 255, 255]];
        let out = remap(&gray, 32, &palette, Dither::Diffusion, 4);
        let white = out.iter().filter(|&&i| i == 1).count() as f32 / out.len() as f32;
        let target = lut.oklab(80, 80, 80)[0]; // Oklab L of black is 0 and white is 1
        assert!((white - target).abs() < 0.05, "{white} vs {target}");
    }

    #[test]
    fn transparent_pixels_use_the_transparent_entry() {
        let image = [0, 0, 0, 0, 255, 255, 255, 255];
        let out = remap(&image, 2, &[[0, 0, 0, 0], [250, 250, 250, 255]], Dither::Diffusion, 4);
        assert_eq!(out, [0, 1]);
    }

    #[test]
    fn bayer_matrix_is_a_permutation() {
        for size in [2usize, 4, 8] {
            let mut values = bayer(size);
            values.sort();
            assert_eq!(values, (0..(size * size) as u32).collect::<Vec<_>>());
        }
    }
}
