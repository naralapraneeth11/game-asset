//! The 52-joint skeleton (Mixamo naming, T-pose rest, every rest rotation = identity).
use crate::math::*;

pub const NB: usize = 22; // body joints
pub const NJ: usize = 52; // body + fingers

pub const HIPS: usize = 0;
pub const SPINE: usize = 1;
pub const SPINE1: usize = 2;
pub const SPINE2: usize = 3;
pub const NECK: usize = 4;
pub const HEAD: usize = 5;
/// [left, right] first joint of each limb.
pub const CLAV: [usize; 2] = [6, 10];
pub const ARM: [usize; 2] = [7, 11];
pub const FORE: [usize; 2] = [8, 12];
pub const HAND: [usize; 2] = [9, 13];
pub const UPLEG: [usize; 2] = [14, 18];
pub const LEG: [usize; 2] = [15, 19];
pub const FOOT: [usize; 2] = [16, 20];
pub const TOE: [usize; 2] = [17, 21];
pub const FING: [usize; 2] = [22, 37];

pub fn parent(j: usize) -> usize {
    const P: [usize; NB] = [usize::MAX, 0, 1, 2, 3, 4, 3, 6, 7, 8, 3, 10, 11, 12, 0, 14, 15, 16, 0, 18, 19, 20];
    if j < NB { return P[j]; }
    let side = if j < FING[1] { 0 } else { 1 };
    let k = j - FING[side];
    if k % 3 == 0 { HAND[side] } else { j - 1 }
}

pub fn name(j: usize) -> String {
    const N: [&str; NB] = ["Hips", "Spine", "Spine1", "Spine2", "Neck", "Head", "LeftShoulder", "LeftArm", "LeftForeArm", "LeftHand", "RightShoulder", "RightArm", "RightForeArm", "RightHand", "LeftUpLeg", "LeftLeg", "LeftFoot", "LeftToeBase", "RightUpLeg", "RightLeg", "RightFoot", "RightToeBase"];
    if j < NB { return N[j].into(); }
    let (s, sn) = if j < FING[1] { (0, "Left") } else { (1, "Right") };
    let k = j - FING[s];
    format!("{sn}Hand{}{}", ["Thumb", "Index", "Middle", "Ring", "Pinky"][k / 3], k % 3 + 1)
}

/// One person's measured proportions, in metres.
#[derive(Clone, Copy, Debug)]
pub struct Body {
    pub height: f64,
    pub hip_w: f64,   // hip joint to hip joint
    pub torso: f64,   // hip line to shoulder line
    pub sh_w: f64,    // shoulder joint to shoulder joint
    pub uarm: f64,
    pub farm: f64,
    pub thigh: f64,
    pub shin: f64,
    pub foot: f64,    // ankle to toe, along the floor
    pub ankle_h: f64,
    pub hand: f64,    // wrist to middle knuckle
    pub fingers: [[f64; 3]; 5], // phalanx lengths, relative to `hand`
}
pub const BODY_N: usize = 11 + 15;

