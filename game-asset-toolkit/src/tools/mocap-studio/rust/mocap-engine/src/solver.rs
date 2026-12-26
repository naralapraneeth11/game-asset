//! Finds the joint rotations that best explain what the camera saw.
//! Bone lengths are locked; 2D evidence is trusted more than estimated depth;
//! foot contacts, the floor and human joint limits are part of the same fit.
use crate::math::*;
use crate::skeleton::*;

#[derive(Clone, Copy, Debug)]
pub struct Camera {
    pub rot: Quat,   // camera -> world
    pub pos: V3,     // camera position in world (floor is y = 0)
    pub tan_h: f64,  // tan(half horizontal field of view)
    pub aspect: f64, // width / height
    /// How far the tracker wrongly leans this person's torso / legs (radians), learned from the T-pose.
    pub lean: [f64; 2],
}
impl Camera {
    /// Normalised image point -> ray slope (x right, y up, at unit depth).
    pub fn ray(&self, ix: f64, iy: f64) -> (f64, f64) { ((ix - 0.5) * 2. * self.tan_h, -(iy - 0.5) * 2. * self.tan_h / self.aspect) }
    pub fn to_cam(&self, p: V3) -> V3 { self.rot.inv().rot(p - self.pos) }
    pub fn project(&self, p: V3) -> (f64, f64) { let c = self.to_cam(p); let d = (-c.z).max(0.05); (c.x / d, c.y / d) }
    pub fn unproject(&self, r: (f64, f64), depth: f64) -> V3 { self.pos + self.rot.rot(v3(r.0 * depth, r.1 * depth, -depth)) }
}

/// Everything observed in one frame, already filtered.
#[derive(Clone)]
pub struct Obs {
    pub ray: [(f64, f64); 33],   // image ray per landmark
    pub cam3: [V3; 33],          // relative 3D in camera axes (metres-ish)
    pub conf: [f64; 33],         // 0..1
    pub palm: [Option<(V3, V3, f64)>; 2], // (along hand, pinky->index, confidence) from the hand model
    pub dt: f64,
}

/// Foot points: left heel, left toe, right heel, right toe.
pub type Contacts = [Option<(V3, f64)>; 4];
pub const FOOT_LM: [usize; 4] = [29, 31, 30, 32];

/// Segments compared by direction: (from A,A2) -> (to B,B2) midpoints, weight.
const SEGS: [([usize; 2], [usize; 2], f64); 18] = [
    ([24, 24], [23, 23], 1.6), ([12, 12], [11, 11], 1.4), ([23, 24], [11, 12], 1.0),
    ([11, 11], [13, 13], 1.0), ([13, 13], [15, 15], 1.0), ([12, 12], [14, 14], 1.0), ([14, 14], [16, 16], 1.0),
    ([15, 15], [19, 17], 0.7), ([17, 17], [19, 19], 0.6), ([16, 16], [20, 18], 0.7), ([18, 18], [20, 20], 0.6),
    ([23, 23], [25, 25], 1.0), ([25, 25], [27, 27], 1.0), ([24, 24], [26, 26], 1.0), ([26, 26], [28, 28], 1.0),
    ([29, 29], [31, 31], 1.0), ([30, 30], [32, 32], 1.0), ([8, 8], [7, 7], 1.2),
];
const DEPTH_TRUST: f64 = 0.55; // tuned on real tracker output, not just the simulator

