import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_SAMPLES, PRESETS, clampParams, decodeParams, defaultParams, encodeParams, generate, mutate, seededRandom, synthesize } from "../sfxr.ts";

const stats = (samples) => {
  let peak = 0, bad = 0;
  for (const value of samples) { if (!Number.isFinite(value)) bad++; else peak = Math.max(peak, Math.abs(value)); }
  return { peak, bad };
};

test("every preset makes audible, finite sound within limits", () => {
  for (const preset of PRESETS) {
    for (const seed of [1, 2, 3, 99]) {
      const samples = synthesize(generate(preset.id, seededRandom(seed)), seededRandom(seed));
      const { peak, bad } = stats(samples);
      assert.equal(bad, 0, `${preset.id} has NaN samples`);
      assert.ok(samples.length > 0 && samples.length <= MAX_SAMPLES, `${preset.id} length ${samples.length}`);
      assert.ok(peak > 0.001 && peak <= 1, `${preset.id} peak ${peak}`);
    }
  }
});

test("the same seed renders the same sound", () => {
  const params = generate("explosion", seededRandom(5));
  assert.deepEqual(generate("explosion", seededRandom(5)), params);
  assert.deepEqual(synthesize(params, seededRandom(9)), synthesize(params, seededRandom(9)));
});

test("zero-length envelope stages never produce NaN", () => {
  const samples = synthesize({ ...defaultParams(), attack: 0, sustain: 0, decay: 0.2 }, seededRandom(1));
  assert.equal(stats(samples).bad, 0);
});

test("share text round-trips exactly and rejects junk", () => {
  const params = generate("laser", seededRandom(77));
  // Knobs are stored at 4 decimals, so a shared link renders the very same samples.
  assert.deepEqual(decodeParams(encodeParams(params)), params);
  assert.deepEqual(synthesize(decodeParams(encodeParams(params)), seededRandom(4)), synthesize(params, seededRandom(4)));
  assert.equal(decodeParams("hello"), null);
  assert.equal(decodeParams("1:1,2,3"), null);
});

test("clamp and mutate keep knobs in range", () => {
  const wild = clampParams({ ...defaultParams(), baseFreq: 7, freqRamp: -9, wave: 9 });
  assert.equal(wild.baseFreq, 1);
  assert.equal(wild.freqRamp, -1);
  assert.equal(wild.wave, 0);
  let params = generate("random", seededRandom(3));
  for (let round = 0; round < 50; round++) params = mutate(params, seededRandom(round));
  for (const [key, value] of Object.entries(params)) assert.ok(value >= -1 && value <= 3, `${key}=${value}`);
});
