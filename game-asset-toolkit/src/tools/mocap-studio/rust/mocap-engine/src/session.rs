//! Calibration, the live pass, and the after-Stop pass that sees the whole take.
use crate::filter::{local_fit, OneEuro};
use crate::hands::*;
use crate::math::*;
use crate::skeleton::*;
use crate::solver::*;

/// One tracker frame: time, body flag, 33 x (image x, y, visibility), 33 x world xyz, then two hands.
pub const FRAME: usize = 328;
/// One solved frame: root xyz, 52 quaternions, 4 foot contacts, 22 joint confidences.
pub const OUT: usize = 3 + NJ * 4 + 4 + NB;

pub const OK_PERSON: u32 = 1;
pub const OK_IN_FRAME: u32 = 2;
pub const OK_FACING: u32 = 4;
pub const OK_ARMS: u32 = 8;
pub const OK_ELBOWS: u32 = 16;
pub const OK_LEGS: u32 = 32;
pub const OK_ALL: u32 = 63;

struct Raw { t: f64, has: bool, img: [(f64, f64, f64); 33], w: [V3; 33], hand: [Option<[V3; 21]>; 2] }
fn parse(f: &[f32]) -> Raw {
    let g = |i: usize| f[i] as f64;
    // tracker axes are x right, y down, z away; ours are x right, y up, z toward the camera
    let p = |i: usize| v3(g(i), -g(i + 1), -g(i + 2));
    let mut r = Raw { t: g(0), has: f[1] > 0.5, img: [(0., 0., 0.); 33], w: [V3::ZERO; 33], hand: [None; 2] };
    for k in 0..33 { r.img[k] = (g(2 + k * 3), g(3 + k * 3), g(4 + k * 3)); r.w[k] = p(101 + k * 3); }
    for s in 0..2 { let b = 200 + s * 64; if f[b] > 0.5 { let mut h = [V3::ZERO; 21]; for k in 0..21 { h[k] = p(b + 1 + k * 3); } r.hand[s] = Some(h); } }
    r
}
fn conf(p: (f64, f64, f64)) -> f64 {
    let c = ((p.2 - 0.2) / 0.55).clamp(0., 1.);
    let c = c * c * (3. - 2. * c);
    // points guessed outside the picture are weak evidence
    let out = (-p.0).max(p.0 - 1.).max(-p.1).max(p.1 - 1.).max(0.);
    c * (1. - out * 12.).clamp(0.05, 1.)
}

/// How close someone is to a clean T-pose: bit flags + 0..1 score.
pub fn tpose_check(f: &[f32], aspect: f64) -> (u32, f64) {
    let r = parse(f);
    if !r.has { return (0, 0.); }
    let mut b = OK_PERSON;
    let c = |k: usize| conf(r.img[k]);
    if [0, 11, 12, 15, 16, 23, 24, 25, 26, 27, 28].iter().all(|&k| c(k) > 0.4) && [15, 16, 0, 29, 30].iter().all(|&k| { let p = r.img[k]; p.0 > 0.01 && p.0 < 0.99 && p.1 > 0.01 && p.1 < 0.995 }) { b |= OK_IN_FRAME; }
    let p = |k: usize| v3(r.img[k].0 * aspect, -r.img[k].1, 0.);
    let x = (r.w[11] - r.w[12]).norm();
    if x.x > 0.86 && p(11).x > p(12).x { b |= OK_FACING; }
    let mut score = 1f64;
    let (mut arms, mut elb, mut legs) = (true, true, true);
    for s in 0..2 {
        let sg = if s == 0 { 1. } else { -1. };
        let arm = (p(15 + s) - p(11 + s)).norm();
        let lift = arm.y.atan2(arm.x * sg).abs().to_degrees();
        let bend = (p(13 + s) - p(11 + s)).norm().dot((p(15 + s) - p(13 + s)).norm()).clamp(-1., 1.).acos().to_degrees();
        let leg = (p(25 + s) - p(23 + s)).norm().dot((p(27 + s) - p(25 + s)).norm()).clamp(-1., 1.).acos().to_degrees();
        arms &= lift < 17.; elb &= bend < 24.; legs &= leg < 16.;
        score -= ((lift - 6.).max(0.) / 90. + (bend - 8.).max(0.) / 120. + (leg - 6.).max(0.) / 90.) * 0.5;
    }
    if arms { b |= OK_ARMS; }
    if elb { b |= OK_ELBOWS; }
    if legs { b |= OK_LEGS; }
    let have = (b & OK_ALL).count_ones() as f64 / 6.;
    (b, (score.clamp(0., 1.) * 0.6 + have * 0.4).clamp(0., 1.))
}