pub const NP: usize = 42;
/// Solver state. Ball joints are quaternions, hinges are single angles.
#[derive(Clone, Copy)]
pub struct State {
    pub t: V3, pub root: Quat,
    pub spine: V3, pub head: V3,
    pub clav: [[f64; 2]; 2], pub arm: [Quat; 2], pub elbow: [f64; 2], pub twist: [f64; 2], pub wrist: [[f64; 2]; 2],
    pub hip: [Quat; 2], pub knee: [f64; 2], pub ankle: [[f64; 2]; 2],
}
impl Default for State {
    fn default() -> Self {
        State { t: V3::ZERO, root: Quat::ID, spine: V3::ZERO, head: V3::ZERO, clav: [[0.; 2]; 2], arm: [Quat::ID; 2], elbow: [0.05; 2], twist: [0.; 2], wrist: [[0.; 2]; 2], hip: [Quat::ID; 2], knee: [0.05; 2], ankle: [[0.; 2]; 2] }
    }
}
fn sx(s: usize) -> f64 { if s == 0 { 1. } else { -1. } }
impl State {
    pub fn add(&self, d: &[f64; NP]) -> State {
        let mut s = *self;
        let v = |i: usize| v3(d[i], d[i + 1], d[i + 2]);
        s.t += v(0);
        s.root = (s.root * Quat::exp(v(3))).norm();
        s.spine += v(6);
        s.head += v(9);
        for k in 0..2 {
            let b = 12 + k * 15;
            s.clav[k][0] += d[b]; s.clav[k][1] += d[b + 1];
            s.arm[k] = (s.arm[k] * Quat::exp(v(b + 2))).norm();
            s.elbow[k] += d[b + 5]; s.twist[k] += d[b + 6];
            s.wrist[k][0] += d[b + 7]; s.wrist[k][1] += d[b + 8];
            s.hip[k] = (s.hip[k] * Quat::exp(v(b + 9))).norm();
            s.knee[k] += d[b + 12];
            s.ankle[k][0] += d[b + 13]; s.ankle[k][1] += d[b + 14];
        }
        s
    }
    /// Parameter-space difference `other - self`.
    pub fn diff(&self, o: &State) -> [f64; NP] {
        let mut d = [0.; NP];
        let mut put = |i: usize, v: V3| { d[i] = v.x; d[i + 1] = v.y; d[i + 2] = v.z; };
        put(0, o.t - self.t);
        put(3, (self.root.inv() * o.root).log());
        put(6, o.spine - self.spine);
        put(9, o.head - self.head);
        for k in 0..2 {
            let b = 12 + k * 15;
            put(b + 2, (self.arm[k].inv() * o.arm[k]).log());
            put(b + 9, (self.hip[k].inv() * o.hip[k]).log());
        }
        for k in 0..2 {
            let b = 12 + k * 15;
            d[b] = o.clav[k][0] - self.clav[k][0]; d[b + 1] = o.clav[k][1] - self.clav[k][1];
            d[b + 5] = o.elbow[k] - self.elbow[k]; d[b + 6] = o.twist[k] - self.twist[k];
            d[b + 7] = o.wrist[k][0] - self.wrist[k][0]; d[b + 8] = o.wrist[k][1] - self.wrist[k][1];
            d[b + 12] = o.knee[k] - self.knee[k];
            d[b + 13] = o.ankle[k][0] - self.ankle[k][0]; d[b + 14] = o.ankle[k][1] - self.ankle[k][1];
        }
        d
    }
    /// Expand to skeleton rotations (body joints only; fingers untouched).
    pub fn write(&self, p: &mut Pose) {
        p.root = self.t;
        p.q[HIPS] = self.root;
        let sp = Quat::exp(self.spine * (1. / 3.));
        p.q[SPINE] = sp; p.q[SPINE1] = sp; p.q[SPINE2] = sp;
        p.q[NECK] = Quat::exp(self.head * 0.45);
        p.q[HEAD] = Quat::exp(self.head * 0.55);
        for k in 0..2 {
            let x = sx(k);
            p.q[CLAV[k]] = Quat::axis(V3::Z, x * self.clav[k][0]) * Quat::axis(V3::Y, -x * self.clav[k][1]);
            p.q[ARM[k]] = self.arm[k];
            // elbow bends the forearm forward; half the forearm twist lives in each bone so skin doesn't pinch
            p.q[FORE[k]] = Quat::axis(V3::Y, -x * self.elbow[k]) * Quat::axis(V3::X, 0.5 * self.twist[k]);
            p.q[HAND[k]] = Quat::axis(V3::X, 0.5 * self.twist[k]) * Quat::axis(V3::Z, -x * self.wrist[k][0]) * Quat::axis(V3::Y, -x * self.wrist[k][1]);
            p.q[UPLEG[k]] = self.hip[k];
            p.q[LEG[k]] = Quat::axis(V3::X, self.knee[k]);
            p.q[FOOT[k]] = Quat::axis(V3::X, self.ankle[k][0]) * Quat::axis(V3::Z, self.ankle[k][1]);
        }
    }
}

pub struct Solver {
    pub body: Body,
    pub off: [V3; NJ],
    lm: Vec<(usize, usize, V3)>, // landmark id, joint, offset
    seg_len: [f64; 18],
}

pub struct Weights { pub image: f64, pub smooth: f64, pub depth_smooth: f64, pub iters: usize }

