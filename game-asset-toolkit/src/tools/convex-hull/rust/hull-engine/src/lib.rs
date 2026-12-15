//! Convex collision hulls for the Convex Hull Generator.
//!
//! A plain `wasm32-unknown-unknown` library with a C ABI, like the other
//! engines: JavaScript copies a triangle mesh in and gets back one convex
//! hull of it, or an approximate convex decomposition (parry3d's V-HACD),
//! with each hull capped to a number of points and two measures of fit.

use std::cell::RefCell;

use parry3d::math::Vector;
use parry3d::transformation::try_convex_hull;
use parry3d::transformation::vhacd::{VHACDParameters, VHACD};
use parry3d::transformation::voxelization::{FillMode, VoxelSet};

const ABI_VERSION: u32 = 1;
/// Voxels along the longest side when measuring how much hulls overfill the model.
const MEASURE_RESOLUTION: u32 = 64;
/// Surface points sampled when measuring how much of the model the hulls cover.
const FIT_SAMPLES: usize = 20_000;
/// How far outside a hull a surface point may be and still count as covered, as a share of the longest side.
const FIT_TOLERANCE: f32 = 0.01;

thread_local! {
    static OUTPUT: RefCell<Vec<u32>> = const { RefCell::new(Vec::new()) };
}

#[no_mangle]
pub extern "C" fn abi_version() -> u32 { ABI_VERSION }

/// Allocates `words` zeroed 32-bit words for JavaScript to fill.
#[no_mangle]
pub extern "C" fn hull_alloc(words: usize) -> *mut u32 {
    let mut buffer: Vec<u32> = Vec::new();
    if buffer.try_reserve_exact(words.max(1)).is_err() { return std::ptr::null_mut(); }
    buffer.resize(words.max(1), 0);
    Box::into_raw(buffer.into_boxed_slice()) as *mut u32
}

/// # Safety
/// `ptr` and `words` must come from `hull_alloc`.
#[no_mangle]
pub unsafe extern "C" fn hull_free(ptr: *mut u32, words: usize) {
    if !ptr.is_null() { drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, words.max(1)))); }
}

#[no_mangle]
pub extern "C" fn output_ptr() -> *const u32 { OUTPUT.with(|output| output.borrow().as_ptr()) }

#[no_mangle]
pub extern "C" fn output_len() -> usize { OUTPUT.with(|output| output.borrow().len()) }

/// Computes hulls for the mesh and stores them for `output_ptr`. Returns
/// the number of hulls, or -1 when there are no usable triangles and -2
/// when the mesh is flat (a hull needs depth).
///
/// Output, in 32-bit words (f for float bits, u for integers): u hull
/// count, f fit (share of the surface covered), f excess (hull volume
/// outside the model as a share of its volume, NaN when the mesh is not
/// closed), f deepest cut made by the point cap, u parts before merging;
/// then per hull u points, u triangles, f volume, f cut, the points as
/// x, y, z floats and the triangles as index triples, wound outward.
///
/// # Safety
/// `positions` must hold `vertex_count` * 3 floats and `indices`
/// `triangle_count` * 3 indices.
#[no_mangle]
pub unsafe extern "C" fn hulls_compute(
    positions: *const f32, vertex_count: u32, indices: *const u32, triangle_count: u32,
    decompose: u32, resolution: u32, max_hulls: u32, concavity: f32, max_points: u32,
) -> i32 {
    let positions = std::slice::from_raw_parts(positions, vertex_count as usize * 3);
    let indices = std::slice::from_raw_parts(indices, triangle_count as usize * 3);
    let settings = Settings { decompose: decompose != 0, resolution, max_hulls, concavity, max_points };
    match compute(positions, indices, &settings) {
        Ok(result) => {
            let count = result.hulls.len() as i32;
            OUTPUT.with(|output| *output.borrow_mut() = encode(&result));
            count
        }
        Err(code) => code,
    }
}