/// Camera tilt plus proportions from a held T-pose.
pub fn calibrate(frames: &[Vec<f32>], height: f64, tan_h: f64, aspect: f64) -> Option<(Body, Camera)> {
    let rs: Vec<Raw> = frames.iter().map(|f| parse(f)).filter(|r| r.has).collect();
    if rs.len() < 8 { return None; }
    // Median over the hold: single frames are far too noisy to measure a person with.
    let med = |g: &dyn Fn(&Raw) -> f64| median(&mut rs.iter().map(|r| g(r)).collect());
    let mw = |k: usize| v3(med(&|r| r.w[k].x), med(&|r| r.w[k].y), med(&|r| r.w[k].z));
    // Straight legs are the most reliable plumb line; torsos often read as leaning.
    let up = ((mw(23) + mw(24)) * 0.5 - (mw(27) + mw(28)) * 0.5).norm();
    let tilt = Quat::between(up, V3::Y).log().clamp_len(0.6);
    let mut cam = Camera { rot: Quat::exp(tilt), pos: v3(0., 20., 0.), tan_h, aspect, lean: [0.; 2] };
    // Project every point onto the upright plane the person is standing in (undoes the tilt).
    let mut pl = [V3::ZERO; 33];
    for k in 0..33 {
        let ray = cam.ray(med(&|r| r.img[k].0), med(&|r| r.img[k].1));
        let d = cam.rot.rot(v3(ray.0, ray.1, -1.));
        if d.z > -0.2 { return None; }
        pl[k] = v3(d.x / -d.z, d.y / -d.z, 0.);
    }
    let m = |a: usize, b: usize| (pl[a] + pl[b]) * 0.5;
    let avg = Body::average(height);
    let tall = m(2, 5).y - m(29, 30).y;
    if tall < 0.05 { return None; }
    let sc = (0.944 * height - 0.015) / tall;
    let l = |a: usize, b: usize| (pl[a] - pl[b]).len() * sc;
    let two = |a: usize, b: usize| 0.5 * (l(a, b) + l(a + 1, b + 1)); // left/right average
    // Real people sit within ~18% of average for their height; beyond that it's a tracking error.
    let c = |v: f64, a: f64| if v.is_finite() { v.clamp(a * 0.82, a * 1.18) } else { a };
    let mut b = avg;
    b.uarm = c(two(11, 13), avg.uarm);
    b.farm = c(two(13, 15), avg.farm);
    b.sh_w = c(l(11, 12), avg.sh_w);
    b.hip_w = c(l(23, 24), avg.hip_w);
    b.torso = c((m(11, 12) - m(23, 24)).len() * sc, avg.torso);
    b.thigh = c(two(23, 25), avg.thigh);
    b.shin = c(two(25, 27), avg.shin);
    // A slightly bent knee shifts the apparent knee height, while thigh:shin varies little between
    // people. Keep the measured leg length, but only half-believe where the knee splits it.
    let leg = b.thigh + b.shin;
    let split = 0.35 * b.thigh / leg + 0.65 * avg.thigh / (avg.thigh + avg.shin);
    b.thigh = leg * split; b.shin = leg * (1. - split);
    // vertical bones must add up to the height the person told us
    let k = (0.944 - 0.126 - 0.042) * height / (b.torso + b.thigh + b.shin);
    b.torso *= k; b.thigh *= k; b.shin *= k;
    let hands: Vec<_> = rs.iter().flat_map(|r| r.hand.iter().flatten()).collect();
    if hands.len() > 10 { b.fingers = finger_ratios(&hands, &avg); }

    // A T-pose is upright by definition, so any lean left in the 3D estimate is the tracker's own bias.
    let hipm = (mw(23) + mw(24)) * 0.5;
    let side = |v: V3| { let v = cam.rot.rot(v); v.z.atan2(v.y) };
    cam.lean = [side((mw(11) + mw(12)) * 0.5 - hipm).clamp(-0.4, 0.4), 0.];

    // Solve the T-pose itself to find the floor and put the person at the origin.
    let mut f = frames[frames.len() / 2].clone();
    for k in 0..33 { f[2 + k * 3] = med(&|r| r.img[k].0) as f32; f[3 + k * 3] = med(&|r| r.img[k].1) as f32; f[4 + k * 3] = med(&|r| r.img[k].2) as f32; let w = mw(k); f[101 + k * 3] = w.x as f32; f[102 + k * 3] = -w.y as f32; f[103 + k * 3] = -w.z as f32; }
    let sv = Solver::new(b);
    let ob = raw_obs(&parse(&f), &cam, 1. / 30.);
    let s0 = sv.init(&ob, &cam);
    let (st, _) = sv.solve(&s0, &s0, &ob, &cam, &[None; 4], &Weights { image: 1.6, smooth: 0.001, depth_smooth: 0.001, iters: 30 });
    let lm = sv.landmarks(&st);
    let floor = 0.25 * (lm[29].y + lm[30].y + lm[31].y + lm[32].y) - 0.015;
    cam.pos = cam.pos - v3(st.t.x, floor, st.t.z);
    Some((b, cam))
}