impl Solver {
    pub fn new(body: Body) -> Solver {
        let off = body.offsets();
        let lm = (0..33).filter_map(|k| body.landmark(k).map(|(j, o)| (k, j, o))).collect();
        let mut s = Solver { body, off, lm, seg_len: [0.; 18] };
        let l = s.landmarks(&State::default());
        for (i, (a, b, _)) in SEGS.iter().enumerate() { s.seg_len[i] = (mid(&l, *b) - mid(&l, *a)).len(); }
        s
    }
    /// Body-only forward kinematics straight to tracker landmarks.
    pub fn landmarks(&self, st: &State) -> [V3; 33] {
        let mut pose = Pose::default();
        st.write(&mut pose);
        let mut p = [V3::ZERO; NB];
        let mut g = [Quat::ID; NB];
        p[0] = pose.root; g[0] = pose.q[0];
        for j in 1..NB { let a = parent(j); g[j] = g[a] * pose.q[j]; p[j] = p[a] + g[a].rot(self.off[j]); }
        let mut o = [V3::ZERO; 33];
        for &(k, j, v) in &self.lm { o[k] = p[j] + g[j].rot(v); }
        o
    }

    /// Body facing straight from the measured hips/shoulders, used to (re)start tracking.
    pub fn measured_root(&self, ob: &Obs, cam: &Camera) -> Quat {
        let m = |a: usize, b: usize| (ob.cam3[a] + ob.cam3[b]) * 0.5;
        let x = cam.rot.rot((ob.cam3[23] - ob.cam3[24]).norm() + (ob.cam3[11] - ob.cam3[12]).norm()).norm();
        let y = cam.rot.rot(m(11, 12) - m(23, 24)).norm();
        let z = x.cross(y).norm();
        if z.len() < 0.5 { return Quat::ID; }
        Quat::from_axes(y.cross(z).norm(), y, z)
    }
    /// Distance from the camera, from how big the body looks.
    pub fn measured_depth(&self, ob: &Obs) -> f64 {
        // least squares: ray differences * depth = 3D differences (scaled to this body)
        let (mut num, mut den) = (0., 0.);
        for (i, (a, b, _)) in SEGS.iter().enumerate() {
            if i > 6 && !(11..15).contains(&i) { continue; }
            let d3 = (mid(&ob.cam3, *b) - mid(&ob.cam3, *a)).norm() * self.seg_len[i];
            let r = |p: [usize; 2]| (0.5 * (ob.ray[p[0]].0 + ob.ray[p[1]].0), 0.5 * (ob.ray[p[0]].1 + ob.ray[p[1]].1));
            let (ra, rb) = (r(*a), r(*b));
            let c = ob.conf[a[0]].min(ob.conf[b[0]]) + 1e-3;
            let (rx, ry) = (rb.0 - ra.0, rb.1 - ra.1);
            // use lengths, not signed products: robust to small direction errors
            num += c * (d3.x * d3.x + d3.y * d3.y).sqrt() * (rx * rx + ry * ry).sqrt();
            den += c * (rx * rx + ry * ry);
        }
        (num / den.max(1e-9)).clamp(0.4, 12.)
    }
    pub fn init(&self, ob: &Obs, cam: &Camera) -> State {
        let mut s = State::default();
        s.root = self.measured_root(ob, cam);
        let r = (0.5 * (ob.ray[23].0 + ob.ray[24].0), 0.5 * (ob.ray[23].1 + ob.ray[24].1));
        s.t = cam.unproject(r, self.measured_depth(ob));
        for limb in 0..4 { self.limb_from_measured(&mut s, ob, cam, limb); }
        s
    }

    /// Set one limb straight from the measured bone directions. `limb`: 0/1 arms, 2/3 legs.
    fn limb_from_measured(&self, s: &mut State, ob: &Obs, cam: &Camera, limb: usize) {
        let mut pose = Pose::default();
        s.write(&mut pose);
        let (arm, k) = (limb < 2, limb % 2);
        let g = pose.q;
        let parent = if arm { g[HIPS] * g[SPINE] * g[SPINE1] * g[SPINE2] * g[CLAV[k]] } else { g[HIPS] }.inv();
        let b = if arm { 11 } else { 23 } + k;
        let d = |a: usize, c: usize| parent.rot(cam.rot.rot(ob.cam3[c] - ob.cam3[a])).norm();
        let (u, f) = (d(b, b + 2), d(b + 2, b + 4));
        let (a0, n0) = if arm { (v3(sx(k), 0., 0.), V3::Z) } else { (v3(0., -1., 0.), v3(0., 0., -1.)) };
        let flex = u.dot(f).clamp(-1., 1.).acos().min(2.5);
        let cur = if arm { s.arm[k] } else { s.hip[k] };
        let q = if flex > 0.35 {
            // the bend tells us how the upper bone is twisted
            let n = (f - u * f.dot(u)).norm();
            Quat::from_axes(u, n, u.cross(n)) * Quat::from_axes(a0, n0, a0.cross(n0)).inv()
        } else { Quat::between(cur.rot(a0), u) * cur };
        if arm { s.arm[k] = q; s.elbow[k] = flex; } else { s.hip[k] = q; s.knee[k] = flex; }
    }