pub struct Settings {
    pub decompose: bool,
    /// Voxels along the longest side for V-HACD.
    pub resolution: u32,
    pub max_hulls: u32,
    /// The concavity V-HACD stops splitting at, as a share of the longest side.
    pub concavity: f32,
    pub max_points: u32,
}

pub struct Hull {
    pub points: Vec<Vector>,
    pub triangles: Vec<[u32; 3]>,
    pub volume: f32,
    /// How far the point cap moved this hull's surface inward.
    pub cut: f32,
}

pub struct Hulls {
    pub hulls: Vec<Hull>,
    pub fit: f32,
    pub excess: f32,
    pub parts: u32,
}

fn encode(result: &Hulls) -> Vec<u32> {
    let mut out = vec![
        result.hulls.len() as u32, result.fit.to_bits(), result.excess.to_bits(),
        result.hulls.iter().fold(0f32, |worst, hull| worst.max(hull.cut)).to_bits(), result.parts,
    ];
    for hull in &result.hulls {
        out.extend([hull.points.len() as u32, hull.triangles.len() as u32, hull.volume.to_bits(), hull.cut.to_bits()]);
        for point in &hull.points { out.extend([point.x.to_bits(), point.y.to_bits(), point.z.to_bits()]); }
        for triangle in &hull.triangles { out.extend(triangle); }
    }
    out
}

/// A hull in the normalized space the work happens in.
struct Part { points: Vec<Vector>, triangles: Vec<[u32; 3]>, volume: f32, cut: f32 }

pub fn compute(positions: &[f32], indices: &[u32], settings: &Settings) -> Result<Hulls, i32> {
    let points: Vec<Vector> = positions.chunks_exact(3).map(|p| Vector::new(p[0], p[1], p[2])).collect();
    let finite = |i: u32| points.get(i as usize).is_some_and(|p| p.is_finite());
    let triangles: Vec<[u32; 3]> = indices.chunks_exact(3)
        .map(|t| [t[0], t[1], t[2]])
        .filter(|t| t[0] != t[1] && t[1] != t[2] && t[0] != t[2] && t.iter().all(|&i| finite(i)))
        .collect();
    if triangles.is_empty() { return Err(-1); }

    // Work at a longest side of 1 around the origin, so settings mean the same at any scale.
    let (mut min, mut max) = (Vector::splat(f32::INFINITY), Vector::splat(f32::NEG_INFINITY));
    for triangle in &triangles { for &i in triangle { min = min.min(points[i as usize]); max = max.max(points[i as usize]); } }
    let size = (max - min).max_element();
    if !(size > 0.0) { return Err(-2); }
    let center = (min + max) * 0.5;
    let unit: Vec<Vector> = points.iter().map(|&p| if p.is_finite() { (p - center) / size } else { Vector::ZERO }).collect();

    let max_points = settings.max_points.clamp(4, 255) as usize;
    let mut parts = Vec::new();
    let mut raw = 1;
    if settings.decompose {
        let params = VHACDParameters {
            resolution: settings.resolution.clamp(16, 256),
            concavity: settings.concavity.clamp(0.0005, 1.0),
            max_convex_hulls: settings.max_hulls.clamp(1, 256),
            ..Default::default()
        };
        let decomposition = VHACD::decompose(&params, &unit, &triangles, true);
        parts = decomposition.compute_exact_convex_hulls(&unit, &triangles).into_iter().filter_map(|(points, _)| part_of(&points)).collect();
        raw = parts.len() as u32;
        parts = merge_down(parts, settings.max_hulls.max(1) as usize);
    }
    if parts.is_empty() {
        // One hull of every point the triangles use (also the fallback when V-HACD finds no parts).
        let mut used = vec![false; unit.len()];
        for triangle in &triangles { for &i in triangle { used[i as usize] = true; } }
        let cloud: Vec<Vector> = unit.iter().zip(&used).filter(|(_, &u)| u).map(|(&p, _)| p).collect();
        parts.push(part_of(&cloud).ok_or(-2)?);
    }
    let parts: Vec<Part> = parts.into_iter().map(|part| capped(part, max_points)).collect();
    let (fit, excess) = measure(&unit, &triangles, &parts);

    let hulls = parts.into_iter().map(|part| Hull {
        points: part.points.iter().map(|&p| p * size + center).collect(),
        triangles: part.triangles,
        volume: part.volume * size * size * size,
        cut: part.cut * size,
    }).collect();
    Ok(Hulls { hulls, fit, excess, parts: raw })
}

