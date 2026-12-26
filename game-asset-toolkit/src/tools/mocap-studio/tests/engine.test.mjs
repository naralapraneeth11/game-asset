import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { CONF, CONTACT, Engine, FRAME, JOINTS, NB, NJ, OUT, PARENT, TP } from "../engine.ts";
import { parseHeight } from "../height.ts";
import { ASPECT, clip, score } from "./clips.mjs";

const root = new URL("../../../../", import.meta.url);
const engine = await Engine.from(await WebAssembly.compile(readFileSync(new URL("public/tools/mocap-studio/engine.wasm", root))));

const dance = clip("dance", 1.68), { raw, frame } = dance;
const calibrated = () => { engine.setLens(66, ASPECT); return engine.calibTake(raw, 1.68); };

test("heights in the ways people write them", () => {
  for (const [text, cm] of [["178", 178], ["1.78", 178], ["178 cm", 178], ["5'10", 177.8], ["5’10”", 177.8], ["5 10", 177.8], ["5ft 10in", 177.8], ["6'", 182.9]]) assert.ok(Math.abs(parseHeight(text) * 100 - cm) < 0.1, text);
  for (const text of ["", "tall", "17", "300", "9'"]) assert.equal(parseHeight(text), null, text);
});

test("the skeleton is 52 joints, parents before children", () => {
  assert.equal(JOINTS.length, NJ);
  assert.ok(PARENT.every((p, j) => (j === 0 ? p === -1 : p >= 0 && p < j)));
  assert.equal(engine.rest().length, NJ * 3);
});

test("a T-pose is recognised, a dance isn't", () => {
  engine.setLens(66, ASPECT);
  assert.equal(engine.tpose(frame(20), ASPECT).flags, TP.all);
  assert.notEqual(engine.tpose(frame(120), ASPECT).flags, TP.all);
  assert.equal(engine.tpose(new Float32Array(FRAME), ASPECT).flags, 0);
});

test("a clip calibrates from the T-pose inside it", () => {
  const { how, profile } = calibrated();
  assert.equal(how, 2, "found the T-pose");
  assert.ok(Math.abs(profile[0] - 1.68) < 1e-4, "keeps the given height");
  assert.ok(profile.every(Number.isFinite));
  // An empty clip has nobody to measure.
  assert.equal(engine.calibTake(new Float32Array(FRAME * 30), 1.68).how, 0);
});

test("a solved take is complete, finite, on the floor and steadier than the live pass", () => {
  const { profile } = calibrated();
  engine.loadProfile(profile);
  const take = engine.solve(raw, 30, 0.5, true), n = take.length / OUT;
  assert.equal(n, 180);
  assert.ok(take.every(Number.isFinite));
  const live = [];
  engine.loadProfile(profile); engine.liveReset();
  for (let i = 0; i < 180; i++) live.push(...engine.liveStep(frame(i), true));
  const shake = (f) => { let s = 0; for (let i = 1; i < 179; i++) for (let j = 0; j < NB; j++) for (let k = 0; k < 4; k++) { const o = 3 + j * 4 + k; s += Math.abs(f[(i + 1) * OUT + o] + f[(i - 1) * OUT + o] - 2 * f[i * OUT + o]); } return s; };
  assert.ok(shake(take) < shake(live) * 0.8, `${shake(take)} vs ${shake(live)}`);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < NJ; j++) { const o = i * OUT + 3 + j * 4; assert.ok(Math.abs(Math.hypot(take[o], take[o + 1], take[o + 2], take[o + 3]) - 1) < 1e-4); }
    for (let c = 0; c < 4; c++) assert.ok(take[i * OUT + CONTACT + c] >= 0 && take[i * OUT + CONTACT + c] <= 1);
    assert.ok(take[i * OUT + CONF] >= 0 && take[i * OUT + 1] > 0.4 && take[i * OUT + 1] < 1.2, "hips at a believable height");
  }
  // Both feet are planted while the T-pose is held.
  for (const side of [0, 2]) assert.ok(Math.max(take[20 * OUT + CONTACT + side], take[20 * OUT + CONTACT + side + 1]) > 0.9);
  assert.equal(engine.solve(raw, 60, 0.5, true).length / OUT, 359, "resampled to 60 fps");
});

test("exports are well formed", () => {
  const { profile } = calibrated();
  engine.loadProfile(profile);
  const take = engine.solve(raw, 30, 0.5, true);
  const fbx = Buffer.from(engine.exportOwn(take, 30, "fbx"));
  assert.equal(fbx.toString("latin1", 0, 20), "Kaydara FBX Binary  ");
  for (const name of ["LeftForeArm", "RightHandPinky3", "AnimCurveNode", "Deformer"]) assert.ok(fbx.includes(name), name);
  const bvh = Buffer.from(engine.exportOwn(take, 30, "bvh")).toString();
  assert.match(bvh, /^HIERARCHY\s+ROOT Hips/);
  assert.match(bvh, /Frames: 180\s+Frame Time: 0\.0333/);
  const { pos, idx, joint } = engine.mesh();
  assert.ok(pos.every(Number.isFinite) && idx.every((i) => i < pos.length / 3) && joint.every((j) => j < NJ));
});

test("accuracy on real tracker output doesn't slip", () => {
  // Ceilings, just above where the engine is today (see ROADMAP.md). Lower them when it improves.
  for (const [c, limit] of [[dance, 14.8], [clip("walk", 1.8), 13.8]]) {
    const s = score(engine, c);
    assert.ok(s.cm.solved < limit, `${c.name}: ${s.cm.solved.toFixed(1)} cm`);
    assert.ok(s.cm.tpose < 11, `${c.name} T-pose: ${s.cm.tpose.toFixed(1)} cm`);
    assert.ok(Math.abs(s.tilt + 5) < 5, `${c.name} camera tilt: ${s.tilt.toFixed(1)} degrees`);
  }
});
