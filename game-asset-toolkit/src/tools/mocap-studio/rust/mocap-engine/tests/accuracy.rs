//! Accuracy scoreboard. A virtual actor performs known moves in front of a virtual webcam, the
//! tracker's typical errors are added, and we measure how close the engine gets back to the truth.
use mocap_engine::math::*;
use mocap_engine::session::*;
use mocap_engine::skeleton::*;
use mocap_engine::solver::*;

struct Rng(u64);
impl Rng {
    fn u(&mut self) -> f64 { self.0 ^= self.0 << 13; self.0 ^= self.0 >> 7; self.0 ^= self.0 << 17; (self.0 >> 11) as f64 / (1u64 << 53) as f64 }
    fn n(&mut self) -> f64 { (-2. * self.u().max(1e-12).ln()).sqrt() * (std::f64::consts::TAU * self.u()).cos() }
}
const H: f64 = 1.78;
fn actor() -> Body { let mut b = Body::average(H); b.uarm *= 1.07; b.farm *= 0.95; b.thigh *= 1.04; b.shin *= 0.97; b.sh_w *= 1.06; b.torso *= 0.985; b.hip_w *= 0.94; b }
fn camera() -> Camera { Camera { rot: Quat::axis(V3::X, -0.12), pos: v3(0.05, 1.25, 2.9), tan_h: (33f64).to_radians().tan(), aspect: 16. / 9., lean: [0.; 2] } }

/// Place the leg so the ankle hits a target (truth generator, independent of the solver).
fn leg_ik(s: &mut State, b: &Body, k: usize, ankle: V3, foot_pitch: f64) {
    let hip = s.t + s.root.rot(v3(if k == 0 { 0.5 } else { -0.5 } * b.hip_w, 0., 0.));
    let d = s.root.inv().rot(ankle - hip);
    let l = d.len().min(b.thigh + b.shin - 1e-4);
    let kn = std::f64::consts::PI - ((b.thigh.powi(2) + b.shin.powi(2) - l * l) / (2. * b.thigh * b.shin)).clamp(-1., 1.).acos();
    let a = ((b.thigh.powi(2) + l * l - b.shin.powi(2)) / (2. * b.thigh * l)).clamp(-1., 1.).acos();
    let aim = Quat::between(v3(0., -1., 0.), d);
    s.hip[k] = aim * Quat::axis(V3::X, -a);
    s.knee[k] = kn;
    let g = s.root * s.hip[k] * Quat::axis(V3::X, kn);
    let want = s.root * Quat::axis(V3::X, foot_pitch);
    let e = (g.inv() * want).euler_xyz();
    s.ankle[k] = [e.x, 0.];
}
fn arms_down(s: &mut State) { for k in 0..2 { let x = if k == 0 { 1. } else { -1. }; s.arm[k] = Quat::axis(V3::Z, -x * 1.3); s.elbow[k] = 0.25; } }

