//! Export: a mannequin body, binary FBX 7.4 and BVH.
use crate::math::*;
use crate::session::OUT;
use crate::skeleton::*;

/// Any skeleton + animation (ours, or a user's own character).
pub struct Rig {
    pub names: Vec<String>, pub parents: Vec<i32>,
    pub t: Vec<V3>, pub r: Vec<Quat>,                // rest local transform, metres
    pub fps: f64, pub root: Vec<V3>, pub rot: Vec<Vec<Quat>>, // [frame][joint] local rotation
    pub root_joint: usize,
}
pub struct Mesh { pub pos: Vec<V3>, pub nrm: Vec<V3>, pub idx: Vec<u32>, pub joint: Vec<usize> }

pub fn own_rig(b: &Body, frames: &[f32], fps: f64) -> Rig {
    let off = b.offsets();
    let mut r = Rig { names: (0..NJ).map(name).collect(), parents: (0..NJ).map(|j| if j == 0 { -1 } else { parent(j) as i32 }).collect(), t: off.to_vec(), r: vec![Quat::ID; NJ], fps, root: vec![], rot: vec![], root_joint: 0 };
    for c in frames.chunks_exact(OUT) {
        r.root.push(v3(c[0] as f64, c[1] as f64, c[2] as f64));
        r.rot.push((0..NJ).map(|j| { let i = 3 + j * 4; Quat { x: c[i] as f64, y: c[i + 1] as f64, z: c[i + 2] as f64, w: c[i + 3] as f64 }.norm() }).collect());
    }
    r
}

