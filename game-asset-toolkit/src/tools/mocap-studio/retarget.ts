// Puts our motion on somebody else's skeleton: finds the matching bones, corrects for A-pose binds,
// scales the travel to the character's legs and pins the feet with two-bone IK.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { NJ, PARENT } from './engine';

/* eslint-disable @typescript-eslint/no-explicit-any -- glTF extension data has no types */
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const Q = () => new THREE.Quaternion();
const clean = (s: string) => s.toLowerCase().replace(/^.*[:|]/, '').replace(/^(mixamorig\d*|bip0*1|bip|def|org|j_bip_[clr]|cc_base|valvebiped)[_\-. ]?/, '').replace(/[^a-z0-9]/g, '');

function aliases(): Map<string, number> {
  const m = new Map<string, number>();
  const add = (j: number, ...n: string[]) => n.forEach((x) => m.set(x, j));
  add(0, 'hips', 'hip', 'pelvis', 'root_hips'); add(4, 'neck', 'neck1', 'neck01'); add(5, 'head');
  ['left', 'right'].forEach((side, s) => {
    const c = side[0], sd = (n: string) => [`${side}${n}`, `${n}${side}`, `${c}${n}`, `${n}${c}`];
    const p = (j: number, ...n: string[]) => add(j, ...n.flatMap(sd));
    const a = 6 + s * 4, l = 14 + s * 4;
    p(a, 'shoulder', 'clavicle', 'collar'); p(a + 1, 'arm', 'upperarm', 'uparm'); p(a + 2, 'forearm', 'lowerarm', 'lowarm'); p(a + 3, 'hand', 'wrist');
    p(l, 'upleg', 'upperleg', 'thigh'); p(l + 1, 'leg', 'lowerleg', 'calf', 'shin', 'lowleg'); p(l + 2, 'foot', 'ankle'); p(l + 3, 'toebase', 'toes', 'toe', 'ball', 'toe0');
    ['thumb', 'index', 'middle', 'ring', 'pinky'].forEach((f, fi) => [1, 2, 3].forEach((i) => {
      const j = 22 + s * 15 + fi * 3 + i - 1;
      const seg = f === 'thumb' ? ['metacarpal', 'proximal', 'distal'][i - 1] : ['proximal', 'intermediate', 'distal'][i - 1];
      for (const nm of f === 'pinky' ? ['pinky', 'little'] : [f]) {
        add(j, `${side}hand${nm}${i}`, `${side}${nm}${seg}`, `${nm}0${i}${c}`, `${nm}${i}${c}`, `f${nm}0${i}${c}`, `${nm}0${i}${side}`, `${c}${nm}${i}`, `${side}${nm}${i}`);
      }
    }));
  });
  return m;
}
const ALIAS = aliases();

interface Slot { bone: THREE.Object3D; src: number; bind: THREE.Quaternion; fix: THREE.Quaternion }

export class Character {
  root = new THREE.Group();
  name = 'Character';
  bones: THREE.Object3D[] = [];          // every joint, parents first
  mapped = new Map<number, THREE.Object3D>();
  missing: string[] = [];
  morphs: { mesh: THREE.Mesh; map: Map<string, number> }[] = [];
  private slots: Slot[] = [];
  private bindLocal = new Map<THREE.Object3D, { p: THREE.Vector3; q: THREE.Quaternion }>();
  private hipsBind = V();
  private ratio = 1;
  private ankleBind = [V(), V()];
  private restPos: THREE.Vector3[] = [];

  static async load(file: File): Promise<Character> {
    const buf = await file.arrayBuffer();
    const ext = file.name.toLowerCase().split('.').pop();
    let obj: THREE.Object3D; let human: Record<string, THREE.Object3D> | null = null;
    if (ext === 'fbx') obj = new FBXLoader().parse(buf, '');
    else {
      const g = await new GLTFLoader().parseAsync(buf, '');
      obj = g.scene;
      // VRM avatars label their bones explicitly
      const x = (g.parser.json.extensions ?? {}) as any;
      const hb = x.VRMC_vrm?.humanoid?.humanBones ?? x.VRM?.humanoid?.humanBones;
      if (hb) { human = {}; const list = Array.isArray(hb) ? hb.map((b: any) => [b.bone, b.node]) : Object.entries(hb).map(([k, v]: any) => [k, v.node]); for (const [k, n] of list) human[k] = await g.parser.getDependency('node', n); }
    }
    const c = new Character();
    c.name = file.name.replace(/\.[^.]+$/, '');
    c.setup(obj, human);
    return c;
  }