fn truth(name: &str, t: f64, b: &Body) -> State {
    let mut s = State::default();
    let hh = b.hip_height();
    let tau = std::f64::consts::TAU;
    s.t = v3(0., hh - 0.02, 0.);
    match name {
        "tpose" => { s.t.y = hh - 0.004; for k in 0..2 { leg_ik(&mut s, b, k, v3(if k == 0 { 0.1 } else { -0.1 }, b.ankle_h, 0.), 0.); s.elbow[k] = 0.03; } }
        "squat" => {
            let d = 0.5 - 0.5 * (t * tau / 2.4).cos();
            arms_down(&mut s);
            for k in 0..2 { let x = if k == 0 { 1. } else { -1. }; s.arm[k] = Quat::axis(V3::Y, -x * 1.45 * d) * Quat::axis(V3::Z, -x * 1.3 * (1. - d)); }
            s.t = v3(0., hh - 0.03 - 0.38 * d, -0.16 * d);
            s.spine = v3(0.5 * d, 0., 0.);
            for k in 0..2 { leg_ik(&mut s, b, k, v3(if k == 0 { 0.15 } else { -0.15 }, b.ankle_h, 0.), 0.); }
        }
        "walk" => {
            // walk side to side across the frame, three-quarter to camera
            let per = 1.1; let v = 0.9; let dirn = 0.9f64;
            s.root = Quat::axis(V3::Y, dirn);
            let fwd = s.root.rot(V3::Z); let side = s.root.rot(V3::X);
            let x0 = fwd * (-1.0) + v3(0., 0., -0.2);
            arms_down(&mut s);
            let ph = t / per;
            s.t = x0 + fwd * (v * t) + v3(0., hh - 0.035 + 0.015 * (2. * tau * ph).cos(), 0.);
            for k in 0..2 {
                let p = ph + if k == 0 { 0. } else { 0.5 };
                let (c, f) = (p.floor(), p.fract());
                let stride = v * per;
                // planted for 60% of the cycle, then swing
                let base = (c - if k == 0 { 0. } else { 0.5 }) * stride + 0.3 * stride;
                let (along, y, pitch) = if f < 0.6 { (base, 0., 0.) } else { let u = (f - 0.6) / 0.4; let e = u * u * (3. - 2. * u); (base + stride * e, 0.11 * (std::f64::consts::PI * u).sin(), 0.5 * (tau * u).sin()) };
                let a = x0 + fwd * along + side * (if k == 0 { 0.09 } else { -0.09 }) + v3(0., b.ankle_h + y, 0.);
                leg_ik(&mut s, b, k, a, pitch);
                let x = if k == 0 { 1. } else { -1. };
                let sw = 0.45 * (tau * (ph + if k == 0 { 0.5 } else { 0. })).cos();
                s.arm[k] = Quat::axis(V3::X, -sw) * Quat::axis(V3::Z, -x * 1.35);
                s.elbow[k] = 0.4 + 0.2 * sw;
            }
        }
        "punch" => {
            arms_down(&mut s);
            s.root = Quat::axis(V3::Y, 0.35);
            for k in 0..2 {
                leg_ik(&mut s, b, k, v3(if k == 0 { 0.2 } else { -0.2 }, b.ankle_h, if k == 0 { 0.12 } else { -0.12 }), 0.);
                let x = if k == 0 { 1. } else { -1. };
                let u = (t * 1.2 + 0.5 * k as f64).fract();
                let e = if u < 0.35 { (std::f64::consts::PI * u / 0.35).sin().powi(2) } else { 0. };
                s.arm[k] = Quat::axis(V3::Y, -x * (0.5 + 0.9 * e)) * Quat::axis(V3::Z, -x * (1.0 * (1. - e) + 0.05));
                s.elbow[k] = 2.1 * (1. - e) + 0.15;
            }
            s.spine = v3(0.08, 0.2 * (t * 1.2 * tau).sin(), 0.);
        }
        "wave" => {
            arms_down(&mut s);
            s.arm[1] = Quat::axis(V3::Z, -0.9) * Quat::axis(V3::X, -1.4);
            s.elbow[1] = 1.0 + 0.5 * (t * tau * 1.4).sin();
            s.head = v3(0.1, 0.3 * (t * 1.5).sin(), 0.1);
            for k in 0..2 { leg_ik(&mut s, b, k, v3(if k == 0 { 0.1 } else { -0.1 }, b.ankle_h, 0.), 0.); }
        }
        _ => unreachable!(),
    }
    s
}

