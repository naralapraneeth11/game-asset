import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { NJ, OUT, type Engine } from './engine';
import type { Stage } from './stage';
import type { Take } from './store';

export type Kind = 'fbx' | 'glb' | 'bvh' | 'face';
type FaceAt = (t: number) => { names: string[]; v: ArrayLike<number> } | null;

/** Trimmed frames, starting at the origin; optionally with travel removed. */
export function cut(t: Take, inPlace: boolean): Float32Array {
  const a = Math.round(t.tin * t.fps), n = t.frames!.length / OUT;
  const b = Math.min(n - 1, Math.round(t.tout * t.fps));
  const f = t.frames!.slice(a * OUT, (b + 1) * OUT);
  const x0 = f[0], z0 = f[2];
  for (let i = 0; i < f.length; i += OUT) { f[i] = inPlace ? 0 : f[i] - x0; f[i + 2] = inPlace ? 0 : f[i + 2] - z0; }
  return f;
}

export async function exportTake(kind: Kind, take: Take, eng: Engine, stage: Stage, inPlace: boolean, faceAt: FaceAt): Promise<BlobPart> {
  if (kind === 'face') {
    const f = take.face!;
    return [['time', ...f.names].join(','), ...f.t.map((t, i) => [t.toFixed(4), ...Array.from(f.v[i], (x) => x.toFixed(4))].join(',')).filter((_, i) => f.t[i] >= take.tin && f.t[i] <= take.tout)].join('\n');
  }
  const f = cut(take, inPlace), n = f.length / OUT;
  eng.loadProfile(take.profile);
  const custom = stage.view === 'character' ? stage.character : null;
  if (!custom && kind !== 'glb') return eng.exportOwn(f, take.fps, kind) as BlobPart;
  if (kind === 'bvh') return eng.exportOwn(f, take.fps, 'bvh') as BlobPart;
  const times = Array.from({ length: n }, (_, i) => i / take.fps);
  const tracks: THREE.KeyframeTrack[] = [];
  let root: THREE.Object3D;
  if (custom) {
    const flat = custom.flatten(); flat.reset();
    const rest = flat.pose(), nb = custom.bones.length;
    const data = new Float32Array(nb * 8 + n * (3 + nb * 4));
    rest.forEach((r, j) => data.set([flat.parent[j], r.p.x, r.p.y, r.p.z, r.q.x, r.q.y, r.q.z, r.q.w], j * 8));
    const loc = custom.bones.map(() => new Float32Array(n * 4)), hp = new Float32Array(n * 3);
    const hips = custom.bones[flat.hips];
    const morph = custom.morphs.map((m) => new Float32Array(n * m.mesh.morphTargetInfluences!.length));
    for (let i = 0; i < n; i++) {
      stage.fk(f, i * OUT);
      custom.apply(stage.p, stage.q, faceAt(take.tin + times[i]));
      custom.bones.forEach((b, j) => b.quaternion.toArray(loc[j], i * 4)); hips.position.toArray(hp, i * 3);
      custom.morphs.forEach((m, k) => morph[k].set(m.mesh.morphTargetInfluences!, i * m.mesh.morphTargetInfluences!.length));
      if (kind === 'fbx') { const w = flat.pose(); let o = nb * 8 + i * (3 + nb * 4); data.set(w[flat.hips].p.toArray(), o); o += 3; w.forEach((l, j) => data.set(l.q.toArray(), o + j * 4)); }
    }
    flat.reset();
    if (kind === 'fbx') return eng.exportRig(custom.bones.map((b) => b.name), flat.hips, take.fps, data) as BlobPart;
    custom.bones.forEach((b, j) => tracks.push(new THREE.QuaternionKeyframeTrack(`${b.uuid}.quaternion`, times, loc[j])));
    tracks.push(new THREE.VectorKeyframeTrack(`${hips.uuid}.position`, times, hp));
    if (take.face) custom.morphs.forEach((m, k) => tracks.push(new THREE.NumberKeyframeTrack(`${m.mesh.uuid}.morphTargetInfluences`, times, morph[k])));
    root = custom.root;
  } else {
    for (let j = 0; j < NJ; j++) { const v = new Float32Array(n * 4); for (let i = 0; i < n; i++) v.set(f.subarray(i * OUT + 3 + j * 4, i * OUT + 7 + j * 4), i * 4); tracks.push(new THREE.QuaternionKeyframeTrack(`${stage.bones[j].uuid}.quaternion`, times, v)); }
    const v = new Float32Array(n * 3); for (let i = 0; i < n; i++) v.set(f.subarray(i * OUT, i * OUT + 3), i * 3);
    tracks.push(new THREE.VectorKeyframeTrack(`${stage.bones[0].uuid}.position`, times, v));
    stage.bones.forEach((b, j) => { b.quaternion.identity(); b.position.copy(stage.rest[j]); if (b.parent && (b.parent as THREE.Bone).isBone) b.position.sub(stage.rest[stage.bones.indexOf(b.parent as THREE.Bone)]); });
    root = stage.mannequin!;
  }
  const clip = new THREE.AnimationClip(take.name || 'Take', -1, tracks);
  return (await new GLTFExporter().parseAsync(root, { binary: true, animations: [clip], onlyVisible: false })) as ArrayBuffer;
}