  private setup(obj: THREE.Object3D, human: Record<string, THREE.Object3D> | null) {
    this.root.add(obj);
    const all: THREE.Object3D[] = [];
    obj.traverse((o) => { if ((o as THREE.Bone).isBone) all.push(o); const m = o as THREE.SkinnedMesh; if (m.isMesh) { m.frustumCulled = false; m.castShadow = true; if (m.morphTargetDictionary) this.morphs.push({ mesh: m, map: new Map(Object.entries(m.morphTargetDictionary).map(([k, v]) => [k.toLowerCase().replace(/[^a-z]/g, ''), v])) }); } });
    const take = (j: number, b: THREE.Object3D) => { if (!this.mapped.has(j)) this.mapped.set(j, b); };
    if (human) for (const [k, b] of Object.entries(human)) { const j = ALIAS.get(k.toLowerCase()); if (j !== undefined) take(j, b); }
    for (const b of all) { const j = ALIAS.get(clean(b.name)); if (j !== undefined) take(j, b); }
    const need: [number, string][] = [[0, 'hips'], [7, 'left upper arm'], [8, 'left forearm'], [11, 'right upper arm'], [12, 'right forearm'], [14, 'left thigh'], [15, 'left shin'], [16, 'left foot'], [18, 'right thigh'], [19, 'right shin'], [20, 'right foot']];
    this.missing = need.filter(([j]) => !this.mapped.has(j)).map((n) => n[1]);
    if (this.missing.length) return;
    // spine: whatever sits between hips and neck/arms, however many bones that is
    const hips = this.mapped.get(0)!;
    const chain: THREE.Object3D[] = [];
    const end = this.mapped.get(4) ?? this.mapped.get(5) ?? this.mapped.get(6) ?? this.mapped.get(7)!;
    for (let b = end.parent; b && b !== hips; b = b.parent) chain.unshift(b);
    const spineOf = new Map<THREE.Object3D, number>();
    chain.forEach((b, i) => spineOf.set(b, chain.length === 1 ? 3 : 1 + Math.round((i / (chain.length - 1)) * 2)));

    // stand it upright, facing +Z, feet on the floor, about the size it says it is
    const wp = (o: THREE.Object3D) => o.getWorldPosition(V());
    this.root.updateMatrixWorld(true);
    const x = wp(this.mapped.get(14)!).sub(wp(this.mapped.get(18)!)); x.y = 0; x.normalize();
    obj.rotation.y += Math.atan2(x.z, x.x);
    this.root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(obj, true);
    const h = box.max.y - box.min.y;
    if (h > 20) obj.scale.multiplyScalar(0.01); else if (h > 4 || h < 0.3) obj.scale.multiplyScalar(1.7 / h);
    this.root.updateMatrixWorld(true);
    const b2 = new THREE.Box3().setFromObject(obj, true), hp = wp(hips);
    obj.position.x -= hp.x; obj.position.z -= hp.z; obj.position.y -= b2.min.y;
    this.root.updateMatrixWorld(true);

    obj.traverse((o) => { if ((o as THREE.Bone).isBone || [...this.mapped.values()].includes(o)) this.bones.push(o); });
    for (const b of this.bones) this.bindLocal.set(b, { p: b.position.clone(), q: b.quaternion.clone() });
    const srcOf = new Map<THREE.Object3D, number>([...this.mapped].map(([j, b]) => [b, j]));
    spineOf.forEach((j, b) => srcOf.set(b, j));

    // swing each limb of the bind pose onto a T-pose, remembering the correction
    const fix = new Map<number, THREE.Quaternion>();
    const child: Record<number, number> = { 7: 8, 8: 9, 9: 28, 11: 12, 12: 13, 13: 43, 14: 15, 15: 16, 18: 19, 19: 20 };
    for (let j = 0; j < NJ; j++) {
      const b = this.mapped.get(j);
      let p = PARENT[j]; while (p > 0 && !fix.has(p)) p = PARENT[p];
      const inh = j === 0 || (j >= 1 && j <= 6) || j === 10 ? Q() : (fix.get(p) ?? Q()).clone();
      if (j === 16 || j === 20 || j === 17 || j === 21) { fix.set(j, Q()); continue; } // feet: trust the bind
      if (!b) { continue; }
      const c = child[j] !== undefined ? this.mapped.get(child[j]) : undefined;
      if (c) {
        const d = wp(c).sub(wp(b)).applyQuaternion(inh).normalize();
        const t = j < 14 ? V(j < 10 ? 1 : -1, 0, 0) : V(0, -1, 0);
        inh.premultiply(Q().setFromUnitVectors(d, t));
      }
      fix.set(j, inh);
    }
    for (const b of this.bones) {
      const j = srcOf.get(b);
      if (j !== undefined) this.slots.push({ bone: b, src: j, bind: b.getWorldQuaternion(Q()), fix: fix.get(j) ?? Q() });
    }
    this.hipsBind.copy(wp(hips));
    this.ankleBind = [wp(this.mapped.get(16)!), wp(this.mapped.get(20)!)];
    const seg = (a: number, b: number) => wp(this.mapped.get(a)!).distanceTo(wp(this.mapped.get(b)!));
    this.legs = [[seg(14, 15), seg(15, 16)], [seg(18, 19), seg(19, 20)]];
  }
  private legs: number[][] = [];