fn volume(points: &[Vector], triangles: &[[u32; 3]]) -> f32 {
    let sum: f64 = triangles.iter().map(|t| {
        let (a, b, c) = (points[t[0] as usize], points[t[1] as usize], points[t[2] as usize]);
        a.dot(b.cross(c)) as f64
    }).sum();
    (sum / 6.0).abs() as f32
}

/// The convex hull of `points`, wound outward, or None when they span no volume.
fn part_of(points: &[Vector]) -> Option<Part> {
    if points.len() < 4 { return None; }
    let (points, mut triangles) = try_convex_hull(points).ok()?;
    if points.len() < 4 || triangles.len() < 4 { return None; }
    let center = points.iter().fold(Vector::ZERO, |sum, &p| sum + p) / points.len() as f32;
    for t in &mut triangles {
        let (a, b, c) = (points[t[0] as usize], points[t[1] as usize], points[t[2] as usize]);
        if (b - a).cross(c - a).dot(a - center) < 0.0 { t.swap(1, 2); }
    }
    let volume = volume(&points, &triangles);
    (volume > 1e-12).then_some(Part { points, triangles, volume, cut: 0.0 })
}

struct Planes { normals: Vec<Vector>, offsets: Vec<f32>, min: Vector, max: Vector }

fn planes(part: &Part) -> Planes {
    let mut normals = Vec::with_capacity(part.triangles.len());
    let mut offsets = Vec::with_capacity(part.triangles.len());
    for t in &part.triangles {
        let (a, b, c) = (part.points[t[0] as usize], part.points[t[1] as usize], part.points[t[2] as usize]);
        let normal = (b - a).cross(c - a);
        let length = normal.length();
        if length > 1e-12 { normals.push(normal / length); offsets.push(normal.dot(a) / length); }
    }
    let min = part.points.iter().fold(Vector::splat(f32::INFINITY), |m, &p| m.min(p));
    let max = part.points.iter().fold(Vector::splat(f32::NEG_INFINITY), |m, &p| m.max(p));
    Planes { normals, offsets, min, max }
}

/// How far `point` is outside the hull along its farthest face plane (negative inside).
fn outside(planes: &Planes, point: Vector) -> f32 {
    planes.normals.iter().zip(&planes.offsets).fold(f32::NEG_INFINITY, |worst, (n, d)| worst.max(n.dot(point) - d))
}

/// Whether `point` is inside the hull or within `tolerance` of it, stopping at the first face it is outside.
fn inside(planes: &Planes, point: Vector, tolerance: f32) -> bool {
    if (point - planes.min).min_element() < -tolerance || (planes.max - point).min_element() < -tolerance { return false; }
    planes.normals.iter().zip(&planes.offsets).all(|(n, d)| n.dot(point) - d <= tolerance)
}

fn merged(a: &Part, b: &Part) -> Option<Part> {
    let points: Vec<Vector> = a.points.iter().chain(&b.points).copied().collect();
    part_of(&points)
}