struct Noise { slow: Vec<f64> }
/// Turn the truth into what a webcam tracker would report.
fn observe(sv: &Solver, cam: &Camera, s: &State, t: f64, dt: f64, r: &mut Rng, ns: &mut Noise, hide_arm: bool) -> Vec<f32> {
    let l = sv.landmarks(s);
    let mut f = vec![0f32; FRAME];
    f[0] = t as f32; f[1] = 1.;
    let hip = (l[23] + l[24]) * 0.5;
    let k = (-dt / 0.15f64).exp();
    for i in 0..ns.slow.len() { ns.slow[i] = ns.slow[i] * k + r.n() * (1. - k * k).sqrt(); }
    for i in 0..33 {
        let p = if sv.body.landmark(i).is_some() { l[i] } else { l[0] };
        let mut vis = 0.96;
        let q = cam.project(p);
        let mut ix = q.0 / (2. * cam.tan_h) + 0.5; let mut iy = -q.1 * cam.aspect / (2. * cam.tan_h) + 0.5;
        ix += (0.0045 * ns.slow[i * 5] + 0.0018 * r.n()) / cam.aspect; iy += 0.0045 * ns.slow[i * 5 + 1] + 0.0018 * r.n();
        let c = cam.rot.inv().rot(p - hip);
        let mut w = v3(c.x * 0.94 + 0.014 * ns.slow[i * 5 + 2] + 0.004 * r.n(), c.y * 0.94 + 0.014 * ns.slow[i * 5 + 3] + 0.004 * r.n(), c.z * 0.85 + 0.05 * ns.slow[i * 5 + 4] + 0.015 * r.n());
        if hide_arm && [13, 15, 17, 19].contains(&i) { vis = 0.1; w = w + v3(r.n(), r.n(), r.n()) * 0.15; ix += r.n() * 0.05; iy += r.n() * 0.05; }
        f[2 + i * 3] = ix as f32; f[3 + i * 3] = iy as f32; f[4 + i * 3] = vis;
        f[101 + i * 3] = w.x as f32; f[102 + i * 3] = -w.y as f32; f[103 + i * 3] = -w.z as f32;
    }
    f
}
fn record(name: &str, secs: f64, hide: Option<(f64, f64)>, seed: u64) -> (Vec<Vec<f32>>, Vec<State>) {
    let (sv, cam) = (Solver::new(actor()), camera());
    let mut r = Rng(seed * 7919 + 17); for _ in 0..20 { r.u(); }
    let mut ns = Noise { slow: (0..165).map(|_| r.n()).collect() };
    let dt = 1. / 30.;
    let mut fs = vec![]; let mut ts = vec![];
    for i in 0..(secs / dt) as usize { let t = i as f64 * dt; let s = truth(name, t, &sv.body); fs.push(observe(&sv, &cam, &s, t, dt, &mut r, &mut ns, hide.map_or(false, |h| t > h.0 && t < h.1))); ts.push(s); }
    (fs, ts)
}
fn unpack(o: &[f32]) -> Pose { let g = |i: usize| o[i] as f64; let mut p = Pose::default(); p.root = v3(g(0), g(1), g(2)); for j in 0..NJ { let b = 3 + j * 4; p.q[j] = Quat { x: g(b), y: g(b + 1), z: g(b + 2), w: g(b + 3) }.norm(); } p }

#[derive(Default, Debug, Clone, Copy)]
struct Score { pos: f64, ang: f64, slide: f64, jit: f64 }
/// pos cm (hip-relative), ang deg (elbows+knees), slide cm/s of planted feet, jitter m/s^2 above truth
fn score(poses: &[([V3; NJ], Option<[f64; 4]>)], tr: &[State], sv: &Solver) -> Score {
    let mut s = Score::default();
    let dt = 1. / 30.; let n = poses.len().min(tr.len());
    let tp: Vec<[V3; NJ]> = tr.iter().map(|t| { let mut p = Pose::default(); t.write(&mut p); p.fk(&sv.off).0 }).collect();
    let js = [5, 7, 8, 9, 11, 12, 13, 14, 15, 16, 18, 19, 20];
    let (mut c, mut sl, mut sn) = (0., 0., 0.);
    let ang = |p: &[V3; NJ], a: usize| { let (x, y, z) = (p[a], p[a + 1], p[a + 2]); (y - x).norm().dot((z - y).norm()).clamp(-1., 1.).acos().to_degrees() };
    for i in 5..n - 5 {
        for &j in &js { s.pos += ((poses[i].0[j] - poses[i].0[0]) - (tp[i][j] - tp[i][0])).len() * 100. / js.len() as f64; }
        for a in [7, 11, 14, 18] { s.ang += (ang(&poses[i].0, a) - ang(&tp[i], a)).abs() / 4.; }
        for &j in &js { let ac = |p: &dyn Fn(usize) -> V3| (p(i + 1) + p(i - 1) - p(i) * 2.) * (1. / dt / dt); let e = ac(&|q| poses[q].0[j]) - ac(&|q| tp[q][j]); s.jit += e.len() / js.len() as f64; }
        for j in [16, 20] { if (tp[i + 1][j] - tp[i - 1][j]).len() < 1e-3 && (tp[(i + 4).min(n - 1)][j] - tp[i - 4][j]).len() < 1e-3 { sl += (poses[i + 1].0[j] - poses[i - 1].0[j]).len() / (2. * dt) * 100.; sn += 1.; } }
        c += 1.;
    }
    Score { pos: s.pos / c, ang: s.ang / c, slide: sl / f64::max(sn, 1.), jit: s.jit / c }
}
fn raw_points(f: &[f32], cam: &Camera) -> [V3; NJ] {
    let g = |k: usize| cam.rot.rot(v3(f[101 + k * 3] as f64, -f[102 + k * 3] as f64, -f[103 + k * 3] as f64));
    let mut p = [V3::ZERO; NJ];
    for (j, k) in [(7, 11), (8, 13), (9, 15), (11, 12), (12, 14), (13, 16), (14, 23), (15, 25), (16, 27), (18, 24), (19, 26), (20, 28)] { p[j] = g(k); }
    p[5] = (g(7) + g(8)) * 0.5 + v3(0., -0.07, 0.);
    p[0] = (g(23) + g(24)) * 0.5; p
}