    /// Solve, then check every limb for the classic single-camera mistake: a bone pointing away from
    /// the camera looks identical to one pointing toward it. If the fit fell into the mirrored answer,
    /// retry from the measured direction and keep whichever explains the picture better.
    pub fn solve_checked(&self, start: &State, pred: &State, ob: &Obs, cam: &Camera, con: &Contacts, w: &Weights) -> (State, f64) {
        let (mut best, mut cost) = self.solve(start, pred, ob, cam, con, w);
        let l = self.landmarks(&best);
        let inv = cam.rot.inv();
        for limb in 0..4 {
            let b = if limb < 2 { 11 } else { 23 } + limb % 2;
            if ob.conf[b].min(ob.conf[b + 2]).min(ob.conf[b + 4]) < 0.4 { continue; }
            let off = |a: usize, c: usize| inv.rot(l[c] - l[a]).norm().dot((ob.cam3[c] - ob.cam3[a]).norm());
            if off(b, b + 2) > 0.62 && off(b + 2, b + 4) > 0.62 { continue; }
            let mut alt = best;
            self.limb_from_measured(&mut alt, ob, cam, limb);
            let (a, c) = self.solve(&alt, &alt, ob, cam, con, w);
            if c < cost * 0.95 { best = a; cost = c; }
        }
        (best, cost)
    }

    fn residuals(&self, s: &State, pred: &State, ob: &Obs, cam: &Camera, con: &Contacts, w: &Weights, d0: f64, r: &mut Vec<f64>) {
        r.clear();
        let l = self.landmarks(s);
        let inv = cam.rot.inv();
        // --- 3D directions (depth counts less)
        for (i, (a, b, ws)) in SEGS.iter().enumerate() {
            let hand = match i { 7 | 8 => 0, 9 | 10 => 1, _ => 9 };
            let mut c = ob.conf[a[0]].min(ob.conf[a[1]]).min(ob.conf[b[0]]).min(ob.conf[b[1]]);
            let mut dir = (mid(&ob.cam3, *b) - mid(&ob.cam3, *a)).norm();
            let mut dt = DEPTH_TRUST;
            if hand < 2 {
                if let Some((along, side, pc)) = ob.palm[hand] { dir = if i % 2 == 1 { along } else { side }; c = pc * 1.6; dt = 0.6; }
            }
            let e = (inv.rot(mid(&l, *b) - mid(&l, *a)) - dir * self.seg_len[i]) * (ws * c);
            r.push(e.x); r.push(e.y); r.push(e.z * dt);
        }
        // --- where each point lands in the picture, in metres at the body's depth
        for &(k, _, _) in &self.lm {
            let q = cam.project(l[k]);
            let core = match k { 11 | 12 | 23 | 24 => 1.2, 17..=20 => 0.35, 0..=8 => 0.6, _ => 1. };
            let c = w.image * core * ob.conf[k] * d0;
            r.push(c * (q.0 - ob.ray[k].0)); r.push(c * (q.1 - ob.ray[k].1));
        }
        // --- feet: planted points stay planted, nothing goes through the floor
        for (i, &k) in FOOT_LM.iter().enumerate() {
            if let Some((p, cw)) = con[i] { let e = (l[k] - p) * (3.0 * cw); r.push(e.x); r.push(e.y); r.push(e.z); } else { r.push(0.); r.push(0.); r.push(0.); }
            r.push(4. * (0.012 - l[k].y).max(0.));
        }
        // --- what human bodies do
        let lim = |v: f64, lo: f64, hi: f64| if v < lo { v - lo } else if v > hi { v - hi } else { 0. };
        for v in [s.spine.x, s.spine.y, s.spine.z] { r.push(0.045 * v); r.push(1.5 * lim(v, -1.1, 1.1)); }
        for v in [s.head.x, s.head.y, s.head.z] { r.push(0.02 * v); r.push(1.5 * lim(v, -1.3, 1.3)); }
        for k in 0..2 {
            r.push(0.09 * s.clav[k][0]); r.push(0.09 * s.clav[k][1]);
            r.push(1.5 * lim(s.clav[k][0], -0.2, 0.6)); r.push(1.5 * lim(s.clav[k][1], -0.35, 0.45));
            r.push(2.0 * lim(s.elbow[k], 0.0, 2.6));
            r.push(0.02 * s.twist[k]); r.push(1.5 * lim(s.twist[k], -1.6, 1.6));
            r.push(0.025 * s.wrist[k][0]); r.push(0.03 * s.wrist[k][1]);
            r.push(1.5 * lim(s.wrist[k][0], -1.2, 1.3)); r.push(1.5 * lim(s.wrist[k][1], -0.45, 0.6));
            let h = s.hip[k].log();
            r.push(0.03 * h.y); r.push(1.0 * lim(h.y, -0.9, 0.9));
            r.push(2.0 * lim(s.knee[k], 0.0, 2.6));
            r.push(0.02 * s.ankle[k][0]); r.push(0.04 * s.ankle[k][1]);
            r.push(1.5 * lim(s.ankle[k][0], -0.6, 1.0)); r.push(1.5 * lim(s.ankle[k][1], -0.5, 0.5));
        }
        // --- continuity with the predicted pose; carries limbs through occlusion
        let d = pred.diff(s);
        for (i, v) in d.iter().enumerate() { r.push(v * if i < 2 { w.smooth } else if i == 2 { w.depth_smooth } else { w.smooth }); }
    }