/// Rounded, tapered limb segments sized to the measured body. One bone per vertex.
pub fn mannequin(b: &Body) -> Mesh {
    let mut m = Mesh { pos: vec![], nrm: vec![], idx: vec![], joint: vec![] };
    let (p, _) = Pose { root: b.offsets()[0], q: [Quat::ID; NJ] }.fk(&b.offsets());
    let h = b.height / 1.75;
    // a -> c capsule, radii ra/rc, squashed by (wide, deep)
    let mut limb = |j: usize, a: V3, c: V3, ra: f64, rc: f64, flat: (f64, f64)| {
        const S: usize = 14; const K: usize = 4;
        let ax = (c - a).norm();
        let u = if ax.z.abs() < 0.8 { ax.cross(V3::Z).norm() } else { V3::X };
        let w = u.cross(ax).norm();
        let base = m.pos.len() as u32;
        let mut rings: Vec<(V3, f64, f64)> = vec![];
        for i in 0..=K { let t = -std::f64::consts::FRAC_PI_2 * (1. - i as f64 / K as f64); rings.push((a + ax * (ra * t.sin()), ra * t.cos(), t.sin())); }
        for i in 0..=K { let t = std::f64::consts::FRAC_PI_2 * i as f64 / K as f64; rings.push((c + ax * (rc * t.sin()), rc * t.cos(), t.sin())); }
        for (o, r, ny) in &rings { for s in 0..S {
            let (sn, cs) = (s as f64 / S as f64 * std::f64::consts::TAU).sin_cos();
            m.pos.push(*o + u * (cs * r * flat.0) + w * (sn * r * flat.1));
            let k = (1. - ny * ny).max(0.).sqrt();
            m.nrm.push((u * (cs * k / flat.0) + w * (sn * k / flat.1) + ax * *ny).norm());
            m.joint.push(j);
        } }
        for i in 0..rings.len() as u32 - 1 { for s in 0..S as u32 {
            let (q, n) = (S as u32, (s + 1) % S as u32);
            let (a, b, c, d) = (base + i * q + s, base + i * q + n, base + (i + 1) * q + s, base + (i + 1) * q + n);
            m.idx.extend_from_slice(&[a, c, b, b, c, d]);
        } }
    };
    let up = |d: f64| v3(0., d * h, 0.);
    limb(HIPS, p[HIPS] + v3(-0.06 * h, 0.0, 0.), p[HIPS] + v3(0.06 * h, 0.0, 0.), 0.095 * h, 0.095 * h, (1., 1.));
    limb(SPINE, p[SPINE] + up(0.0), p[SPINE1], 0.105 * h, 0.105 * h, (1.12, 0.82));
    limb(SPINE1, p[SPINE1] + up(0.01), p[SPINE2], 0.108 * h, 0.12 * h, (1.15, 0.80));
    limb(SPINE2, p[SPINE2] + up(0.015), p[SPINE2] + up(0.095), 0.125 * h, 0.105 * h, (1.22, 0.80));
    limb(NECK, p[NECK], p[HEAD], 0.050 * h, 0.048 * h, (1., 1.));
    limb(HEAD, p[HEAD] + v3(0., 0.045 * h, 0.018 * h), p[HEAD] + v3(0., 0.115 * h, 0.008 * h), 0.068 * h, 0.085 * h, (0.9, 1.05));
    limb(HEAD, p[HEAD] + v3(0., 0.055 * h, 0.085 * h), p[HEAD] + v3(0., 0.078 * h, 0.082 * h), 0.013 * h, 0.009 * h, (1., 1.)); // nose: shows facing
    for s in 0..2 {
        limb(CLAV[s], p[CLAV[s]].lerp(p[ARM[s]], 0.35), p[ARM[s]], 0.05 * h, 0.062 * h, (1., 1.));
        limb(ARM[s], p[ARM[s]].lerp(p[FORE[s]], 0.12), p[FORE[s]], 0.052 * h, 0.040 * h, (1., 1.));
        limb(FORE[s], p[FORE[s]].lerp(p[HAND[s]], 0.04), p[HAND[s]], 0.042 * h, 0.028 * h, (1., 1.));
        let kn = p[HAND[s]].lerp((p[FING[s] + 6] + p[FING[s] + 9]) * 0.5, 0.88);
        limb(HAND[s], p[HAND[s]].lerp(kn, 0.3), kn, 0.030 * h, 0.036 * h, (0.42, 1.0));
        for f in 0..5 { for i in 0..3 {
            let j = FING[s] + f * 3 + i;
            let e = if i < 2 { p[j + 1] } else { p[j] + finger_dir(s, f) * (b.fingers[f][2] * b.hand * 0.8) };
            let r = [0.0105, 0.0088, 0.0088, 0.0083, 0.0073][f] * h * (1. - 0.12 * i as f64);
            limb(j, p[j], e, r, r * 0.92, (1., 1.));
        } }
        limb(UPLEG[s], p[UPLEG[s]].lerp(p[LEG[s]], 0.10), p[LEG[s]], 0.082 * h, 0.054 * h, (1., 1.));
        limb(LEG[s], p[LEG[s]].lerp(p[FOOT[s]], 0.04), p[FOOT[s]], 0.055 * h, 0.035 * h, (1., 1.));
        let heel = p[FOOT[s]] + b.heel();
        limb(FOOT[s], v3(heel.x, 0.034 * h, heel.z + 0.03), v3(p[TOE[s]].x, 0.030 * h, p[TOE[s]].z), 0.034 * h, 0.030 * h, (1.15, 1.));
        limb(TOE[s], v3(p[TOE[s]].x, 0.026 * h, p[TOE[s]].z + 0.01), v3(p[TOE[s]].x, 0.022 * h, p[TOE[s]].z + 0.30 * b.foot), 0.026 * h, 0.022 * h, (1.6, 1.));
    }
    m
}

// ---------------------------------------------------------------- FBX