/// Finger proportions from any clear view of an open hand.
pub fn finger_ratios(h: &[&[V3; 21]], avg: &Body) -> [[f64; 3]; 5] {
    let mut o = avg.fingers;
    for f in 0..5 { for i in 0..3 {
        let a = 1 + f * 4 + i;
        let m = median(&mut h.iter().map(|h| (h[a + 1] - h[a]).len() / (h[9] - h[0]).len().max(1e-4)).collect());
        // hand-model palm length runs wrist->knuckle, same as Body::hand
        if m.is_finite() { o[f][i] = m.clamp(avg.fingers[f][i] * 0.75, avg.fingers[f][i] * 1.35); }
    } }
    o
}

/// No T-pose available (uploaded video): proportions from the median of the clip, floor from the lowest feet.
pub fn calibrate_from_take(frames: &[Vec<f32>], height: f64, tan_h: f64, aspect: f64) -> Option<(Body, Camera)> {
    let rs: Vec<Raw> = frames.iter().map(|f| parse(f)).filter(|r| r.has).collect();
    if rs.len() < 5 { return None; }
    let avg = Body::average(height);
    let l = |a: usize, b: usize| median(&mut rs.iter().map(|r| (r.w[a] - r.w[b]).len()).collect());
    let two = |a: usize, b: usize| 0.5 * (l(a, b) + l(a + 1, b + 1));
    let tor = median(&mut rs.iter().map(|r| ((r.w[11] + r.w[12]) * 0.5 - (r.w[23] + r.w[24]) * 0.5).len()).collect());
    let (th, sh) = (two(23, 25), two(25, 27));
    let k = (avg.torso + avg.thigh + avg.shin) / (tor + th + sh);
    let half = |v: f64, a: f64| 0.5 * a + 0.5 * (v * k).clamp(a * 0.82, a * 1.18);
    let mut b = avg;
    b.torso = half(tor, avg.torso); b.thigh = half(th, avg.thigh); b.shin = half(sh, avg.shin);
    b.uarm = half(two(11, 13), avg.uarm); b.farm = half(two(13, 15), avg.farm);
    b.sh_w = half(l(11, 12), avg.sh_w); b.hip_w = half(l(23, 24), avg.hip_w);
    let mut cam = Camera { rot: Quat::ID, pos: v3(0., 20., 0.), tan_h, aspect, lean: [0.; 2] };
    let sv = Solver::new(b);
    let mut ys = vec![]; let mut first = None;
    let step = (rs.len() / 40).max(1);
    for r in rs.iter().step_by(step) {
        let ob = raw_obs(r, &cam, 1. / 30.);
        let s0 = sv.init(&ob, &cam);
        let (st, _) = sv.solve(&s0, &s0, &ob, &cam, &[None; 4], &Weights { image: 1.6, smooth: 0.001, depth_smooth: 0.001, iters: 20 });
        let lm = sv.landmarks(&st);
        ys.push(FOOT_LM.iter().map(|&k| lm[k].y).fold(f64::MAX, f64::min));
        if first.is_none() { first = Some(st.t); }
    }
    ys.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let t = first?;
    cam.pos = cam.pos - v3(t.x, ys[ys.len() / 4] - 0.015, t.z);
    Some((b, cam))
}