#[test]
fn scoreboard() {
    let sv_t = Solver::new(actor());
    let (cal, _) = record("tpose", 2.0, None, 3);
    let (flags, sc) = tpose_check(&cal[10], 16. / 9.);
    assert_eq!(flags, OK_ALL, "T-pose recognised, score {sc}");
    let ct = camera(); let mut ok = true;
    let (body, cam) = calibrate(&cal, H, ct.tan_h, ct.aspect).unwrap();
    let a = actor();
    println!("\nbone lengths (cm)      true  measured  average-person guess");
    let g = Body::average(H);
    let mut worst = 0f64;
    for (n, t, m, av) in [("upper arm", a.uarm, body.uarm, g.uarm), ("forearm", a.farm, body.farm, g.farm), ("thigh", a.thigh, body.thigh, g.thigh), ("shin", a.shin, body.shin, g.shin), ("shoulders", a.sh_w, body.sh_w, g.sh_w), ("torso", a.torso, body.torso, g.torso)] {
        println!("  {n:<18} {:6.1} {:8.1} {:10.1}", t * 100., m * 100., av * 100.); worst = worst.max((t - m).abs());
    }
    println!("  camera tilt true {:.1} deg, measured {:.1}; height {:.2} m vs {:.2}", ct.rot.log().x.to_degrees(), cam.rot.log().x.to_degrees(), ct.pos.y, cam.pos.y);
    assert!(worst < 0.03);
    println!("\nmove     pass            pos(cm)  angle(deg)  foot slide(cm/s)  jitter(m/s2)");
    for (name, secs, hide) in [("wave", 5., None), ("squat", 5., None), ("walk", 2.4, None), ("punch", 5., None), ("squat", 5., Some((2.0, 2.6)))] {
        let mut tot = [Score::default(); 4];
        for seed in 1..=3 {
            let (fs, tr) = record(name, secs, hide, seed);
            let raw: Vec<_> = fs.iter().map(|f| (raw_points(f, &cam), None)).collect();
            let mut res = vec![score(&raw, &tr, &sv_t)];
            let mut live = Live::new(body, cam);
            let mut out = vec![0f32; OUT];
            let t0 = std::time::Instant::now();
            let lv: Vec<_> = fs.iter().map(|f| { live.step(f, &mut out); (unpack(&out).fk(&live.sv.off).0, None) }).collect();
            let ms = t0.elapsed().as_secs_f64() * 1000. / fs.len() as f64;
            res.push(score(&lv, &tr, &sv_t));
            let refs: Vec<&[f32]> = fs.iter().map(|f| &f[..]).collect();
            for fl in [false, true] {
                let o = solve_take(body, cam, &refs, TakeOpts { fps: 30., smooth: 0.5, foot_lock: fl });
                let v: Vec<_> = o.chunks(OUT).map(|c| (unpack(c).fk(&live.sv.off).0, None)).collect();
                res.push(score(&v, &tr, &sv_t));
            }
            if seed == 1 && name == "wave" { println!("         (live solve {ms:.2} ms/frame native)"); }
            for i in 0..4 { tot[i].pos += res[i].pos / 3.; tot[i].ang += res[i].ang / 3.; tot[i].slide += res[i].slide / 3.; tot[i].jit += res[i].jit / 3.; }
        }
        let nm = if hide.is_some() { "hidden" } else { name };
        for (p, s) in ["raw dots", "live", "final, no lock", "final"].iter().zip(tot) { println!("{nm:<8} {p:<15} {:6.1} {:10.1} {:14.1} {:15.1}", s.pos, s.ang, s.slide, s.jit); }
        ok &= tot[3].pos < tot[0].pos && tot[3].jit < tot[0].jit * 0.3 && tot[3].slide < 9.;
    }
    assert!(ok, "final pass must clearly beat raw tracking on every move");
}