enum P<'a> { I(i32), L(i64), D(f64), S(&'a str), N(String), R(&'a [u8]), AD(Vec<f64>), AF(Vec<f32>), AI(Vec<i32>), AL(Vec<i64>) }
struct Node { name: String, props: Vec<u8>, np: u32, kids: Vec<Node> }
fn node(name: &str, props: Vec<P>, kids: Vec<Node>) -> Node {
    let mut b = vec![];
    let np = props.len() as u32;
    let arr = |b: &mut Vec<u8>, t: u8, n: usize, size: usize| { b.push(t); for v in [n as u32, 0, (n * size) as u32] { b.extend(v.to_le_bytes()); } };
    for p in props {
        match p {
            P::I(v) => { b.push(b'I'); b.extend(v.to_le_bytes()) }
            P::L(v) => { b.push(b'L'); b.extend(v.to_le_bytes()) }
            P::D(v) => { b.push(b'D'); b.extend(v.to_le_bytes()) }
            P::S(s) => { b.push(b'S'); b.extend((s.len() as u32).to_le_bytes()); b.extend(s.as_bytes()) }
            P::N(s) => { b.push(b'S'); b.extend((s.len() as u32).to_le_bytes()); b.extend(s.as_bytes()) }
            P::R(s) => { b.push(b'R'); b.extend((s.len() as u32).to_le_bytes()); b.extend(s) }
            P::AD(v) => { arr(&mut b, b'd', v.len(), 8); for x in v { b.extend(x.to_le_bytes()) } }
            P::AF(v) => { arr(&mut b, b'f', v.len(), 4); for x in v { b.extend(x.to_le_bytes()) } }
            P::AI(v) => { arr(&mut b, b'i', v.len(), 4); for x in v { b.extend(x.to_le_bytes()) } }
            P::AL(v) => { arr(&mut b, b'l', v.len(), 8); for x in v { b.extend(x.to_le_bytes()) } }
        }
    }
    Node { name: name.into(), props: b, np, kids }
}
fn write_node(n: &Node, o: &mut Vec<u8>) {
    let at = o.len();
    o.extend([0u8; 4]); o.extend(n.np.to_le_bytes()); o.extend((n.props.len() as u32).to_le_bytes());
    o.push(n.name.len() as u8); o.extend(n.name.as_bytes()); o.extend(&n.props);
    if !n.kids.is_empty() || n.np == 0 { for k in &n.kids { write_node(k, o); } o.extend([0u8; 13]); }
    let end = (o.len() as u32).to_le_bytes();
    o[at..at + 4].copy_from_slice(&end);
}
fn p70(v: Vec<Node>) -> Node { node("Properties70", vec![], v) }
fn pr<'a>(n: &'a str, t: &'a str, l: &'a str, f: &'a str, mut v: Vec<P<'a>>) -> Node { let mut a = vec![P::S(n), P::S(t), P::S(l), P::S(f)]; a.append(&mut v); node("P", a, vec![]) }
fn i(n: &str, v: i32) -> Node { node(n, vec![P::I(v)], vec![]) }
fn st(n: &str, v: &str) -> Node { node(n, vec![P::S(v)], vec![]) }
fn cls(n: &str, c: &str) -> String { format!("{n}\u{0}\u{1}{c}") }
const KT: f64 = 46186158000.;

fn mat(t: V3, q: Quat) -> Vec<f64> {
    let (a, b, c) = (q.rot(V3::X), q.rot(V3::Y), q.rot(V3::Z));
    vec![a.x, a.y, a.z, 0., b.x, b.y, b.z, 0., c.x, c.y, c.z, 0., t.x, t.y, t.z, 1.]
}