impl Body {
    /// Average human proportions for a height: the starting point calibration refines.
    pub fn average(h: f64) -> Body {
        Body {
            height: h, hip_w: 0.115 * h, torso: 0.288 * h, sh_w: 0.205 * h, uarm: 0.172 * h, farm: 0.146 * h,
            thigh: 0.245 * h, shin: 0.243 * h, foot: 0.098 * h, ankle_h: 0.042 * h, hand: 0.052 * h,
            fingers: [[0.42, 0.36, 0.30], [0.46, 0.27, 0.22], [0.50, 0.31, 0.23], [0.46, 0.29, 0.23], [0.37, 0.21, 0.20]],
        }
    }
    pub fn to_floats(&self, o: &mut Vec<f32>) {
        for v in [self.height, self.hip_w, self.torso, self.sh_w, self.uarm, self.farm, self.thigh, self.shin, self.foot, self.ankle_h, self.hand] { o.push(v as f32) }
        for f in self.fingers { for v in f { o.push(v as f32) } }
    }
    pub fn from_floats(f: &[f32]) -> Body {
        let g = |i: usize| f[i] as f64;
        let mut fingers = [[0.; 3]; 5];
        for i in 0..15 { fingers[i / 3][i % 3] = g(11 + i) }
        Body { height: g(0), hip_w: g(1), torso: g(2), sh_w: g(3), uarm: g(4), farm: g(5), thigh: g(6), shin: g(7), foot: g(8), ankle_h: g(9), hand: g(10), fingers }
    }
    pub fn hip_height(&self) -> f64 { self.thigh + self.shin + self.ankle_h }
    /// Rest offset of every joint from its parent.
    pub fn offsets(&self) -> [V3; NJ] {
        let mut o = [V3::ZERO; NJ];
        let (t, h) = (self.torso, self.height);
        o[HIPS] = v3(0., self.hip_height(), 0.);
        o[SPINE] = v3(0., 0.20 * t, 0.);
        o[SPINE1] = v3(0., 0.24 * t, 0.);
        o[SPINE2] = v3(0., 0.26 * t, 0.);
        o[NECK] = v3(0., 0.30 * t + 0.022 * h, 0.);
        o[HEAD] = v3(0., 0.052 * h, 0.012 * h);
        for s in 0..2 {
            let x = if s == 0 { 1. } else { -1. };
            let inner = 0.12 * self.sh_w;
            o[CLAV[s]] = v3(x * inner, 0.30 * t, 0.);
            o[ARM[s]] = v3(x * (0.5 * self.sh_w - inner), 0., 0.);
            o[FORE[s]] = v3(x * self.uarm, 0., 0.);
            o[HAND[s]] = v3(x * self.farm, 0., 0.);
            o[UPLEG[s]] = v3(x * 0.5 * self.hip_w, 0., 0.);
            o[LEG[s]] = v3(0., -self.thigh, 0.);
            o[FOOT[s]] = v3(0., -self.shin, 0.);
            o[TOE[s]] = v3(0., -self.ankle_h + 0.012, 0.72 * self.foot);
            let kn = self.knuckles(s);
            for f in 0..5 {
                let b = FING[s] + f * 3;
                o[b] = kn[f];
                let d = finger_dir(s, f);
                o[b + 1] = d * (self.fingers[f][0] * self.hand * 1.0);
                o[b + 2] = d * (self.fingers[f][1] * self.hand * 1.0);
            }
        }
        o
    }
    /// Where each finger starts, in hand space.
    pub fn knuckles(&self, s: usize) -> [V3; 5] {
        let x = if s == 0 { 1. } else { -1. };
        let l = self.hand;
        [v3(x * 0.28 * l, -0.05 * l, 0.30 * l), v3(x * 0.97 * l, 0., 0.27 * l), v3(x * l, 0., 0.02 * l), v3(x * 0.94 * l, 0., -0.20 * l), v3(x * 0.85 * l, 0., -0.40 * l)]
    }
    /// Points on the body that the tracker reports: (joint, offset from joint).
    pub fn landmark(&self, k: usize) -> Option<(usize, V3)> {
        let h = self.height;
        let kn = |s: usize, f: usize| self.knuckles(s)[f];
        Some(match k {
            0 => (HEAD, v3(0., 0.033 * h, 0.060 * h)),
            2 => (HEAD, v3(0.018 * h, 0.052 * h, 0.048 * h)),
            5 => (HEAD, v3(-0.018 * h, 0.052 * h, 0.048 * h)),
            7 => (HEAD, v3(0.043 * h, 0.043 * h, -0.012 * h)),
            8 => (HEAD, v3(-0.043 * h, 0.043 * h, -0.012 * h)),
            11 => (ARM[0], V3::ZERO), 12 => (ARM[1], V3::ZERO),
            13 => (FORE[0], V3::ZERO), 14 => (FORE[1], V3::ZERO),
            15 => (HAND[0], V3::ZERO), 16 => (HAND[1], V3::ZERO),
            17 => (HAND[0], kn(0, 4)), 18 => (HAND[1], kn(1, 4)),
            19 => (HAND[0], kn(0, 1)), 20 => (HAND[1], kn(1, 1)),
            23 => (UPLEG[0], V3::ZERO), 24 => (UPLEG[1], V3::ZERO),
            25 => (LEG[0], V3::ZERO), 26 => (LEG[1], V3::ZERO),
            27 => (FOOT[0], V3::ZERO), 28 => (FOOT[1], V3::ZERO),
            29 => (FOOT[0], self.heel()), 30 => (FOOT[1], self.heel()),
            31 => (FOOT[0], self.toe()), 32 => (FOOT[1], self.toe()),
            _ => return None,
        })
    }
    pub fn heel(&self) -> V3 { v3(0., -self.ankle_h + 0.015, -0.30 * self.foot) }
    pub fn toe(&self) -> V3 { v3(0., -self.ankle_h + 0.015, self.foot) }
}

/// Rest direction of a finger. Palms face down in the T-pose, thumbs point forward.
pub fn finger_dir(s: usize, f: usize) -> V3 {
    let x = if s == 0 { 1. } else { -1. };
    if f == 0 { v3(x * 0.68, -0.12, 0.72).norm() } else { v3(x, 0., 0.) }
}

/// A full pose: root position + local rotation per joint.
#[derive(Clone)]
pub struct Pose { pub root: V3, pub q: [Quat; NJ] }
impl Default for Pose { fn default() -> Self { Pose { root: V3::ZERO, q: [Quat::ID; NJ] } } }
impl Pose {
    pub fn fk(&self, off: &[V3; NJ]) -> ([V3; NJ], [Quat; NJ]) {
        let mut p = [V3::ZERO; NJ];
        let mut g = [Quat::ID; NJ];
        p[0] = self.root;
        g[0] = self.q[0];
        for j in 1..NJ { let a = parent(j); g[j] = g[a] * self.q[j]; p[j] = p[a] + g[a].rot(off[j]); }
        (p, g)
    }
}