    /// Levenberg-Marquardt fit. Returns the pose and its cost.
    pub fn solve(&self, start: &State, pred: &State, ob: &Obs, cam: &Camera, con: &Contacts, w: &Weights) -> (State, f64) {
        let mut s = *start;
        let d0 = (-cam.to_cam(s.t).z).max(0.5);
        let (mut r, mut r2) = (Vec::with_capacity(220), Vec::with_capacity(220));
        self.residuals(&s, pred, ob, cam, con, w, d0, &mut r);
        let cost = |r: &Vec<f64>| r.iter().map(|x| x * x).sum::<f64>();
        let mut c = cost(&r);
        let n = r.len();
        let mut jac = vec![0.; n * NP];
        let mut lam = 1e-3;
        for _ in 0..w.iters {
            const EPS: f64 = 1e-5;
            for p in 0..NP {
                let mut d = [0.; NP];
                d[p] = EPS;
                self.residuals(&s.add(&d), pred, ob, cam, con, w, d0, &mut r2);
                for i in 0..n { jac[p * n + i] = (r2[i] - r[i]) / EPS; }
            }
            let mut h = [[0f64; NP]; NP];
            let mut g = [0f64; NP];
            for a in 0..NP {
                let ja = &jac[a * n..(a + 1) * n];
                g[a] = ja.iter().zip(&r).map(|(x, y)| x * y).sum();
                for b in 0..=a { let v = ja.iter().zip(&jac[b * n..(b + 1) * n]).map(|(x, y)| x * y).sum(); h[a][b] = v; h[b][a] = v; }
            }
            let mut improved = false;
            for _ in 0..4 {
                let mut m = h;
                for i in 0..NP { m[i][i] += lam * (h[i][i] + 1e-4) + 1e-9; }
                if let Some(mut d) = chol(&mut m, &g) {
                    let big = d.iter().fold(0f64, |a, v| a.max(v.abs()));
                    let k = if big > 0.7 { 0.7 / big } else { 1. };
                    for v in d.iter_mut() { *v *= -k; }
                    let t = s.add(&d);
                    self.residuals(&t, pred, ob, cam, con, w, d0, &mut r2);
                    let c2 = cost(&r2);
                    if c2 < c {
                        let gain = (c - c2) / c.max(1e-12);
                        s = t; c = c2; std::mem::swap(&mut r, &mut r2);
                        lam = (lam * 0.2).max(1e-7);
                        improved = gain > 1e-4;
                        break;
                    }
                }
                lam *= 8.;
            }
            if !improved { break; }
        }
        (s, c)
    }
}

fn mid(l: &[V3; 33], p: [usize; 2]) -> V3 { (l[p[0]] + l[p[1]]) * 0.5 }

fn chol(m: &mut [[f64; NP]; NP], g: &[f64; NP]) -> Option<[f64; NP]> {
    for i in 0..NP {
        for j in 0..=i {
            let mut s = m[i][j];
            for k in 0..j { s -= m[i][k] * m[j][k]; }
            if i == j { if s <= 0. { return None; } m[i][i] = s.sqrt(); } else { m[i][j] = s / m[j][j]; }
        }
    }
    let mut x = *g;
    for i in 0..NP { for k in 0..i { x[i] -= m[i][k] * x[k]; } x[i] /= m[i][i]; }
    for i in (0..NP).rev() { for k in i + 1..NP { x[i] -= m[k][i] * x[k]; } x[i] /= m[i][i]; }
    Some(x)
}