#[test]
#[ignore]
fn diagnose() {
    let ct = camera(); let (cal, _) = record("tpose", 2.0, None, 3);
    let (body, cam) = calibrate(&cal, H, ct.tan_h, ct.aspect).unwrap();
    let svt = Solver::new(actor()); let sv = Solver::new(body);
    for m in ["wave", "punch"] {
        let (fs, tr) = record(m, 5., None, 1);
        let refs: Vec<&[f32]> = fs.iter().map(|f| &f[..]).collect();
        let o = solve_take(body, cam, &refs, TakeOpts { fps: 30., smooth: 0.5, foot_lock: true });
        println!("{m}");
        for j in 0..NB {
            let (mut e, mut ab, mut n) = (V3::ZERO, 0., 0.);
            for (i, c) in o.chunks(OUT).enumerate() { if i >= tr.len() { break; }
                let mut p = Pose::default(); tr[i].write(&mut p); let t = p.fk(&svt.off).0; let q = unpack(c).fk(&sv.off).0;
                let d = (q[j] - q[0]) - (t[j] - t[0]); e += d; ab += d.len(); n += 1.; }
            println!("  {:<14} mean err {:5.1} cm  bias x{:5.1} y{:5.1} z{:5.1}", name(j), ab / n * 100., e.x / n * 100., e.y / n * 100., e.z / n * 100.);
        }
    }
}

/// Writes sample exports for checking in Blender: cargo test --release write_samples -- --ignored
#[test]
#[ignore]
fn write_samples() {
    use mocap_engine::export::*;
    let ct = camera(); let (cal, _) = record("tpose", 2.0, None, 3);
    let (body, cam) = calibrate(&cal, H, ct.tan_h, ct.aspect).unwrap();
    std::fs::create_dir_all("target/samples").unwrap();
    for m in ["walk", "squat", "punch"] {
        let (fs, _) = record(m, if m == "walk" { 2.4 } else { 4. }, None, 1);
        let refs: Vec<&[f32]> = fs.iter().map(|f| &f[..]).collect();
        let o = solve_take(body, cam, &refs, TakeOpts { fps: 30., smooth: 0.5, foot_lock: true });
        let rig = own_rig(&body, &o, 30.);
        std::fs::write(format!("target/samples/{m}.fbx"), fbx(&rig, Some(&mannequin(&body)), "Take")).unwrap();
        std::fs::write(format!("target/samples/{m}.bvh"), bvh(&rig)).unwrap();
        // joint positions, so the importer can be compared number for number
        let sv = Solver::new(body); let mut s = String::new();
        for c in o.chunks(OUT) { let p = unpack(c).fk(&sv.off).0; for v in p { s += &format!("{} {} {} ", v.x, v.y, v.z); } s.push('\n'); }
        std::fs::write(format!("target/samples/{m}.txt"), s).unwrap();
    }
}
