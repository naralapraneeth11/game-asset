import { test } from "node:test";
import assert from "node:assert/strict";
import { LEVEL_DEFAULTS, LEVEL_RANGE, channelWeights, deinterleave, interleave, kWeighting, level, limitPeaks, measure, planLevel, truePeak } from "../loudness.ts";

const near = (actual, expected, tolerance, label) => assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} is not within ${tolerance} of ${expected}`);
const db = (linear) => 20 * Math.log10(linear);
const amp = (dbfs) => 10 ** (dbfs / 20);

/** A sine of `seconds` at `dbfs` peak, one copy per channel. */
function sine(seconds, dbfs, { rate = 48000, frequency = 1000, channels = 2, phase = 0 } = {}) {
  const out = new Float32Array(Math.round(seconds * rate));
  for (let n = 0; n < out.length; n++) out[n] = amp(dbfs) * Math.sin((2 * Math.PI * frequency * n) / rate + phase);
  return Array.from({ length: channels }, () => out.slice());
}

const join = (...parts) => parts[0].map((_, channel) => {
  const out = new Float32Array(parts.reduce((total, part) => total + part[channel].length, 0));
  let at = 0;
  for (const part of parts) { out.set(part[channel], at); at += part[channel].length; }
  return out;
});

/** Deterministic noise with a few sharp spikes, so limiting has work to do. */
function spikyNoise(seconds, rate = 48000, channels = 2) {
  let seed = 7;
  const random = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32) * 2 - 1;
  return Array.from({ length: channels }, () => {
    const out = new Float32Array(Math.round(seconds * rate));
    for (let n = 0; n < out.length; n++) out[n] = 0.05 * random() + (n % 9600 < 40 ? 0.6 * Math.sin(n * 0.7) : 0);
    return out;
  });
}

test("K-weighting matches the BS.1770 coefficients at 48 kHz", () => {
  const [shelf, highpass] = kWeighting(48000);
  near(shelf.b0, 1.53512485958697, 1e-9, "shelf b0");
  near(shelf.b1, -2.69169618940638, 1e-9, "shelf b1");
  near(shelf.b2, 1.19839281085285, 1e-9, "shelf b2");
  near(shelf.a1, -1.69065929318241, 1e-9, "shelf a1");
  near(shelf.a2, 0.73248077421585, 1e-9, "shelf a2");
  assert.deepEqual([highpass.b0, highpass.b1, highpass.b2], [1, -2, 1]);
  near(highpass.a1, -1.99004745483398, 1e-9, "high pass a1");
  near(highpass.a2, 0.99007225036621, 1e-9, "high pass a2");
});

test("a 1 kHz stereo sine at −23 dBFS reads −23 LUFS at 48 and 44.1 kHz (EBU Tech 3341 case 1)", () => {
  for (const rate of [48000, 44100]) {
    const result = measure(sine(20, -23, { rate }), rate);
    near(result.integrated, -23, 0.1, `integrated at ${rate}`);
    near(result.momentaryMax, -23, 0.1, `momentary max at ${rate}`);
    near(result.truePeak, -23, 0.05, `true peak at ${rate}`);
    near(result.duration, 20, 1e-6, "duration");
  }
});

test("gating ignores quiet passages (EBU Tech 3341 case 3)", () => {
  const result = measure(join(sine(10, -36), sine(60, -23), sine(10, -36)), 48000);
  near(result.integrated, -23, 0.1, "integrated");
});

test("a full-scale 997 Hz mono sine reads −3.01 LUFS", () => {
  near(measure(sine(5, 0, { frequency: 997, channels: 1 }), 48000).integrated, -3.01, 0.05, "integrated");
});

test("5.1 weighting leaves out the LFE and counts surrounds 1.41 times", () => {
  assert.deepEqual(channelWeights(6), [1, 1, 1, 0, 1.41, 1.41]);
  assert.deepEqual(channelWeights(2), [1, 1]);
  const [tone] = sine(5, -20, { channels: 1 });
  const silent = new Float32Array(tone.length);
  const only = (index) => Array.from({ length: 6 }, (_, channel) => (channel === index ? tone : silent));
  assert.equal(measure(only(3), 48000).integrated, -Infinity);
  near(measure(only(4), 48000).integrated - measure(only(0), 48000).integrated, 10 * Math.log10(1.41), 0.01, "surround weight");
});

test("true peak finds the peak between samples", () => {
  // A quarter-sample-rate sine at 45° lands every sample at ±0.707, but the wave itself reaches 1.0.
  const channels = sine(1, 0, { frequency: 12000, channels: 1, phase: Math.PI / 4 });
  // Fade the ends so the abrupt start and stop don't ring.
  for (let n = 0; n < 480; n++) { channels[0][n] *= n / 480; channels[0][channels[0].length - 1 - n] *= n / 480; }
  const result = measure(channels, 48000);
  near(result.samplePeak, -3.01, 0.01, "sample peak");
  near(result.truePeak, 0, 0.05, "true peak");
  near(db(truePeak(channels, 48000)), result.truePeak, 1e-9, "truePeak()");
});

test("a sound shorter than 400 ms is measured inside one 400 ms window, like a meter", () => {
  const result = measure(sine(0.1, -20), 48000);
  near(result.momentaryMax, -20 + 10 * Math.log10(0.1 / 0.4), 0.1, "momentary max");
  assert.equal(result.integrated, result.momentaryMax);
});

test("silence measures as silent and leveling leaves it alone", () => {
  const silent = [new Float32Array(48000)];
  const result = measure(silent, 48000);
  assert.equal(result.integrated, -Infinity);
  assert.equal(result.momentaryMax, -Infinity);
  assert.equal(planLevel(result, { ...LEVEL_DEFAULTS, enabled: true }).silent, true);
  const { channels, report } = level(silent, 48000, { ...LEVEL_DEFAULTS, enabled: true });
  assert.equal(report.gain, 0);
  assert.ok(channels[0].every((value) => value === 0));
  assert.match(report.warnings[0], /silent/);
});

test("planLevel turns sounds up or down, limits or lowers over the ceiling, and caps boost and limiting", () => {
  const base = { integrated: -30, momentaryMax: -24, truePeak: -12, samplePeak: -12, duration: 1 };
  const settings = { ...LEVEL_DEFAULTS, enabled: true, target: -16, ceiling: -1 };
  assert.deepEqual(planLevel(base, settings), { gain: 8, limit: 0, short: 0, silent: false });
  assert.deepEqual(planLevel(base, { ...settings, measure: "whole", target: -18 }), { gain: 12, limit: 1, short: 0, silent: false });
  assert.deepEqual(planLevel(base, { ...settings, measure: "whole", target: -18, peaks: "lower" }), { gain: 11, limit: 0, short: 1, silent: false });
  assert.deepEqual(planLevel({ ...base, momentaryMax: -10 }, settings), { gain: -6, limit: 0, short: 0, silent: false });
  const quiet = planLevel({ ...base, momentaryMax: -70, truePeak: -60 }, settings);
  assert.equal(quiet.gain, LEVEL_RANGE.boost);
  assert.equal(quiet.short, 54 - LEVEL_RANGE.boost);
  const spiky = planLevel({ ...base, truePeak: 6 }, settings);
  assert.equal(spiky.limit, LEVEL_RANGE.limit);
  assert.equal(spiky.gain, 8 - (15 - LEVEL_RANGE.limit));
});

test("limitPeaks holds every oversampled peak at the ceiling and leaves quiet audio untouched", () => {
  const channels = spikyNoise(2);
  const reduction = limitPeaks(channels, 48000, amp(-6));
  assert.ok(reduction > 0);
  assert.ok(db(truePeak(channels, 48000)) <= -6 + 0.05, `true peak ${db(truePeak(channels, 48000))}`);
  // One spike a second in: everything before its look-ahead comes through unchanged.
  const [tone] = sine(2, -30, { channels: 1 });
  for (let n = 48000; n < 48040; n++) tone[n] = 0.9;
  const before = tone.slice();
  limitPeaks([tone], 48000, amp(-1));
  assert.deepEqual(tone.subarray(0, 47800), before.subarray(0, 47800));
  assert.ok(db(truePeak([tone], 48000)) <= -1 + 0.05);
  const quiet = sine(1, -20);
  const copy = quiet.map((channel) => channel.slice());
  assert.equal(limitPeaks(quiet, 48000, amp(-1)), 0);
  assert.deepEqual(quiet, copy);
});

test("level lands on the target with peaks under the ceiling", () => {
  const settings = { ...LEVEL_DEFAULTS, enabled: true, measure: "whole", target: -16, ceiling: -1 };
  const source = spikyNoise(3);
  const { channels, report } = level(source, 48000, settings);
  near(report.after.integrated, -16, 0.1, "integrated after");
  assert.ok(report.after.truePeak <= -1 + 0.05, `true peak ${report.after.truePeak}`);
  assert.ok(report.limited > 0);
  near(measure(channels, 48000).integrated, report.after.integrated, 1e-9, "report matches the channels");
  assert.ok(source[0].some((value, index) => value !== channels[0][index]), "returns new channels");
});

test("turning down instead of limiting keeps the waveform clean and reports the shortfall", () => {
  const { report } = level(spikyNoise(3), 48000, { ...LEVEL_DEFAULTS, enabled: true, measure: "whole", target: -12, ceiling: -1, peaks: "lower" });
  assert.equal(report.limited, 0);
  near(report.after.truePeak, -1, 0.02, "true peak at the ceiling");
  assert.ok(report.after.integrated < -12.5);
  assert.match(report.warnings[0], /under the target/);
});

test("a click that limiting cannot make louder stays clean instead of being crushed", () => {
  // 15 ms click: almost all of it is peak, so limiting only takes loudness away.
  const click = new Float32Array(720);
  for (let n = 0; n < click.length; n++) click[n] = 0.1 * Math.sin((2 * Math.PI * 2000 * n) / 48000) * Math.exp(-n / 150);
  const { report } = level([click], 48000, { ...LEVEL_DEFAULTS, enabled: true, target: -16 });
  assert.ok(report.limited < 1, `limited ${report.limited}`);
  assert.ok(report.after.truePeak <= -1 + 0.05);
  assert.ok(report.warnings.some((warning) => /distort/.test(warning)));
});

test("interleave and deinterleave round-trip", () => {
  const channels = [Float32Array.of(1, 2, 3), Float32Array.of(4, 5, 6)];
  const mixed = interleave(channels);
  assert.deepEqual([...mixed], [1, 4, 2, 5, 3, 6]);
  assert.deepEqual(deinterleave(mixed, 2), channels);
});
