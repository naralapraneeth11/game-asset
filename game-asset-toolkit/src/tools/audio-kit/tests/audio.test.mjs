import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeWav } from "../wav.ts";
import { applyFades, audibleRange, downsample, mixToMono, nearestZeroCrossing, seamlessLoop } from "../dsp.ts";

const text = (bytes, at, length) => String.fromCharCode(...bytes.subarray(at, at + length));
const ramp = (length) => Float32Array.from({ length }, (_, index) => index / length);

test("encodeWav writes a valid 16-bit PCM header and samples", () => {
  const left = new Float32Array([0, 1, -1, 0.5]), right = new Float32Array([0, -1, 1, -0.5]);
  const wav = encodeWav({ channels: [left, right], sampleRate: 44100, bitDepth: 16 });
  const view = new DataView(wav.buffer);
  assert.equal(text(wav, 0, 4), "RIFF");
  assert.equal(view.getUint32(4, true), wav.length - 8);
  assert.equal(text(wav, 8, 4), "WAVE");
  assert.equal(view.getUint16(22, true), 2);
  assert.equal(view.getUint32(24, true), 44100);
  assert.equal(view.getUint32(28, true), 44100 * 4);
  assert.equal(text(wav, 36, 4), "data");
  assert.equal(view.getUint32(40, true), 16);
  // Interleaved L R L R…, full scale on both sides.
  assert.deepEqual([0, 1, 2, 3].map((i) => view.getInt16(44 + i * 2, true)), [0, 0, 32767, -32768]);
});

test("encodeWav 8-bit is unsigned and clamps out-of-range samples", () => {
  const wav = encodeWav({ channels: [new Float32Array([-2, 0, 2, NaN])], sampleRate: 22050, bitDepth: 8 });
  assert.deepEqual([...wav.subarray(44, 48)], [0, 128, 255, 128]);
});

test("encodeWav adds a smpl loop chunk with an inclusive end", () => {
  const wav = encodeWav({ channels: [ramp(1000)], sampleRate: 48000, bitDepth: 16, loop: { start: 0, end: 1000 } });
  const view = new DataView(wav.buffer);
  assert.equal(text(wav, 36, 4), "smpl");
  assert.equal(view.getUint32(40, true), 60);
  assert.equal(view.getUint32(44 + 28, true), 1); // one loop
  assert.equal(view.getUint32(44 + 36 + 8, true), 0);
  assert.equal(view.getUint32(44 + 36 + 12, true), 999);
  assert.equal(text(wav, 104, 4), "data");
  assert.throws(() => encodeWav({ channels: [ramp(10)], sampleRate: 48000, bitDepth: 16, loop: { start: 0, end: 20 } }));
});

test("audibleRange skips quiet edges on any channel", () => {
  const a = new Float32Array(100), b = new Float32Array(100);
  a[20] = 0.5; b[70] = -0.2;
  assert.deepEqual(audibleRange([a, b], -40), { start: 20, end: 71 });
  assert.equal(audibleRange([new Float32Array(10)], -40), null);
});

test("nearestZeroCrossing finds the closest sign change", () => {
  const wave = Float32Array.from({ length: 200 }, (_, index) => Math.sin((index / 50) * Math.PI * 2));
  // The wave crosses zero every 25 samples; the sign flips between samples 100 and 101.
  assert.equal(nearestZeroCrossing([wave], 98, 10), 101);
  // Nothing within reach: the frame is returned unchanged.
  assert.equal(nearestZeroCrossing([wave], 112, 3), 112);
  assert.equal(nearestZeroCrossing([new Float32Array(50).fill(0.5)], 20, 5), 20);
});

test("applyFades shapes both ends", () => {
  const channel = new Float32Array(100).fill(1);
  applyFades([channel], 10, 20, "linear");
  assert.equal(channel[0], 0);
  assert.ok(Math.abs(channel[5] - 0.5) < 1e-6);
  assert.equal(channel[50], 1);
  assert.equal(channel[99], 0);
});

test("seamlessLoop: the end runs straight into the start", () => {
  const source = ramp(1000);
  const [out] = seamlessLoop([source], 100);
  assert.equal(out.length, 900);
  // The first sample is the original sample right after the loop's last one.
  assert.ok(Math.abs(out[0] - source[900]) < 1e-6);
  assert.ok(Math.abs(out[899] - source[899]) < 1e-6);
  // After the crossfade the original plays untouched.
  assert.equal(out[100], source[100]);
  assert.throws(() => seamlessLoop([source], 600), /half/);
});

test("mixToMono averages channels; downsample averages blocks", () => {
  assert.deepEqual([...mixToMono([new Float32Array([1, 0]), new Float32Array([0, 1])])], [0.5, 0.5]);
  assert.deepEqual([...downsample(new Float32Array([1, 3, 5, 7]), 2)], [2, 6]);
});