  setSource(rest: THREE.Vector3[]) {
    this.restPos = rest;
    const src = rest[0].y - rest[16].y;
    this.ratio = (this.legs[0][0] + this.legs[0][1]) / Math.max(src, 0.01);
  }

  /** @param p,q world positions/rotations of our 52 joints */
  apply(p: THREE.Vector3[], q: THREE.Quaternion[], face?: { names: string[]; v: ArrayLike<number> } | null) {
    for (const b of this.bones) { const l = this.bindLocal.get(b)!; b.position.copy(l.p); b.quaternion.copy(l.q); }
    const hips = this.mapped.get(0)!;
    const inv = new THREE.Matrix4();
    const pq = Q(), t = Q();
    for (const s of this.slots) {
      const par = s.bone.parent!;
      par.updateWorldMatrix(true, false);
      if (s.bone === hips) {
        const w = p[0].clone().sub(this.restPos[0]).multiplyScalar(this.ratio).add(this.hipsBind);
        s.bone.position.copy(w.applyMatrix4(inv.copy(par.matrixWorld).invert()));
      }
      par.getWorldQuaternion(pq).invert();
      t.copy(q[s.src]).multiply(s.fix).multiply(s.bind);
      s.bone.quaternion.copy(pq.multiply(t));
      s.bone.updateMatrixWorld(true);
    }
    // feet go exactly where they should, whatever the leg proportions
    for (const s of [0, 1]) {
      const up = this.mapped.get(14 + s * 4)!, lo = this.mapped.get(15 + s * 4)!, ft = this.mapped.get(16 + s * 4)!;
      const src = p[16 + s * 4];
      const goal = V(src.x * this.ratio, this.ankleBind[s].y + (src.y - this.restPos[16 + s * 4].y) * this.ratio, src.z * this.ratio);
      const fq = ft.getWorldQuaternion(Q());
      const a = up.getWorldPosition(V()), k = lo.getWorldPosition(V()), e = ft.getWorldPosition(V());
      const [l1, l2] = this.legs[s];
      const d = goal.clone().sub(a); const len = Math.min(d.length(), (l1 + l2) * 0.9995); d.normalize();
      const pole = k.clone().sub(a); const cur = e.clone().sub(a).normalize();
      pole.addScaledVector(cur, -pole.dot(cur)); if (pole.length() < 1e-4) pole.set(0, 0, 1).applyQuaternion(q[14 + s * 4]);
      pole.addScaledVector(d, -pole.dot(d)).normalize();
      const ca = THREE.MathUtils.clamp((l1 * l1 + len * len - l2 * l2) / (2 * l1 * len), -1, 1);
      const knee = a.clone().addScaledVector(d, l1 * ca).addScaledVector(pole, l1 * Math.sqrt(1 - ca * ca));
      const ankle = a.clone().addScaledVector(d, len);
      this.aim(up, k.sub(a), knee.clone().sub(a));
      this.aim(lo, ft.getWorldPosition(V()).sub(lo.getWorldPosition(V())), ankle.sub(knee));
      ft.parent!.getWorldQuaternion(pq).invert();
      ft.quaternion.copy(pq.multiply(fq));
      ft.updateMatrixWorld(true);
    }
    if (face) for (const m of this.morphs) face.names.forEach((n, i) => { const k = m.map.get(n.toLowerCase()); if (k !== undefined) m.mesh.morphTargetInfluences![k] = face.v[i]; });
  }
  private aim(b: THREE.Object3D, from: THREE.Vector3, to: THREE.Vector3) {
    const w = b.getWorldQuaternion(Q()).premultiply(Q().setFromUnitVectors(from.normalize(), to.normalize()));
    b.quaternion.copy(b.parent!.getWorldQuaternion(Q()).invert().multiply(w));
    b.updateMatrixWorld(true);
  }
  /** Bones only, scale-free, for the FBX writer. */
  flatten() {
    const idx = new Map(this.bones.map((b, i) => [b, i]));
    const parent = this.bones.map((b) => { let p = b.parent; while (p && !idx.has(p)) p = p.parent; return p ? idx.get(p)! : -1; });
    const world = () => this.bones.map((b) => ({ p: b.getWorldPosition(V()), q: b.getWorldQuaternion(Q()) }));
    const local = (w: { p: THREE.Vector3; q: THREE.Quaternion }[]) => w.map((g, i) => { if (parent[i] < 0) return g; const a = w[parent[i]], inv = a.q.clone().invert(); return { p: g.p.clone().sub(a.p).applyQuaternion(inv), q: inv.clone().multiply(g.q) }; });
    const reset = () => { for (const b of this.bones) { const l = this.bindLocal.get(b)!; b.position.copy(l.p); b.quaternion.copy(l.q); } this.root.updateMatrixWorld(true); };
    return { parent, pose: () => { this.root.updateMatrixWorld(true); return local(world()); }, reset, hips: idx.get(this.mapped.get(0)!)! };
  }
}
