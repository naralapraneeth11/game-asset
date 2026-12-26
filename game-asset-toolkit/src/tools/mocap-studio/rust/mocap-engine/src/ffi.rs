//! Plain C interface for the browser: no bindgen, just numbers and buffers.
use crate::export::*;
use crate::math::*;
use crate::session::*;
use crate::skeleton::*;
use crate::solver::Camera;

struct Eng { body: Body, cam: Camera, live: Option<Live>, input: Vec<f32>, take: Vec<f32>, out: Vec<f32>, bytes: Vec<u8>, cal: Vec<Vec<f32>> }
static mut ENG: Option<Eng> = None;
fn e() -> &'static mut Eng {
    // single-threaded by construction: one wasm instance per thread
    unsafe {
        let p = &mut *std::ptr::addr_of_mut!(ENG);
        p.get_or_insert_with(|| Eng { body: Body::average(1.75), cam: Camera { rot: Quat::ID, pos: v3(0., 1.2, 2.8), tan_h: 0.65, aspect: 16. / 9., lean: [0.; 2] }, live: None, input: vec![0.; FRAME], take: vec![], out: vec![0.; OUT], bytes: vec![], cal: vec![] })
    }
}
#[no_mangle] pub extern "C" fn in_ptr() -> *mut f32 { e().input.as_mut_ptr() }
#[no_mangle] pub extern "C" fn out_ptr() -> *const f32 { e().out.as_ptr() }
#[no_mangle] pub extern "C" fn out_len() -> usize { e().out.len() }
#[no_mangle] pub extern "C" fn bytes_ptr() -> *const u8 { e().bytes.as_ptr() }
#[no_mangle] pub extern "C" fn bytes_len() -> usize { e().bytes.len() }
/// Reserve room for `n` floats of bulk input and return where to write them.
#[no_mangle] pub extern "C" fn take_alloc(n: usize) -> *mut f32 { e().take = vec![0.; n]; e().take.as_mut_ptr() }
#[no_mangle] pub extern "C" fn bytes_alloc(n: usize) -> *mut u8 { e().bytes = vec![0; n]; e().bytes.as_mut_ptr() }