/// Merges the pair of hulls that adds the least volume, until at most `max`
/// remain. V-HACD splits to a depth that can give up to four times the
/// hulls asked for, and its merge step is not part of parry.
fn merge_down(parts: Vec<Part>, max: usize) -> Vec<Part> {
    if parts.len() <= max { return parts; }
    let mut parts: Vec<Option<Part>> = parts.into_iter().map(Some).collect();
    let n = parts.len();
    let bounds: Vec<(Vector, Vector)> = parts.iter().map(|p| { let p = planes(p.as_ref().unwrap()); (p.min, p.max) }).collect();
    let near = |i: usize, j: usize, bounds: &[(Vector, Vector)]| {
        let gap = (bounds[i].0 - bounds[j].1).max(bounds[j].0 - bounds[i].1).max_element();
        gap <= 0.02
    };
    let cost_of = |a: &Part, b: &Part| merged(a, b).map_or(f32::INFINITY, |m| m.volume - a.volume - b.volume);
    let mut bounds = bounds;
    let mut cost = vec![f32::INFINITY; n * n];
    let mut known = vec![false; n * n];
    for i in 0..n {
        for j in i + 1..n {
            if near(i, j, &bounds) { cost[i * n + j] = cost_of(parts[i].as_ref().unwrap(), parts[j].as_ref().unwrap()); known[i * n + j] = true; }
        }
    }
    let mut alive = n;
    while alive > max {
        let mut best = (f32::INFINITY, 0, 0);
        for i in 0..n {
            if parts[i].is_none() { continue; }
            for j in i + 1..n {
                if parts[j].is_some() && cost[i * n + j] < best.0 { best = (cost[i * n + j], i, j); }
            }
        }
        if !best.0.is_finite() {
            // No touching pair is left: price every remaining pair once.
            let mut priced = false;
            for i in 0..n {
                if parts[i].is_none() { continue; }
                for j in i + 1..n {
                    if parts[j].is_some() && !known[i * n + j] {
                        cost[i * n + j] = cost_of(parts[i].as_ref().unwrap(), parts[j].as_ref().unwrap());
                        known[i * n + j] = true;
                        priced = true;
                    }
                }
            }
            if priced { continue; }
            break;
        }
        let (_, i, j) = best;
        let Some(next) = merged(parts[i].as_ref().unwrap(), parts[j].as_ref().unwrap()) else { cost[i * n + j] = f32::INFINITY; continue; };
        let next_planes = planes(&next);
        bounds[i] = (next_planes.min, next_planes.max);
        parts[i] = Some(next);
        parts[j] = None;
        alive -= 1;
        for k in 0..n {
            if k == i || parts[k].is_none() { continue; }
            let (a, b) = (i.min(k), i.max(k));
            let close = near(a, b, &bounds);
            cost[a * n + b] = if close { cost_of(parts[a].as_ref().unwrap(), parts[b].as_ref().unwrap()) } else { f32::INFINITY };
            known[a * n + b] = close;
        }
    }
    parts.into_iter().flatten().collect()
}

/// Keeps at most `max` of the hull's points: starting from four extreme
/// points, it adds whichever point lies farthest outside the hull so far.
/// The result sits inside the full hull; `cut` is how far inside.
fn capped(part: Part, max: usize) -> Part {
    if part.points.len() <= max { return part; }
    let points = &part.points;
    let n = points.len();
    let farthest = |score: &dyn Fn(Vector) -> f32| (0..n).max_by(|&a, &b| score(points[a]).total_cmp(&score(points[b]))).unwrap();
    let i0 = (0..n).min_by(|&a, &b| points[a].x.total_cmp(&points[b].x)).unwrap();
    let i1 = farthest(&|p| (p - points[i0]).length_squared());
    let axis = (points[i1] - points[i0]).normalize_or_zero();
    let i2 = farthest(&|p| { let d = p - points[i0]; (d - axis * d.dot(axis)).length_squared() });
    let normal = (points[i1] - points[i0]).cross(points[i2] - points[i0]).normalize_or_zero();
    let i3 = farthest(&|p| (p - points[i0]).dot(normal).abs());
    let mut chosen = vec![false; n];
    let mut picked: Vec<Vector> = Vec::new();
    for i in [i0, i1, i2, i3] { if !chosen[i] { chosen[i] = true; picked.push(points[i]); } }
    let Some(mut best) = part_of(&picked) else { return part; };
    loop {
        let bounds = planes(&best);
        let (index, distance) = (0..n).filter(|&i| !chosen[i]).map(|i| (i, outside(&bounds, points[i])))
            .fold((usize::MAX, 0f32), |top, next| if next.1 > top.1 { next } else { top });
        if index == usize::MAX || distance <= 1e-6 { best.cut = 0.0; return best; }
        if best.points.len() >= max { best.cut = distance; return best; }
        chosen[index] = true;
        picked.push(points[index]);
        match part_of(&picked) {
            Some(next) if next.points.len() <= max => best = next,
            _ => { best.cut = distance; return best; }
        }
    }
}