/// Remove the lean the tracker adds: rotate torso and legs about the hips, in the camera's side view.
fn unlean(w: &[V3; 33], cam: &Camera) -> [V3; 33] {
    if cam.lean == [0.; 2] { return *w; }
    let hip = (w[23] + w[24]) * 0.5;
    let q = cam.lean.map(|a| Quat::axis(V3::X, -a));
    let mut o = *w;
    for k in 0..33 { if k != 23 && k != 24 { o[k] = hip + q[(k > 24) as usize].rot(w[k] - hip); } }
    o
}
fn raw_obs(r: &Raw, cam: &Camera, dt: f64) -> Obs {
    let mut o = Obs { ray: [(0., 0.); 33], cam3: unlean(&r.w, cam), conf: [0.; 33], palm: [None; 2], dt };
    for k in 0..33 { o.ray[k] = cam.ray(r.img[k].0, r.img[k].1); o.conf[k] = conf(r.img[k]); }
    for s in 0..2 { if let Some(h) = &r.hand[s] { let (a, b) = palm_axes(h); o.palm[s] = Some((a, b, 1.)); } }
    o
}

fn write_out(sv: &Solver, st: &State, fing: &[[V3; 15]; 2], con: &[f64; 4], cf: &[f64; 33], out: &mut [f32]) {
    let mut p = Pose::default();
    st.write(&mut p);
    for s in 0..2 { for i in 0..15 { p.q[FING[s] + i] = Quat::exp(fing[s][i]); } }
    // toes flatten against the floor when the heel lifts
    let (pos, g) = p.fk(&sv.off);
    for s in 0..2 {
        let d = g[FOOT[s]].rot(V3::Z);
        let pitch = (-d.y).asin();
        let near = (1. - (pos[TOE[s]].y - 0.02) / 0.08).clamp(0., 1.);
        if pitch > 0. { p.q[TOE[s]] = Quat::axis(V3::X, -(pitch.min(0.9)) * near); }
    }
    let mut i = 0;
    let mut put = |v: f64| { out[i] = v as f32; i += 1; };
    put(p.root.x); put(p.root.y); put(p.root.z);
    for q in p.q { let q = q.norm(); put(q.x); put(q.y); put(q.z); put(q.w); }
    for c in con { put(*c); }
    const L: [usize; NB] = [23, 23, 11, 11, 0, 0, 11, 13, 15, 15, 12, 14, 16, 16, 25, 27, 27, 31, 26, 28, 28, 32];
    for j in 0..NB { put(cf[L[j]]); }
}

#[derive(Clone, Copy, Default)]
struct Foot { lock: Option<V3>, ramp: f64, prev: V3, speed: f64, still: f64 }

pub struct Live {
    pub sv: Solver, pub cam: Camera,
    f_img: [[OneEuro; 2]; 33], f_w: [[OneEuro; 3]; 33], f_palm: [[OneEuro; 6]; 2],
    hands: [HandFilter; 2],
    st: Option<State>, vel: [f64; NP], t: f64, lost: f64, feet: [Foot; 4], cf: [f64; 33],
    pub foot_lock: bool,
}
impl Live {
    pub fn new(body: Body, cam: Camera) -> Live {
        Live { sv: Solver::new(body), cam, f_img: [[OneEuro::default(); 2]; 33], f_w: [[OneEuro::default(); 3]; 33], f_palm: Default::default(), hands: [HandFilter::new(0), HandFilter::new(1)], st: None, vel: [0.; NP], t: 0., lost: 0., feet: Default::default(), cf: [0.; 33], foot_lock: true }
    }
    fn reset_filters(&mut self) { self.f_img = [[OneEuro::default(); 2]; 33]; self.f_w = [[OneEuro::default(); 3]; 33]; self.f_palm = Default::default(); self.feet = Default::default(); self.vel = [0.; NP]; }