pub fn fbx(rig: &Rig, mesh: Option<&Mesh>, clip: &str) -> Vec<u8> {
    let nj = rig.names.len();
    let nf = rig.rot.len();
    let cm = 100.;
    let deg = |v: V3| v3(v.x.to_degrees(), v.y.to_degrees(), v.z.to_degrees());
    let jid = |j: usize| 1_000_000 + j as i64;
    let aid = |j: usize| 2_000_000 + j as i64;
    let (geo, mdl, skin, matl, stack, layer) = (3_000_001i64, 3_000_002, 3_000_003, 3_000_004, 4_000_001, 4_000_002);
    let dur = ((nf.max(1) - 1) as f64 / rig.fps * KT).round() as i64;
    let mut glob: Vec<(V3, Quat)> = vec![];
    for j in 0..nj { let g = if rig.parents[j] < 0 { (rig.t[j], rig.r[j]) } else { let (pt, pq) = glob[rig.parents[j] as usize]; (pt + pq.rot(rig.t[j]), pq * rig.r[j]) }; glob.push(g); }

    let mut obj = vec![];
    let mut con: Vec<Node> = vec![];
    let mut oo = |a: i64, b: i64| con.push(node("C", vec![P::S("OO"), P::L(a), P::L(b)], vec![]));
    let vec3 = |n: &'static str, v: V3| pr(n, n, "", "A", vec![P::D(v.x), P::D(v.y), P::D(v.z)]);
    for j in 0..nj {
        obj.push(node("NodeAttribute", vec![P::L(aid(j)), P::N(cls(&rig.names[j], "NodeAttribute")), P::S("LimbNode")], vec![st("TypeFlags", "Skeleton"), p70(vec![pr("Size", "double", "Number", "", vec![P::D(3.)])])]));
        obj.push(node("Model", vec![P::L(jid(j)), P::N(cls(&rig.names[j], "Model")), P::S("LimbNode")], vec![i("Version", 232), p70(vec![
            pr("RotationActive", "bool", "", "", vec![P::I(1)]), pr("InheritType", "enum", "", "", vec![P::I(1)]), pr("DefaultAttributeIndex", "int", "Integer", "", vec![P::I(0)]),
            vec3("Lcl Translation", rig.t[j] * cm), vec3("Lcl Rotation", deg(rig.r[j].euler_xyz())), vec3("Lcl Scaling", v3(1., 1., 1.))]),
            st("Culling", "CullingOff")]));
        oo(aid(j), jid(j));
        oo(jid(j), if rig.parents[j] < 0 { 0 } else { jid(rig.parents[j] as usize) });
    }
    let mut counts = vec![("GlobalSettings", 1), ("NodeAttribute", nj), ("Model", nj + mesh.is_some() as usize), ("AnimationStack", 1), ("AnimationLayer", 1)];
    if let Some(m) = mesh {
        let tri: Vec<i32> = m.idx.chunks(3).flat_map(|t| [t[0] as i32, t[1] as i32, -(t[2] as i32) - 1]).collect();
        obj.push(node("Geometry", vec![P::L(geo), P::N(cls("Mannequin", "Geometry")), P::S("Mesh")], vec![
            node("Vertices", vec![P::AD(m.pos.iter().flat_map(|p| [p.x * cm, p.y * cm, p.z * cm]).collect())], vec![]),
            node("PolygonVertexIndex", vec![P::AI(tri)], vec![]), i("GeometryVersion", 124),
            node("LayerElementNormal", vec![P::I(0)], vec![i("Version", 101), st("Name", ""), st("MappingInformationType", "ByPolygonVertex"), st("ReferenceInformationType", "Direct"),
                node("Normals", vec![P::AD(m.idx.iter().flat_map(|&k| { let n = m.nrm[k as usize]; [n.x, n.y, n.z] }).collect())], vec![])]),
            node("LayerElementMaterial", vec![P::I(0)], vec![i("Version", 101), st("Name", ""), st("MappingInformationType", "AllSame"), st("ReferenceInformationType", "IndexToDirect"), node("Materials", vec![P::AI(vec![0])], vec![])]),
            node("Layer", vec![P::I(0)], vec![i("Version", 100),
                node("LayerElement", vec![], vec![st("Type", "LayerElementNormal"), i("TypedIndex", 0)]),
                node("LayerElement", vec![], vec![st("Type", "LayerElementMaterial"), i("TypedIndex", 0)])])]));
        obj.push(node("Model", vec![P::L(mdl), P::N(cls("Mannequin", "Model")), P::S("Mesh")], vec![i("Version", 232), p70(vec![pr("InheritType", "enum", "", "", vec![P::I(1)]), pr("DefaultAttributeIndex", "int", "Integer", "", vec![P::I(0)])]), st("Culling", "CullingOff")]));
        obj.push(node("Material", vec![P::L(matl), P::N(cls("Mannequin", "Material")), P::S("")], vec![i("Version", 102), st("ShadingModel", "lambert"), i("MultiLayer", 0), p70(vec![pr("DiffuseColor", "Color", "", "A", vec![P::D(0.72), P::D(0.74), P::D(0.78)])])]));
        obj.push(node("Deformer", vec![P::L(skin), P::N(cls("Mannequin", "Deformer")), P::S("Skin")], vec![i("Version", 101), node("Link_DeformAcuracy", vec![P::D(50.)], vec![])]));
        oo(geo, mdl); oo(mdl, 0); oo(matl, mdl); oo(skin, geo);
        let mut nc = 1;
        let mut poses = vec![node("PoseNode", vec![], vec![node("Node", vec![P::L(mdl)], vec![]), node("Matrix", vec![P::AD(mat(V3::ZERO, Quat::ID))], vec![])])];
        for j in 0..nj {
            let (t, q) = glob[j];
            poses.push(node("PoseNode", vec![], vec![node("Node", vec![P::L(jid(j))], vec![]), node("Matrix", vec![P::AD(mat(t * cm, q))], vec![])]));
            let vs: Vec<i32> = (0..m.pos.len()).filter(|&v| m.joint[v] == j).map(|v| v as i32).collect();
            if vs.is_empty() { continue; }
            nc += 1;
            let id = 5_000_000 + j as i64;
            let n = vs.len();
            obj.push(node("Deformer", vec![P::L(id), P::N(cls(&rig.names[j], "SubDeformer")), P::S("Cluster")], vec![i("Version", 100), node("UserData", vec![P::S(""), P::S("")], vec![]),
                node("Indexes", vec![P::AI(vs)], vec![]), node("Weights", vec![P::AD(vec![1.; n])], vec![]),
                node("Transform", vec![P::AD(mat(q.inv().rot(t * -cm), q.inv()))], vec![]), node("TransformLink", vec![P::AD(mat(t * cm, q))], vec![])]));
            oo(id, skin); oo(jid(j), id);
        }
        obj.push(node("Pose", vec![P::L(3_000_005), P::N(cls("Bind", "Pose")), P::S("BindPose")], { let mut v = vec![st("Type", "BindPose"), i("Version", 100), i("NbPoseNodes", poses.len() as i32)]; v.append(&mut poses); v }));
        counts.extend([("Geometry", 1), ("Material", 1), ("Deformer", nc), ("Pose", 1)]);
    }
    // --- animation
    let times: Vec<i64> = (0..nf).map(|f| (f as f64 / rig.fps * KT).round() as i64).collect();
    let span = || vec![pr("LocalStart", "KTime", "Time", "", vec![P::L(0)]), pr("LocalStop", "KTime", "Time", "", vec![P::L(dur)]), pr("ReferenceStart", "KTime", "Time", "", vec![P::L(0)]), pr("ReferenceStop", "KTime", "Time", "", vec![P::L(dur)])];
    obj.push(node("AnimationStack", vec![P::L(stack), P::N(cls(clip, "AnimStack")), P::S("")], vec![p70(span())]));
    obj.push(node("AnimationLayer", vec![P::L(layer), P::N(cls(clip, "AnimLayer")), P::S("")], vec![]));
    oo(layer, stack);
    let mut ops: Vec<(i64, i64, String)> = vec![];
    let mut next = 6_000_000i64;
    let mut ncv = 0; let mut ncn = 0;
    let mut chan = |obj: &mut Vec<Node>, tgt: i64, kind: &str, prop: &str, v: [Vec<f64>; 3]| {
        let cn = next; next += 1; ncn += 1;
        obj.push(node("AnimationCurveNode", vec![P::L(cn), P::N(cls(kind, "AnimCurveNode")), P::S("")], vec![p70(["d|X", "d|Y", "d|Z"].iter().zip(&v).map(|(n, c)| pr(n, "Number", "", "A", vec![P::D(c[0])])).collect())]));
        ops.push((cn, layer, String::new())); ops.push((cn, tgt, prop.into()));
        for (a, c) in v.into_iter().enumerate() {
            let id = next; next += 1; ncv += 1;
            obj.push(node("AnimationCurve", vec![P::L(id), P::N(cls("", "AnimCurve")), P::S("")], vec![
                node("Default", vec![P::D(c[0])], vec![]), i("KeyVer", 4009),
                node("KeyTime", vec![P::AL(times.clone())], vec![]), node("KeyValueFloat", vec![P::AF(c.iter().map(|&x| x as f32).collect())], vec![]),
                node("KeyAttrFlags", vec![P::AI(vec![24836])], vec![]), node("KeyAttrDataFloat", vec![P::AF(vec![0., 0., 9.419963e-30, 0.])], vec![]), node("KeyAttrRefCount", vec![P::AI(vec![nf as i32])], vec![])]));
            ops.push((id, cn, ["d|X", "d|Y", "d|Z"][a].into()));
        }
    };
    if nf > 0 {
        chan(&mut obj, jid(rig.root_joint), "T", "Lcl Translation", [rig.root.iter().map(|p| p.x * cm).collect(), rig.root.iter().map(|p| p.y * cm).collect(), rig.root.iter().map(|p| p.z * cm).collect()]);
        for j in 0..nj {
            let mut c: [Vec<f64>; 3] = Default::default();
            let mut last = V3::ZERO;
            for f in 0..nf { let e = unroll(deg(rig.rot[f][j].euler_xyz()), last, f == 0); last = e; c[0].push(e.x); c[1].push(e.y); c[2].push(e.z); }
            chan(&mut obj, jid(j), "R", "Lcl Rotation", c);
        }
    }
    counts.extend([("AnimationCurveNode", ncn), ("AnimationCurve", ncv)]);
    for (a, b, p) in ops { con.push(if p.is_empty() { node("C", vec![P::S("OO"), P::L(a), P::L(b)], vec![]) } else { node("C", vec![P::S("OP"), P::L(a), P::L(b), P::N(p)], vec![]) }); }

    let mode = match rig.fps.round() as i32 { 24 => 11, 25 => 10, 30 => 6, 50 => 7, 60 => 3, 120 => 1, _ => 14 };
    let total: usize = counts.iter().map(|c| c.1).sum();
    let mut defs = vec![i("Version", 100), i("Count", total as i32)];
    for (n, c) in counts { defs.push(node("ObjectType", vec![P::S(n)], vec![i("Count", c as i32)])); }
    let int = |n: &'static str, v: i32| pr(n, "int", "Integer", "", vec![P::I(v)]);
    let top = vec![
        node("FBXHeaderExtension", vec![], vec![i("FBXHeaderVersion", 1003), i("FBXVersion", 7400), i("EncryptionType", 0),
            node("CreationTimeStamp", vec![], [("Version", 1000), ("Year", 2026), ("Month", 1), ("Day", 1), ("Hour", 0), ("Minute", 0), ("Second", 0), ("Millisecond", 0)].iter().map(|(n, v)| i(n, *v)).collect()),
            st("Creator", "Mocap Studio")]),
        node("FileId", vec![P::R(&[0x28, 0xb3, 0x2a, 0xeb, 0xb6, 0x24, 0xcc, 0xc2, 0xbf, 0xc8, 0xb0, 0x2a, 0xa9, 0x2b, 0xfc, 0xf1])], vec![]),
        st("CreationTime", "1970-01-01 10:00:00:000"), st("Creator", "Mocap Studio"),
        node("GlobalSettings", vec![], vec![i("Version", 1000), p70(vec![int("UpAxis", 1), int("UpAxisSign", 1), int("FrontAxis", 2), int("FrontAxisSign", 1), int("CoordAxis", 0), int("CoordAxisSign", 1), int("OriginalUpAxis", 1), int("OriginalUpAxisSign", 1),
            pr("UnitScaleFactor", "double", "Number", "", vec![P::D(1.)]), pr("OriginalUnitScaleFactor", "double", "Number", "", vec![P::D(1.)]),
            pr("TimeMode", "enum", "", "", vec![P::I(mode)]), pr("TimeSpanStart", "KTime", "Time", "", vec![P::L(0)]), pr("TimeSpanStop", "KTime", "Time", "", vec![P::L(dur)]), pr("CustomFrameRate", "double", "Number", "", vec![P::D(rig.fps)])])]),
        node("Documents", vec![], vec![i("Count", 1), node("Document", vec![P::L(9_000_001), P::S("Scene"), P::S("Scene")], vec![p70(vec![pr("SourceObject", "object", "", "", vec![]), pr("ActiveAnimStackName", "KString", "", "", vec![P::S(clip)])]), node("RootNode", vec![P::L(0)], vec![])])]),
        node("References", vec![], vec![]),
        node("Definitions", vec![], defs), node("Objects", vec![], obj), node("Connections", vec![], con),
        node("Takes", vec![], vec![st("Current", clip), node("Take", vec![P::S(clip)], vec![node("FileName", vec![P::N(format!("{clip}.tak"))], vec![]), node("LocalTime", vec![P::L(0), P::L(dur)], vec![]), node("ReferenceTime", vec![P::L(0), P::L(dur)], vec![])])]),
    ];
    let mut o = b"Kaydara FBX Binary  \x00\x1a\x00".to_vec();
    o.extend(7400u32.to_le_bytes());
    for n in &top { write_node(n, &mut o); }
    o.extend([0u8; 13]);
    o.extend([0xfa, 0xbc, 0xab, 0x09, 0xd0, 0xc8, 0xd4, 0x66, 0xb1, 0x76, 0xfb, 0x83, 0x1c, 0xf7, 0x26, 0x7e]);
    o.extend([0u8; 4]);
    let pad = 16 - o.len() % 16;
    o.extend(vec![0u8; pad]);
    o.extend(7400u32.to_le_bytes());
    o.extend([0u8; 120]);
    o.extend([0xf8, 0x5a, 0x8c, 0x6a, 0xde, 0xf5, 0xd9, 0x7e, 0xec, 0xe9, 0x0c, 0xe3, 0x75, 0x8f, 0x29, 0x0b]);
    o
}