#[no_mangle] pub extern "C" fn set_lens(hfov_deg: f64, aspect: f64) { let g = e(); g.cam.tan_h = (hfov_deg * 0.5).to_radians().tan(); g.cam.aspect = aspect; }
/// T-pose check on the frame in the input buffer: flags in the low bits, score*1000 above.
#[no_mangle] pub extern "C" fn tpose(aspect: f64) -> u32 { let (f, s) = tpose_check(&e().input, aspect); f | (((s * 1000.) as u32) << 8) }
#[no_mangle] pub extern "C" fn calib_clear() { e().cal.clear(); }
#[no_mangle] pub extern "C" fn calib_push() -> usize { let g = e(); g.cal.push(g.input.clone()); g.cal.len() }
fn profile_out(g: &mut Eng) {
    let mut v = vec![];
    g.body.to_floats(&mut v);
    let (r, p) = (g.cam.rot, g.cam.pos);
    for x in [r.x, r.y, r.z, r.w, p.x, p.y, p.z, g.cam.tan_h, g.cam.aspect, g.cam.lean[0], g.cam.lean[1]] { v.push(x as f32); }
    g.out = v;
}
#[no_mangle] pub extern "C" fn calib_finish(height: f64) -> i32 {
    let g = e();
    match calibrate(&g.cal, height, g.cam.tan_h, g.cam.aspect) { Some((b, c)) => { g.body = b; g.cam = c; g.live = None; profile_out(g); 1 } None => 0 }
}
/// Calibrate from the bulk buffer (uploaded video without a T-pose).
#[no_mangle] pub extern "C" fn calib_take(height: f64) -> i32 {
    let g = e();
    let f: Vec<Vec<f32>> = g.take.chunks_exact(FRAME).map(|c| c.to_vec()).collect();
    // a T-pose anywhere in the clip is better evidence than averages
    let good: Vec<Vec<f32>> = f.iter().filter(|x| tpose_check(x, g.cam.aspect).0 == OK_ALL).cloned().collect();
    let r = if good.len() >= 10 { calibrate(&good, height, g.cam.tan_h, g.cam.aspect) } else { None };
    let how = if r.is_some() { 2 } else { 1 };
    match r.or_else(|| calibrate_from_take(&f, height, g.cam.tan_h, g.cam.aspect)) { Some((b, c)) => { g.body = b; g.cam = c; g.live = None; profile_out(g); how } None => 0 }
}
/// Load a profile (body + camera) from the bulk buffer; result echoed to `out`.
#[no_mangle] pub extern "C" fn profile_load() {
    let g = e();
    let f = g.take.clone();
    if f.len() < BODY_N + 11 { return; }
    g.body = Body::from_floats(&f);
    let c = |i: usize| f[BODY_N + i] as f64;
    g.cam = Camera { rot: Quat { x: c(0), y: c(1), z: c(2), w: c(3) }.norm(), pos: v3(c(4), c(5), c(6)), tan_h: c(7), aspect: c(8), lean: [c(9), c(10)] };
    g.live = None;
    profile_out(g);
}
/// Refine finger proportions from hands collected with calib_push.
#[no_mangle] pub extern "C" fn calib_hands() -> i32 {
    let g = e();
    let mut hs: Vec<[V3; 21]> = vec![];
    for f in &g.cal { for s in 0..2 { let b = 200 + s * 64; if f[b] > 0.5 { let mut h = [V3::ZERO; 21]; for k in 0..21 { h[k] = v3(f[b + 1 + k * 3] as f64, -f[b + 2 + k * 3] as f64, -f[b + 3 + k * 3] as f64); } hs.push(h); } } }
    if hs.len() < 12 { return 0; }
    let r: Vec<&[V3; 21]> = hs.iter().collect();
    g.body.fingers = finger_ratios(&r, &Body::average(g.body.height));
    g.live = None; profile_out(g); 1
}
#[no_mangle] pub extern "C" fn live_reset() { e().live = None; }
#[no_mangle] pub extern "C" fn live_step(foot_lock: i32) -> i32 {
    let g = e();
    if g.out.len() != OUT { g.out = vec![0.; OUT]; }
    if g.live.is_none() { g.live = Some(Live::new(g.body, g.cam)); }
    let l = g.live.as_mut().unwrap();
    l.foot_lock = foot_lock != 0;
    l.step(&g.input, &mut g.out) as i32
}
/// Re-solve the raw take in the bulk buffer. Returns the number of solved frames.
#[no_mangle] pub extern "C" fn solve(fps: f64, smooth: f64, foot_lock: i32) -> usize {
    let g = e();
    let f: Vec<&[f32]> = g.take.chunks_exact(FRAME).collect();
    g.out = solve_take(g.body, g.cam, &f, TakeOpts { fps, smooth, foot_lock: foot_lock != 0 });
    g.out.len() / OUT
}
/// Rest offsets (52 x 3) of the current body.
#[no_mangle] pub extern "C" fn rest() { let g = e(); g.out = g.body.offsets().iter().flat_map(|v| [v.x as f32, v.y as f32, v.z as f32]).collect(); }
/// Mannequin: out = vertex count, then pos+normal+joint per vertex, then triangle indices.
#[no_mangle] pub extern "C" fn mesh() {
    let g = e();
    let m = mannequin(&g.body);
    let mut o = vec![m.pos.len() as f32];
    for i in 0..m.pos.len() { let (p, n) = (m.pos[i], m.nrm[i]); o.extend([p.x as f32, p.y as f32, p.z as f32, n.x as f32, n.y as f32, n.z as f32, m.joint[i] as f32]); }
    o.extend(m.idx.iter().map(|&i| i as f32));
    g.out = o;
}
/// Solved frames in the bulk buffer -> file bytes. kind 0 = FBX, 1 = BVH.
#[no_mangle] pub extern "C" fn export_own(fps: f64, kind: i32) {
    let g = e();
    let rig = own_rig(&g.body, &g.take, fps);
    g.bytes = if kind == 1 { bvh(&rig).into_bytes() } else { fbx(&rig, Some(&mannequin(&g.body)), "Take") };
}
/// A user's character: names (newline separated) in `bytes`, bulk = per joint [parent, t xyz, q xyzw],
/// then per frame [root xyz, q xyzw per joint].
#[no_mangle] pub extern "C" fn export_rig(nj: usize, root_joint: usize, fps: f64) {
    let g = e();
    let names: Vec<String> = String::from_utf8_lossy(&g.bytes).split('\n').map(|s| s.to_string()).collect();
    let f = |i: usize| g.take[i] as f64;
    let q = |i: usize| Quat { x: f(i), y: f(i + 1), z: f(i + 2), w: f(i + 3) }.norm();
    let mut r = Rig { names, parents: vec![], t: vec![], r: vec![], fps, root: vec![], rot: vec![], root_joint };
    for j in 0..nj { let b = j * 8; r.parents.push(f(b) as i32); r.t.push(v3(f(b + 1), f(b + 2), f(b + 3))); r.r.push(q(b + 4)); }
    let (st, sz) = (nj * 8, 3 + nj * 4);
    let mut p = st;
    while p + sz <= g.take.len() { r.root.push(v3(f(p), f(p + 1), f(p + 2))); r.rot.push((0..nj).map(|j| q(p + 3 + j * 4)).collect()); p += sz; }
    g.bytes = fbx(&r, None, "Take");
}