    /// Feed one tracker frame, get one skeleton frame. False until someone has been seen.
    pub fn step(&mut self, frame: &[f32], out: &mut [f32]) -> bool {
        let r = parse(frame);
        let dt = (r.t - self.t).clamp(1e-3, 0.2);
        self.t = r.t;
        if !r.has {
            self.lost += dt;
            for c in self.cf.iter_mut() { *c = 0.; }
            let Some(st) = self.st else { return false };
            let f = [self.hands[0].step(None, 0, dt), self.hands[1].step(None, 1, dt)];
            write_out(&self.sv, &st, &f, &[0.; 4], &self.cf, out);
            return true;
        }
        if self.lost > 0.4 { self.st = None; self.reset_filters(); }
        self.lost = 0.;
        let mut ob = raw_obs(&r, &self.cam, dt);
        for k in 0..33 {
            let f = &mut self.f_img[k];
            ob.ray[k] = (f[0].step(ob.ray[k].0, dt, 2.0, 14.), f[1].step(ob.ray[k].1, dt, 2.0, 14.));
            let (f, w) = (&mut self.f_w[k], ob.cam3[k]);
            ob.cam3[k] = v3(f[0].step(w.x, dt, 2.0, 4.), f[1].step(w.y, dt, 2.0, 4.), f[2].step(w.z, dt, 1.2, 2.5));
        }
        for s in 0..2 {
            if let Some((a, b, c)) = ob.palm[s] {
                let f = &mut self.f_palm[s];
                let v = [a.x, a.y, a.z, b.x, b.y, b.z];
                let mut o = [0.; 6];
                for i in 0..6 { o[i] = f[i].step(v[i], dt, 2., 1.5); }
                ob.palm[s] = Some((v3(o[0], o[1], o[2]).norm(), v3(o[3], o[4], o[5]).norm(), c));
            } else { self.f_palm[s] = Default::default(); }
        }
        self.cf = ob.conf;

        let fresh = self.st.is_none();
        let mut prev = self.st.unwrap_or_else(|| self.sv.init(&ob, &self.cam));
        // facing flipped (someone spun, or tracking recovered the wrong way round): restart from what we see
        let mr = self.sv.measured_root(&ob, &self.cam);
        let core = ob.conf[11].min(ob.conf[12]).min(ob.conf[23]).min(ob.conf[24]);
        if !fresh && core > 0.5 && (prev.root.inv() * mr).log().len() > 1.4 { prev.root = mr; prev.spine = V3::ZERO; self.vel = [0.; NP]; }

        // motion prediction: keep moving a little the way we were moving
        let mut step = self.vel;
        for v in step.iter_mut() { *v *= dt * 0.6; }
        let pred = prev.add(&step);
        let mut con: Contacts = [None; 4];
        if self.foot_lock { for i in 0..4 { if let Some(p) = self.feet[i].lock { con[i] = Some((p, self.feet[i].ramp)); } } }
        let w = Weights { image: 1.6, smooth: 0.03, depth_smooth: 0.25, iters: if fresh { 30 } else { 4 } };
        let (st, _) = self.sv.solve_checked(&pred, &pred, &ob, &self.cam, &con, &w);
        if !fresh { let d = prev.diff(&st); for i in 0..NP { self.vel[i] = 0.7 * self.vel[i] * 0.95 + 0.3 * d[i] / dt; } }
        self.st = Some(st);

        // foot contact, judged from what the camera sees rather than from the already-locked pose
        let l = self.sv.landmarks(&st);
        let mut cv = [0.; 4];
        for (i, &k) in FOOT_LM.iter().enumerate() {
            let depth = -self.cam.to_cam(l[k]).z;
            let m = self.cam.unproject(ob.ray[k], depth);
            let f = &mut self.feet[i];
            let sp = if fresh { 1. } else { (m - f.prev).len() / dt };
            f.prev = m;
            f.speed += (1. - (-dt / 0.05).exp()) * (sp - f.speed);
            if ob.conf[k] < 0.3 { f.lock = None; f.ramp = 0.; continue; }
            match f.lock {
                None => {
                    f.ramp = 0.;
                    f.still = if f.speed < 0.28 && l[k].y < 0.055 && m.y < 0.09 { f.still + dt } else { 0. };
                    if f.still > 0.07 { f.lock = Some(v3(l[k].x, 0.015, l[k].z)); }
                }
                Some(p) => {
                    f.ramp = (f.ramp + dt / 0.12).min(1.);
                    if f.speed > 0.55 || (m - p).len() > 0.09 || m.y > 0.10 { f.lock = None; f.still = 0.; }
                    cv[i] = f.ramp;
                }
            }
        }
        let hf = |s: usize| r.hand[s].as_ref().map(|h| fingers(h, s));
        let f = [self.hands[0].step(hf(0), 0, dt), self.hands[1].step(hf(1), 1, dt)];
        write_out(&self.sv, &st, &f, &cv, &self.cf, out);
        true
    }
}

