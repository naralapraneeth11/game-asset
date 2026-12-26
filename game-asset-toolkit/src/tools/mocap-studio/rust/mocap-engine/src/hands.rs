//! Finger rotations from the 21-point hand model, measured inside the palm's own frame.
use crate::filter::OneEuro;
use crate::math::*;
use crate::skeleton::*;

/// (along the hand, pinky side -> index side) in camera axes.
pub fn palm_axes(h: &[V3; 21]) -> (V3, V3) { (((h[5] + h[9] + h[13] + h[17]) * 0.25 - h[0]).norm(), (h[5] - h[17]).norm()) }

/// 15 rotation vectors (thumb..pinky x 3).
pub fn fingers(h: &[V3; 21], s: usize) -> [V3; 15] {
    let x = if s == 0 { 1. } else { -1. };
    // palm frame: rest has fingers along +-X, index side towards +Z, palm facing down
    let side = (h[5] - h[17]).norm();
    let along = ((h[9] - h[0]).norm() - side * (h[9] - h[0]).norm().dot(side)).norm() * x;
    let up = side.cross(along);
    let inv = Quat::from_axes(along, up, side).inv();
    let d = |a: usize, b: usize| inv.rot(h[b] - h[a]).norm();
    let mut o = [V3::ZERO; 15];
    for f in 0..5 {
        let k = 1 + f * 4;
        let seg = [d(k, k + 1), d(k + 1, k + 2), d(k + 2, k + 3)];
        if f == 0 {
            let q1 = Quat::between(finger_dir(s, 0), seg[0]);
            o[0] = q1.log().clamp_len(0.65);
            let mut g = Quat::exp(o[0]);
            for i in 1..3 {
                let r = Quat::between(finger_dir(s, 0), g.inv().rot(seg[i])).log().clamp_len(0.9);
                o[i] = r; g = g * Quat::exp(r);
            }
        } else {
            let flex = |v: V3| (-v.y).atan2(v.x * x);
            let a1 = flex(seg[0]).clamp(-0.35, 1.7);
            let spread = (seg[0].z).clamp(-0.4, 0.4).asin() * (1. - (a1 / 1.2).clamp(0., 1.));
            o[f * 3] = (Quat::axis(V3::Z, -x * a1) * Quat::axis(V3::Y, -x * spread)).log();
            let bend = |a: V3, b: V3| { let v = flex(b) - flex(a); let v = if v < -1.6 { v + std::f64::consts::TAU } else { v }; v };
            o[f * 3 + 1] = v3(0., 0., -x * bend(seg[0], seg[1]).clamp(0., 1.95));
            o[f * 3 + 2] = v3(0., 0., -x * bend(seg[1], seg[2]).clamp(0., 1.4));
        }
    }
    o
}

/// Relaxed curl used when a hand can't be seen.
pub fn relaxed(s: usize) -> [V3; 15] {
    let x = if s == 0 { 1. } else { -1. };
    let mut o = [V3::ZERO; 15];
    for f in 1..5 { for k in 0..3 { o[f * 3 + k] = v3(0., 0., -x * [0.25, 0.4, 0.2][k] * (0.8 + 0.12 * f as f64)); } }
    o
}

#[derive(Clone, Copy)]
pub struct HandFilter { f: [[OneEuro; 3]; 15], cur: [V3; 15], seen: bool }
impl HandFilter {
    pub fn new(s: usize) -> Self { HandFilter { f: [[OneEuro::default(); 3]; 15], cur: relaxed(s), seen: false } }
    pub fn step(&mut self, m: Option<[V3; 15]>, s: usize, dt: f64) -> [V3; 15] {
        match m {
            Some(m) => {
                if !self.seen { self.f = [[OneEuro::default(); 3]; 15]; for i in 0..15 { let c = self.cur[i]; for (a, v) in [c.x, c.y, c.z].into_iter().enumerate() { self.f[i][a].step(v, dt, 2., 0.6); } } }
                self.seen = true;
                for i in 0..15 { let f = &mut self.f[i]; self.cur[i] = v3(f[0].step(m[i].x, dt, 2., 0.6), f[1].step(m[i].y, dt, 2., 0.6), f[2].step(m[i].z, dt, 2., 0.6)); }
            }
            None => { self.seen = false; let r = relaxed(s); let k = 1. - (-dt / 0.6).exp(); for i in 0..15 { self.cur[i] = self.cur[i].lerp(r[i], k); } }
        }
        self.cur
    }
}
