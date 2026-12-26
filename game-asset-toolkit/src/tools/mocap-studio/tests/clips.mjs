/**
 * Two 6-second performances with known answers. A rigged 3D character (three.js's Michelle and
 * Soldier examples) held a T-pose for 1.5 s, then danced or walked in front of a virtual webcam:
 * 66 degrees wide, 1.2 m up, tilted 5 degrees down, 3.1 m away. `raw` is what MediaPipe's heavy
 * model reported for that film; `truth` is where the joints really were. Stored as half floats.
 */
import { readFileSync } from "node:fs";
import { FRAME, NB, OUT, PARENT } from "../engine.ts";

const half = (h) => { const s = h & 0x8000 ? -1 : 1, e = (h >> 10) & 31, f = h & 1023; return e === 0 ? s * f * 2 ** -24 : e === 31 ? (f ? NaN : s * Infinity) : s * (1 + f / 1024) * 2 ** (e - 15); };
const read = (name) => { const b = readFileSync(new URL(`data/${name}.f16`, import.meta.url)); return Float32Array.from({ length: b.length / 2 }, (_, i) => half(b.readUInt16LE(i * 2))); };
export const ASPECT = 16 / 9;
export const CAMERA = { hfov: 66, height: 1.2, tilt: -5 };
export const clip = (name, height) => {
  const raw = read(`${name}-tracker-180x328`);
  for (let i = 0; i < 180; i++) raw[i * FRAME] = i / 30; // times don't survive half precision
  return { name, height, raw, truth: read(`${name}-truth-180x12x3`), frame: (i) => raw.slice(i * FRAME, (i + 1) * FRAME) };
};

/** Our joints in the order `truth` lists them: arms, then legs. */
const JOINT = [7, 8, 9, 11, 12, 13, 14, 15, 16, 18, 19, 20];
const TRACKER = [11, 13, 15, 12, 14, 16, 23, 25, 27, 24, 26, 28];
const rotate = (q, v) => { const [x, y, z, w] = q, tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]); return [v[0] + w * tx + y * tz - z * ty, v[1] + w * ty + z * tx - x * tz, v[2] + w * tz + x * ty - y * tx]; };
const times = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
/** Joint positions of one solved frame. */
function pose(rest, f, o) {
  const p = [[f[o], f[o + 1], f[o + 2]]], q = [Array.from(f.slice(o + 3, o + 7))];
  for (let j = 1; j < NB; j++) { const a = PARENT[j], d = rotate(q[a], [rest[j * 3], rest[j * 3 + 1], rest[j * 3 + 2]]); q.push(times(q[a], Array.from(f.slice(o + 3 + j * 4, o + 7 + j * 4)))); p.push([p[a][0] + d[0], p[a][1] + d[1], p[a][2] + d[2]]); }
  return JOINT.map((j) => p[j]);
}
const centred = (p) => { const c = [0, 1, 2].map((k) => (p[6][k] + p[9][k]) / 2); return p.map((v) => v.map((x, k) => x - c[k])); };
const gap = (a, b) => a.reduce((s, v, i) => s + Math.hypot(v[0] - b[i][0], v[1] - b[i][1], v[2] - b[i][2]), 0) / a.length;

/** Calibrates and solves a clip like the studio does, and measures it. Centimetres and degrees. */
export function score(engine, { raw, truth, height }) {
  engine.setLens(CAMERA.hfov, ASPECT);
  const { how, profile } = engine.calibTake(raw, height);
  engine.loadProfile(profile);
  const rest = engine.rest(), take = engine.solve(raw, 30, 0.5, true), cam = profile.slice(26);
  const real = (i) => centred(Array.from({ length: 12 }, (_, j) => Array.from(truth.slice((i * 12 + j) * 3, (i * 12 + j) * 3 + 3))));
  const turn = Array.from(cam.slice(0, 4)), seen = (i) => centred(TRACKER.map((k) => { const o = i * FRAME + 101 + k * 3; return rotate(turn, [raw[o], -raw[o + 1], -raw[o + 2]]); }));
  let solved = 0, tracker = 0, tpose = 0, shake = 0, shakeReal = 0, n = 0;
  const P = Array.from({ length: 180 }, (_, i) => centred(pose(rest, take, i * OUT))), R = Array.from({ length: 180 }, (_, i) => real(i));
  for (let i = 5; i < 40; i++) tpose += gap(P[i], R[i]) / 35;
  const jolt = (a, i) => a[i].reduce((s, v, j) => s + Math.hypot(...v.map((x, k) => a[i + 1][j][k] + a[i - 1][j][k] - 2 * x)), 0) / 12 * 900;
  for (let i = 60; i < 175; i++) { solved += gap(P[i], R[i]); tracker += gap(seen(i), R[i]); shake += jolt(P, i); shakeReal += jolt(R, i); n++; }
  return { how, take, profile, cm: { solved: solved / n * 100, tracker: tracker / n * 100, tpose: tpose * 100 }, shake: shake / n, shakeReal: shakeReal / n, tilt: 2 * Math.asin(cam[0]) * 180 / Math.PI, camHeight: cam[5] };
}