#[derive(Clone, Copy)]
pub struct TakeOpts { pub fps: f64, pub smooth: f64, pub foot_lock: bool }

/// The after-Stop pass. Reads the whole raw take, uses past AND future of every moment.
pub fn solve_take(body: Body, cam: Camera, frames: &[&[f32]], o: TakeOpts) -> Vec<f32> {
    let raw: Vec<Raw> = frames.iter().map(|f| parse(f)).collect();
    let seen: Vec<&Raw> = raw.iter().filter(|r| r.has).collect();
    if seen.len() < 3 { return vec![]; }
    let (t0, t1) = (raw[0].t, raw[raw.len() - 1].t);
    let n = ((t1 - t0) * o.fps).floor() as usize + 1;
    let ts: Vec<f64> = seen.iter().map(|r| r.t).collect();
    let time = |i: usize| t0 + i as f64 / o.fps;
    let sv = Solver::new(body);

    // 1. clean every signal with zero lag; single-frame glitches are voted out first
    let k_s = 0.4 + 1.2 * o.smooth;
    let mut obs: Vec<Obs> = (0..n).map(|_| Obs { ray: [(0., 0.); 33], cam3: [V3::ZERO; 33], conf: [0.; 33], palm: [None; 2], dt: 1. / o.fps }).collect();
    let ws3: Vec<[V3; 33]> = seen.iter().map(|r| unlean(&r.w, &cam)).collect();
    let floor_w = |c: f64| 0.004 + c;
    for k in 0..33 {
        let cs: Vec<f64> = seen.iter().map(|r| conf(r.img[k])).collect();
        let rays: Vec<(f64, f64)> = seen.iter().map(|r| cam.ray(r.img[k].0, r.img[k].1)).collect();
        let mut ch: [Vec<f64>; 5] = [rays.iter().map(|r| r.0).collect(), rays.iter().map(|r| r.1).collect(), ws3.iter().map(|w| w[k].x).collect(), ws3.iter().map(|w| w[k].y).collect(), ws3.iter().map(|w| w[k].z).collect()];
        for (c, tol) in ch.iter_mut().zip([0.03, 0.03, 0.08, 0.08, 0.15]) { despike(c, tol); }
        let ws: Vec<f64> = cs.iter().map(|&c| floor_w(c)).collect();
        for i in 0..n {
            let t = time(i);
            let f = |c: usize, s: f64| local_fit(&ts, &ch[c], &ws, t, s * k_s).0;
            obs[i].ray[k] = (f(0, 0.045), f(1, 0.045));
            obs[i].cam3[k] = v3(f(2, 0.05), f(3, 0.05), f(4, 0.09));
            obs[i].conf[k] = lerp_at(&ts, &cs, t);
        }
    }
    // hands: only bridge short gaps, never invent a gesture
    let mut fing: Vec<[[V3; 15]; 2]> = vec![[relaxed(0), relaxed(1)]; n];
    for s in 0..2 {
        let hs: Vec<(f64, [V3; 15], V3, V3)> = seen.iter().filter_map(|r| r.hand[s].as_ref().map(|h| { let (a, b) = palm_axes(h); (r.t, fingers(h, s), a, b) })).collect();
        if hs.len() < 4 { continue; }
        let ht: Vec<f64> = hs.iter().map(|h| h.0).collect();
        let one = vec![1.; hs.len()];
        let mut cols: Vec<Vec<f64>> = vec![];
        for j in 0..15 { cols.push(hs.iter().map(|h| h.1[j].x).collect()); cols.push(hs.iter().map(|h| h.1[j].y).collect()); cols.push(hs.iter().map(|h| h.1[j].z).collect()); }
        for g in [2usize, 3] { for a in 0..3 { cols.push(hs.iter().map(|h| { let v = if g == 2 { h.2 } else { h.3 }; [v.x, v.y, v.z][a] }).collect()); } }
        for c in cols.iter_mut() { despike(c, 0.35); }
        for i in 0..n {
            let t = time(i);
            let near = ht.iter().map(|x| (x - t).abs()).fold(f64::MAX, f64::min);
            let trust = (1. - (near - 0.12) / 0.25).clamp(0., 1.);
            if trust <= 0. { continue; }
            let f = |c: usize| local_fit(&ht, &cols[c], &one, t, 0.05 * k_s).0;
            for j in 0..15 { fing[i][s][j] = fing[i][s][j].lerp(v3(f(j * 3), f(j * 3 + 1), f(j * 3 + 2)), trust); }
            obs[i].palm[s] = Some((v3(f(45), f(46), f(47)).norm(), v3(f(48), f(49), f(50)).norm(), trust));
        }
    }

    // 2. first solve, feet free
    let w0 = Weights { image: 1.6, smooth: 0.02, depth_smooth: 0.10, iters: 6 };
    let mut sts: Vec<State> = Vec::with_capacity(n);
    for i in 0..n {
        let mut s0 = if i == 0 { sv.init(&obs[0], &cam) } else { sts[i - 1] };
        let mr = sv.measured_root(&obs[i], &cam);
        let core = [11, 12, 23, 24].iter().map(|&k| obs[i].conf[k]).fold(1., f64::min);
        if core > 0.5 && (s0.root.inv() * mr).log().len() > 1.4 { s0.root = mr; s0.spine = V3::ZERO; }
        let w = Weights { iters: if i == 0 { 40 } else { w0.iters }, ..w0 };
        sts.push(sv.solve_checked(&s0, &s0, &obs[i], &cam, &[None; 4], &w).0);
    }
    smooth_states(&mut sts, 1. / o.fps, 0.028 * k_s, 0.10 * k_s);

    // 3. decide when each foot is planted, using the whole step at once
    let mut con: Vec<Contacts> = vec![[None; 4]; n];
    let mut cv = vec![[0f64; 4]; n];
    if o.foot_lock {
        let lms: Vec<[V3; 33]> = sts.iter().map(|s| sv.landmarks(s)).collect();
        for (c, &k) in FOOT_LM.iter().enumerate() {
            let p: Vec<V3> = lms.iter().map(|l| l[k]).collect();
            let h = ((0.09 * o.fps).round() as usize).max(1);
            let test = |i: usize, vmax: f64, ymax: f64| {
                let (a, b) = (i.saturating_sub(h), (i + h).min(n - 1));
                let mut v = (p[b] - p[a]) * (o.fps / (b - a).max(1) as f64);
                v.z *= 0.5; // depth jitters more than it moves
                v.len() < vmax && p[i].y < ymax && obs[i].conf[k] > 0.15
            };
            // hysteresis: strict to start a plant, forgiving to keep one
            let strict: Vec<bool> = (0..n).map(|i| test(i, 0.30, 0.065)).collect();
            let mut on: Vec<bool> = (0..n).map(|i| test(i, 0.52, 0.085)).collect();
            for (a, b) in spans(&on.clone(), 0, 1) { if !strict[a..b].iter().any(|&x| x) { for v in on[a..b].iter_mut() { *v = false; } } }
            for (a, b) in spans(&on, (0.10 * o.fps) as usize, (0.10 * o.fps) as usize) {
                let m = v3(median(&mut p[a..b].iter().map(|v| v.x).collect()), 0.015, median(&mut p[a..b].iter().map(|v| v.z).collect()));
                let ramp = 0.07 * o.fps;
                for i in a..b {
                    let e = if a == 0 { 1. } else { ((i - a) as f64 + 1.) / ramp };
                    let x = if b == n { 1. } else { ((b - i) as f64) / ramp };
                    let r = e.min(x).clamp(0., 1.);
                    con[i][c] = Some((m, r * 2.)); cv[i][c] = r;
                }
            }
        }
        // 4. solve again: planted feet are now facts, the smooth first pass is the guide
        let w1 = Weights { image: 1.0, smooth: 0.25, depth_smooth: 0.25, iters: 5 };
        for i in 0..n {
            let g = sts[i];
            sts[i] = sv.solve(&g, &g, &obs[i], &cam, &con[i], &w1).0;
        }
        smooth_states(&mut sts, 1. / o.fps, 0.012 * k_s, 0.02 * k_s);
    }
    let mut out = vec![0f32; n * OUT];
    for i in 0..n { write_out(&sv, &sts[i], &fing[i], &cv[i], &obs[i].conf, &mut out[i * OUT..(i + 1) * OUT]); }
    out
}

