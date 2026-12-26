// Thin typed wrapper around the Rust engine (engine.wasm). Each instance owns its own memory.
import { ENGINE_URL } from './assets';

export const FRAME = 328; // floats per tracker frame (see engine/src/session.rs)
export const NJ = 52;
export const NB = 22;
export const OUT = 3 + NJ * 4 + 4 + NB; // floats per solved frame
export const CONTACT = 3 + NJ * 4;
export const CONF = CONTACT + 4;

const BODY = ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head', 'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand', 'RightShoulder', 'RightArm', 'RightForeArm', 'RightHand', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'LeftToeBase', 'RightUpLeg', 'RightLeg', 'RightFoot', 'RightToeBase'];
export const JOINTS = [...BODY, ...['Left', 'Right'].flatMap((s) => ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'].flatMap((f) => [1, 2, 3].map((i) => `${s}Hand${f}${i}`)))];
const BP = [-1, 0, 1, 2, 3, 4, 3, 6, 7, 8, 3, 10, 11, 12, 0, 14, 15, 16, 0, 18, 19, 20];
export const PARENT = JOINTS.map((_, j) => (j < NB ? BP[j] : (j - NB) % 3 === 0 ? (j < 37 ? 9 : 13) : j - 1));

export const TP = { person: 1, inFrame: 2, facing: 4, arms: 8, elbows: 16, legs: 32, all: 63 };

/** Body proportions + camera placement, as stored by the engine. */
export type Profile = Float32Array;

type Raw = Record<string, (...a: number[]) => number> & { memory: WebAssembly.Memory };
let mod: Promise<WebAssembly.Module> | null = null;

export class Engine {
  private x: Raw;
  private constructor(x: Raw) { this.x = x; }
  static async create() {
    mod ??= fetch(ENGINE_URL).then((r) => { if (!r.ok) throw new Error('The motion engine could not be downloaded. Reload the page.'); return r.arrayBuffer(); }).then((b) => WebAssembly.compile(b)).catch((e) => { mod = null; throw e; });
    return Engine.from(await mod);
  }
  /** For Node tests, which read the file themselves. */
  static async from(m: WebAssembly.Module) {
    return new Engine((await WebAssembly.instantiate(m, {})).exports as Raw);
  }
  private f32(ptr: number, n: number) { return new Float32Array(this.x.memory.buffer, ptr, n); }
  private out() { return this.f32(this.x.out_ptr(), this.x.out_len()).slice(); }
  private input(f: Float32Array) { this.f32(this.x.in_ptr(), FRAME).set(f); }
  private bulk(f: ArrayLike<number>) { const p = this.x.take_alloc(f.length); this.f32(p, f.length).set(f); }

  setLens(hfovDeg: number, aspect: number) { this.x.set_lens(hfovDeg, aspect); }
  tpose(f: Float32Array, aspect: number) { this.input(f); const r = this.x.tpose(aspect) >>> 0; return { flags: r & 255, score: (r >>> 8) / 1000 }; }
  calibClear() { this.x.calib_clear(); }
  calibPush(f: Float32Array): number { this.input(f); return this.x.calib_push(); }
  calibFinish(height: number): Profile | null { return this.x.calib_finish(height) ? this.out() : null; }
  calibHands(): Profile | null { return this.x.calib_hands() ? this.out() : null; }
  /** 0 = failed, 1 = estimated from the clip, 2 = found a T-pose in it. */
  calibTake(raw: Float32Array, height: number): { how: number; profile: Profile | null } { this.bulk(raw); const how = this.x.calib_take(height); return { how, profile: how ? this.out() : null }; }
  loadProfile(p: Profile) { this.bulk(p); this.x.profile_load(); }
  liveReset() { this.x.live_reset(); }
  liveStep(f: Float32Array, lock: boolean): Float32Array | null { this.input(f); return this.x.live_step(lock ? 1 : 0) ? this.out() : null; }
  solve(raw: Float32Array, fps: number, smooth: number, lock: boolean): Float32Array { this.bulk(raw); this.x.solve(fps, smooth, lock ? 1 : 0); return this.out(); }
  rest(): Float32Array { this.x.rest(); return this.out(); }
  mesh() {
    this.x.mesh();
    const o = this.out(), n = o[0];
    const pos = new Float32Array(n * 3), nrm = new Float32Array(n * 3), joint = new Uint16Array(n * 4), w = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) { const b = 1 + i * 7; pos.set(o.subarray(b, b + 3), i * 3); nrm.set(o.subarray(b + 3, b + 6), i * 3); joint[i * 4] = o[b + 6]; w[i * 4] = 1; }
    return { pos, nrm, joint, w, idx: Uint32Array.from(o.subarray(1 + n * 7)) };
  }
  private bytes() { return new Uint8Array(this.x.memory.buffer, this.x.bytes_ptr(), this.x.bytes_len()).slice(); }
  exportOwn(frames: Float32Array, fps: number, kind: 'fbx' | 'bvh') { this.bulk(frames); this.x.export_own(fps, kind === 'bvh' ? 1 : 0); return this.bytes(); }
  exportRig(names: string[], rootJoint: number, fps: number, data: Float32Array) {
    const b = new TextEncoder().encode(names.join('\n'));
    const p = this.x.bytes_alloc(b.length);
    new Uint8Array(this.x.memory.buffer, p, b.length).set(b);
    this.bulk(data);
    this.x.export_rig(names.length, rootJoint, fps);
    return this.bytes();
  }
}