/// Pick the equivalent Euler triple closest to the previous key so curves never jump by 360.
fn unroll(e: V3, last: V3, first: bool) -> V3 {
    if first { return e; }
    let near = |a: f64, b: f64| a - 360. * ((a - b) / 360.).round();
    let a = v3(near(e.x, last.x), near(e.y, last.y), near(e.z, last.z));
    let b = v3(near(e.x + 180., last.x), near(180. - e.y, last.y), near(e.z + 180., last.z));
    if (a - last).len() <= (b - last).len() { a } else { b }
}

pub fn bvh(rig: &Rig) -> String {
    let n = rig.names.len();
    let mut s = String::from("HIERARCHY\n");
    let mut order = vec![];
    fn rec(r: &Rig, j: usize, d: usize, s: &mut String, order: &mut Vec<usize>) {
        order.push(j);
        let t = "\t".repeat(d);
        let o = r.t[j] * 100.;
        *s += &format!("{t}{} {}\n{t}{{\n{t}\tOFFSET {:.5} {:.5} {:.5}\n", if d == 0 { "ROOT" } else { "JOINT" }, r.names[j], if d == 0 { 0. } else { o.x }, if d == 0 { 0. } else { o.y }, if d == 0 { 0. } else { o.z });
        *s += &format!("{t}\t{}\n", if d == 0 { "CHANNELS 6 Xposition Yposition Zposition Zrotation Yrotation Xrotation" } else { "CHANNELS 3 Zrotation Yrotation Xrotation" });
        let kids: Vec<usize> = (0..r.names.len()).filter(|&k| r.parents[k] == j as i32).collect();
        if kids.is_empty() { let e = r.t[j] * 70.; *s += &format!("{t}\tEnd Site\n{t}\t{{\n{t}\t\tOFFSET {:.5} {:.5} {:.5}\n{t}\t}}\n", e.x, e.y, e.z); }
        for k in kids { rec(r, k, d + 1, s, order); }
        *s += &format!("{t}}}\n");
    }
    rec(rig, 0, 0, &mut s, &mut order);
    s += &format!("MOTION\nFrames: {}\nFrame Time: {:.7}\n", rig.rot.len(), 1. / rig.fps);
    let mut last = vec![V3::ZERO; n];
    for f in 0..rig.rot.len() {
        let p = rig.root[f] * 100.;
        s += &format!("{:.4} {:.4} {:.4}", p.x, p.y, p.z);
        for &j in &order { let e = rig.rot[f][j].euler_xyz(); let e = unroll(v3(e.x.to_degrees(), e.y.to_degrees(), e.z.to_degrees()), last[j], f == 0); last[j] = e; s += &format!(" {:.4} {:.4} {:.4}", e.z, e.y, e.x); }
        s.push('\n');
    }
    s
}