fn lerp_at(ts: &[f64], v: &[f64], t: f64) -> f64 {
    let i = ts.partition_point(|&x| x < t);
    if i == 0 { return v[0]; }
    if i >= ts.len() { return v[ts.len() - 1]; }
    let gap = ts[i] - ts[i - 1];
    let k = (t - ts[i - 1]) / gap.max(1e-6);
    let m = v[i - 1] + (v[i] - v[i - 1]) * k;
    if gap > 0.25 { m * 0.1 } else { m }
}
fn despike(v: &mut [f64], tol: f64) {
    let c = v.to_vec();
    for i in 1..v.len().saturating_sub(1) {
        let (a, b) = (i.saturating_sub(2), (i + 3).min(c.len()));
        let m = median(&mut c[a..b].to_vec());
        if (c[i] - m).abs() > tol && (c[i - 1] - c[i + 1]).abs() < tol { v[i] = m; }
    }
}
/// Runs of `true`, closing gaps up to `gap` and dropping runs shorter than `min`.
fn spans(on: &[bool], gap: usize, min: usize) -> Vec<(usize, usize)> {
    let mut o: Vec<(usize, usize)> = vec![];
    let mut i = 0;
    while i < on.len() {
        if on[i] { let a = i; while i < on.len() && on[i] { i += 1; } match o.last_mut() { Some(l) if a - l.1 <= gap => l.1 = i, _ => o.push((a, i)) } } else { i += 1; }
    }
    o.retain(|s| s.1 - s.0 >= min);
    o
}
/// Zero-phase Gaussian smoothing in rotation space.
fn smooth_states(s: &mut [State], dt: f64, sig: f64, sig_depth: f64) {
    let src = s.to_vec();
    let n = src.len() as i64;
    let r = ((3. * sig.max(sig_depth) / dt).ceil() as i64).clamp(1, 60);
    for i in 0..n {
        let (mut acc, mut sum, mut zs, mut zw) = ([0f64; NP], 0., 0., 0.);
        // mirrored window keeps the ends from being dragged inwards
        let r = r.min(i).min(n - 1 - i);
        for j in -r..=r {
            let x = j as f64 * dt;
            let w = (-0.5 * (x / sig).powi(2)).exp();
            let wz = (-0.5 * (x / sig_depth).powi(2)).exp();
            if w < 1e-3 && wz < 1e-3 { continue; }
            let d = src[i as usize].diff(&src[(i + j) as usize]);
            for k in 0..NP { acc[k] += w * d[k]; }
            sum += w; zs += wz * d[2]; zw += wz;
        }
        for a in acc.iter_mut() { *a /= sum; }
        acc[2] = zs / zw;
        s[i as usize] = src[i as usize].add(&acc);
    }
}