/// A small fixed-seed generator, so the same model always measures the same.
struct Random(u64);
impl Random {
    fn next(&mut self) -> f32 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 >> 40) as f32 / (1u64 << 24) as f32
    }
}

/// Fit: the share of the surface (area-weighted samples) inside a hull or
/// within 1 % of the size of one. Excess: hull volume outside the voxelized
/// model as a share of the model's volume, or NaN when the mesh does not
/// enclose any voxels (it is open, or thinner than a voxel everywhere).
fn measure(points: &[Vector], triangles: &[[u32; 3]], parts: &[Part]) -> (f32, f32) {
    let bounds: Vec<Planes> = parts.iter().map(planes).collect();
    let corners = |t: &[u32; 3]| (points[t[0] as usize], points[t[1] as usize], points[t[2] as usize]);
    let areas: Vec<f32> = triangles.iter().map(|t| { let (a, b, c) = corners(t); (b - a).cross(c - a).length() * 0.5 }).collect();
    let total: f32 = areas.iter().sum();
    let mut random = Random(0x9E37_79B9_7F4A_7C15);
    let (mut samples, mut covered) = (0usize, 0usize);
    if total > 0.0 {
        for (t, &area) in triangles.iter().zip(&areas) {
            let expected = area / total * FIT_SAMPLES as f32;
            let count = expected.floor() as usize + usize::from(random.next() < expected.fract());
            let (a, b, c) = corners(t);
            for _ in 0..count {
                let (mut u, mut v) = (random.next(), random.next());
                if u + v > 1.0 { u = 1.0 - u; v = 1.0 - v; }
                let point = a + (b - a) * u + (c - a) * v;
                samples += 1;
                if bounds.iter().any(|hull| inside(hull, point, FIT_TOLERANCE)) { covered += 1; }
            }
        }
    }
    let fit = if samples > 0 { covered as f32 / samples as f32 } else { 1.0 };

    let set = VoxelSet::voxelize(points, triangles, MEASURE_RESOLUTION, FillMode::FloodFill { detect_cavities: false }, false);
    if !set.voxels().iter().any(|voxel| !voxel.is_on_surface) { return (fit, f32::NAN); }
    let (origin, scale) = (set.origin, set.scale);
    // A grid one voxel wider than the model on every side, since hulls can poke out of its box.
    let low = set.voxels().iter().fold(set.voxels()[0].coords, |m, v| m.min(v.coords)) - 1;
    let high = set.voxels().iter().fold(set.voxels()[0].coords, |m, v| m.max(v.coords)) + 2;
    let dims = high - low;
    let (nx, ny, nz) = (dims.x as usize, dims.y as usize, dims.z as usize);
    let cell = |x: i32, y: i32, z: i32| ((x - low.x) as usize) + nx * (((y - low.y) as usize) + ny * ((z - low.z) as usize));
    let mut solid = vec![false; nx * ny * nz];
    for voxel in set.voxels() { solid[cell(voxel.coords.x, voxel.coords.y, voxel.coords.z)] = true; }
    let mut union = vec![false; nx * ny * nz];
    for hull in &bounds {
        let from = ((hull.min - origin) / scale).floor().as_ivec3().max(low);
        let to = ((hull.max - origin) / scale).ceil().as_ivec3().min(high - 1);
        for z in from.z..=to.z {
            for y in from.y..=to.y {
                for x in from.x..=to.x {
                    let index = cell(x, y, z);
                    if union[index] { continue; }
                    let center = origin + Vector::new(x as f32, y as f32, z as f32) * scale;
                    if inside(hull, center, 0.0) { union[index] = true; }
                }
            }
        }
    }
    let filled = solid.iter().filter(|&&s| s).count();
    let extra = union.iter().zip(&solid).filter(|(&u, &s)| u && !s).count();
    (fit, extra as f32 / filled.max(1) as f32)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// An axis-aligned box as a closed mesh (8 points, 12 triangles, wound outward).
    fn cuboid(min: [f32; 3], max: [f32; 3], positions: &mut Vec<f32>, indices: &mut Vec<u32>) {
        let base = (positions.len() / 3) as u32;
        for i in 0..8 {
            positions.extend([if i & 1 == 0 { min[0] } else { max[0] }, if i & 2 == 0 { min[1] } else { max[1] }, if i & 4 == 0 { min[2] } else { max[2] }]);
        }
        for face in [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]] {
            indices.extend([face[0], face[1], face[2], face[0], face[2], face[3]].map(|i| base + i));
        }
    }

    fn sphere(rings: usize, segments: usize) -> (Vec<f32>, Vec<u32>) {
        let mut positions = vec![0.0, 1.0, 0.0];
        for r in 1..rings {
            let theta = std::f32::consts::PI * r as f32 / rings as f32;
            for s in 0..segments {
                let phi = std::f32::consts::TAU * s as f32 / segments as f32;
                positions.extend([theta.sin() * phi.cos(), theta.cos(), theta.sin() * phi.sin()]);
            }
        }
        positions.extend([0.0, -1.0, 0.0]);
        let ring = |r: usize, s: usize| (1 + (r - 1) * segments + s % segments) as u32;
        let bottom = (positions.len() / 3 - 1) as u32;
        let mut indices = Vec::new();
        for s in 0..segments {
            indices.extend([0, ring(1, s + 1), ring(1, s)]);
            indices.extend([bottom, ring(rings - 1, s), ring(rings - 1, s + 1)]);
            for r in 1..rings - 1 {
                indices.extend([ring(r, s), ring(r, s + 1), ring(r + 1, s + 1), ring(r, s), ring(r + 1, s + 1), ring(r + 1, s)]);
            }
        }
        (positions, indices)
    }

    fn settings(decompose: bool, max_hulls: u32, max_points: u32) -> Settings {
        Settings { decompose, resolution: 64, max_hulls, concavity: 0.01, max_points }
    }

    fn outward(hull: &Hull) -> bool {
        let center = hull.points.iter().fold(Vector::ZERO, |s, &p| s + p) / hull.points.len() as f32;
        hull.triangles.iter().all(|t| {
            let (a, b, c) = (hull.points[t[0] as usize], hull.points[t[1] as usize], hull.points[t[2] as usize]);
            (b - a).cross(c - a).dot(a - center) > 0.0
        })
    }

    #[test]
    fn one_hull_of_a_box_is_the_box() {
        let (mut positions, mut indices) = (Vec::new(), Vec::new());
        cuboid([1000.0, 0.0, -50.0], [1100.0, 200.0, 50.0], &mut positions, &mut indices);
        let result = compute(&positions, &indices, &settings(false, 1, 32)).unwrap();
        assert_eq!(result.hulls.len(), 1);
        let hull = &result.hulls[0];
        assert_eq!(hull.points.len(), 8);
        assert!((hull.volume - 100.0 * 200.0 * 100.0).abs() < 2_000.0, "volume {}", hull.volume);
        assert!(outward(hull));
        assert!(result.fit > 0.999, "fit {}", result.fit);
        assert!(result.excess < 0.01, "excess {}", result.excess);
    }

    #[test]
    fn an_l_shape_splits_into_tight_parts() {
        let (mut positions, mut indices) = (Vec::new(), Vec::new());
        cuboid([0.0, 0.0, 0.0], [3.0, 1.0, 1.0], &mut positions, &mut indices);
        cuboid([0.0, 1.0, 0.0], [1.0, 3.0, 1.0], &mut positions, &mut indices);
        let single = compute(&positions, &indices, &settings(false, 1, 64)).unwrap();
        assert!(single.excess > 0.3, "one hull of an L should overfill, got {}", single.excess);
        let split = compute(&positions, &indices, &settings(true, 4, 32)).unwrap();
        assert!((2..=4).contains(&split.hulls.len()), "{} hulls", split.hulls.len());
        assert!(split.fit > 0.99, "fit {}", split.fit);
        assert!(split.excess < 0.1, "excess {}", split.excess);
        assert!(split.hulls.iter().all(outward));
    }

    #[test]
    fn the_point_cap_keeps_the_shape() {
        let (positions, indices) = sphere(24, 48);
        let result = compute(&positions, &indices, &settings(false, 1, 32)).unwrap();
        let hull = &result.hulls[0];
        assert!(hull.points.len() <= 32 && hull.points.len() >= 24, "{} points", hull.points.len());
        assert!(hull.triangles.len() <= 2 * 32 - 4);
        assert!(hull.cut > 0.0 && hull.cut < 0.15, "cut {}", hull.cut);
        // A 32-point sphere hull keeps most of the volume (4.19 for the unit sphere).
        assert!(hull.volume > 3.3, "volume {}", hull.volume);
        assert!(outward(hull));
    }

    #[test]
    fn decomposition_honors_the_hull_limit() {
        // A ring of boxes, concave in the middle, which V-HACD splits finely.
        let (mut positions, mut indices) = (Vec::new(), Vec::new());
        for i in 0..12 {
            let a = std::f32::consts::TAU * i as f32 / 12.0;
            let (x, z) = (a.cos() * 4.0, a.sin() * 4.0);
            cuboid([x - 1.2, 0.0, z - 1.2], [x + 1.2, 1.0, z + 1.2], &mut positions, &mut indices);
        }
        for limit in [3, 6] {
            let result = compute(&positions, &indices, &settings(true, limit, 32)).unwrap();
            assert!(result.hulls.len() <= limit as usize, "{} hulls for a limit of {limit}", result.hulls.len());
            assert!(result.fit > 0.98, "fit {}", result.fit);
        }
    }

    #[test]
    fn bad_input_is_reported() {
        assert_eq!(compute(&[], &[], &settings(false, 1, 32)).err(), Some(-1));
        // Out-of-range and repeated indices are dropped.
        assert_eq!(compute(&[0.0; 9], &[0, 1, 7, 2, 2, 1], &settings(false, 1, 32)).err(), Some(-1));
        // A flat square has no volume.
        let flat = [0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 1.0, 0.0, 1.0, 0.0, 0.0, 1.0];
        assert_eq!(compute(&flat, &[0, 1, 2, 0, 2, 3], &settings(false, 1, 32)).err(), Some(-2));
        assert_eq!(compute(&flat, &[0, 1, 2, 0, 2, 3], &settings(true, 4, 32)).err(), Some(-2));
    }

    #[test]
    fn an_open_mesh_has_no_excess_figure() {
        let (mut positions, mut indices) = (Vec::new(), Vec::new());
        cuboid([0.0, 0.0, 0.0], [1.0, 1.0, 1.0], &mut positions, &mut indices);
        indices.truncate(indices.len() - 6); // drop one side
        let result = compute(&positions, &indices, &settings(false, 1, 32)).unwrap();
        assert!(result.excess.is_nan());
        assert!(result.fit > 0.999);
    }

    #[test]
    fn output_layout() {
        let (mut positions, mut indices) = (Vec::new(), Vec::new());
        cuboid([0.0, 0.0, 0.0], [1.0, 1.0, 1.0], &mut positions, &mut indices);
        let result = compute(&positions, &indices, &settings(false, 1, 32)).unwrap();
        let out = encode(&result);
        assert_eq!(out[0], 1);
        assert_eq!(out[5], 8);
        let triangles = out[6] as usize;
        assert_eq!(out.len(), 5 + 4 + 8 * 3 + triangles * 3);
    }
}
