//! Small f64 vector / quaternion maths. Right-handed, +Y up.
use std::ops::{Add, AddAssign, Mul, Neg, Sub};

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct V3 { pub x: f64, pub y: f64, pub z: f64 }
pub const fn v3(x: f64, y: f64, z: f64) -> V3 { V3 { x, y, z } }
impl Add for V3 { type Output = V3; fn add(self, o: V3) -> V3 { v3(self.x + o.x, self.y + o.y, self.z + o.z) } }
impl AddAssign for V3 { fn add_assign(&mut self, o: V3) { *self = *self + o } }
impl Sub for V3 { type Output = V3; fn sub(self, o: V3) -> V3 { v3(self.x - o.x, self.y - o.y, self.z - o.z) } }
impl Mul<f64> for V3 { type Output = V3; fn mul(self, s: f64) -> V3 { v3(self.x * s, self.y * s, self.z * s) } }
impl Neg for V3 { type Output = V3; fn neg(self) -> V3 { v3(-self.x, -self.y, -self.z) } }
impl V3 {
    pub const ZERO: V3 = v3(0., 0., 0.);
    pub const X: V3 = v3(1., 0., 0.);
    pub const Y: V3 = v3(0., 1., 0.);
    pub const Z: V3 = v3(0., 0., 1.);
    pub fn dot(self, o: V3) -> f64 { self.x * o.x + self.y * o.y + self.z * o.z }
    pub fn cross(self, o: V3) -> V3 { v3(self.y * o.z - self.z * o.y, self.z * o.x - self.x * o.z, self.x * o.y - self.y * o.x) }
    pub fn len(self) -> f64 { self.dot(self).sqrt() }
    pub fn norm(self) -> V3 { let l = self.len(); if l > 1e-9 { self * (1. / l) } else { V3::ZERO } }
    pub fn lerp(self, o: V3, t: f64) -> V3 { self + (o - self) * t }
    pub fn clamp_len(self, m: f64) -> V3 { let l = self.len(); if l > m { self * (m / l) } else { self } }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Quat { pub x: f64, pub y: f64, pub z: f64, pub w: f64 }
impl Default for Quat { fn default() -> Self { Quat::ID } }
impl Mul for Quat {
    type Output = Quat;
    fn mul(self, b: Quat) -> Quat {
        let a = self;
        Quat {
            w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
            x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
            y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
            z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
        }
    }
}
impl Quat {
    pub const ID: Quat = Quat { x: 0., y: 0., z: 0., w: 1. };
    pub fn axis(a: V3, ang: f64) -> Quat { let (s, c) = (ang * 0.5).sin_cos(); Quat { x: a.x * s, y: a.y * s, z: a.z * s, w: c } }
    /// Exponential map (rotation vector -> quaternion).
    pub fn exp(v: V3) -> Quat { let l = v.len(); if l < 1e-9 { Quat { x: v.x * 0.5, y: v.y * 0.5, z: v.z * 0.5, w: 1. }.norm() } else { Quat::axis(v * (1. / l), l) } }
    /// Log map, always the short way round.
    pub fn log(self) -> V3 {
        let q = if self.w < 0. { self.neg() } else { self };
        let v = v3(q.x, q.y, q.z);
        let s = v.len();
        if s < 1e-9 { v * 2. } else { v * (2. * s.atan2(q.w) / s) }
    }
    pub fn neg(self) -> Quat { Quat { x: -self.x, y: -self.y, z: -self.z, w: -self.w } }
    pub fn inv(self) -> Quat { Quat { x: -self.x, y: -self.y, z: -self.z, w: self.w } }
    pub fn dot(self, o: Quat) -> f64 { self.x * o.x + self.y * o.y + self.z * o.z + self.w * o.w }
    pub fn norm(self) -> Quat { let l = self.dot(self).sqrt(); if l < 1e-12 { Quat::ID } else { let s = 1. / l; Quat { x: self.x * s, y: self.y * s, z: self.z * s, w: self.w * s } } }
    pub fn rot(self, v: V3) -> V3 { let u = v3(self.x, self.y, self.z); let t = u.cross(v) * 2.; v + t * self.w + u.cross(t) }
    pub fn slerp(self, o: Quat, t: f64) -> Quat { self * Quat::exp((self.inv() * o).log() * t) }
    pub fn between(a: V3, b: V3) -> Quat {
        let (a, b) = (a.norm(), b.norm());
        let d = a.dot(b);
        if d < -0.99999 { let p = if a.x.abs() < 0.9 { V3::X } else { V3::Y }; return Quat::axis(a.cross(p).norm(), std::f64::consts::PI); }
        let c = a.cross(b);
        Quat { x: c.x, y: c.y, z: c.z, w: 1. + d }.norm()
    }
    /// Rotation whose columns are the given orthonormal axes.
    pub fn from_axes(x: V3, y: V3, z: V3) -> Quat {
        let (m00, m11, m22) = (x.x, y.y, z.z);
        let t = m00 + m11 + m22;
        let q = if t > 0. { let s = (t + 1.).sqrt() * 2.; Quat { w: 0.25 * s, x: (y.z - z.y) / s, y: (z.x - x.z) / s, z: (x.y - y.x) / s } }
        else if m00 > m11 && m00 > m22 { let s = (1. + m00 - m11 - m22).sqrt() * 2.; Quat { w: (y.z - z.y) / s, x: 0.25 * s, y: (y.x + x.y) / s, z: (z.x + x.z) / s } }
        else if m11 > m22 { let s = (1. + m11 - m00 - m22).sqrt() * 2.; Quat { w: (z.x - x.z) / s, x: (y.x + x.y) / s, y: 0.25 * s, z: (z.y + y.z) / s } }
        else { let s = (1. + m22 - m00 - m11).sqrt() * 2.; Quat { w: (x.y - y.x) / s, x: (z.x + x.z) / s, y: (z.y + y.z) / s, z: 0.25 * s } };
        q.norm()
    }
    /// Euler angles in radians for R = Rz * Ry * Rx (FBX "XYZ" order).
    pub fn euler_xyz(self) -> V3 {
        let q = self;
        let r20 = 2. * (q.x * q.z - q.w * q.y);
        let y = (-r20).clamp(-1., 1.).asin();
        if r20.abs() > 0.999999 {
            // gimbal: put everything in X
            let r01 = 2. * (q.x * q.y - q.w * q.z);
            let r11 = 1. - 2. * (q.x * q.x + q.z * q.z);
            let s = if y > 0. { 1. } else { -1. };
            return v3((s * r01).atan2(r11), y, 0.);
        }
        let r21 = 2. * (q.y * q.z + q.w * q.x);
        let r22 = 1. - 2. * (q.x * q.x + q.y * q.y);
        let r10 = 2. * (q.x * q.y + q.w * q.z);
        let r00 = 1. - 2. * (q.y * q.y + q.z * q.z);
        v3(r21.atan2(r22), y, r10.atan2(r00))
    }
}

pub fn median(v: &mut Vec<f64>) -> f64 {
    if v.is_empty() { return f64::NAN; }
    v.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let n = v.len();
    if n % 2 == 1 { v[n / 2] } else { 0.5 * (v[n / 2 - 1] + v[n / 2]) }
}

#[cfg(test)]
mod t {
    use super::*;
    #[test]
    fn euler_roundtrip() {
        for i in 0..500 {
            let f = i as f64;
            let q = Quat::exp(v3((f * 1.3).sin() * 2., (f * 0.7).cos() * 2., (f * 2.1).sin() * 1.5));
            let e = q.euler_xyz();
            let r = Quat::axis(V3::Z, e.z) * Quat::axis(V3::Y, e.y) * Quat::axis(V3::X, e.x);
            assert!((q.inv() * r).log().len() < 1e-6, "{i}");
        }
        for y in [90f64, -90.] { for x in [0f64, 40., -100.] {
            let q = Quat::axis(V3::Y, y.to_radians()) * Quat::axis(V3::X, x.to_radians());
            let e = q.euler_xyz();
            let r = Quat::axis(V3::Z, e.z) * Quat::axis(V3::Y, e.y) * Quat::axis(V3::X, e.x);
            assert!((q.inv() * r).log().len() < 1e-3);
        } }
    }
}
