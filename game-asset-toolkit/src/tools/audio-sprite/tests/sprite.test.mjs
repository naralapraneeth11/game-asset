import { test } from "node:test";
import assert from "node:assert/strict";
import { howlerJson, layoutSprite, measureLag, phaserJson, pixiJson, snippets, spriteKeys, toChannels, trimSilence } from "../sprite.ts";

const tone = (seconds, rate, { frequency = 440, amplitude = 0.5, lead = 0, tail = 0 } = {}) => {
  const out = new Float32Array(Math.round((lead + seconds + tail) * rate));
  const from = Math.round(lead * rate), to = from + Math.round(seconds * rate);
  for (let n = from; n < to; n++) out[n] = amplitude * Math.sin((2 * Math.PI * frequency * (n - from)) / rate);
  return out;
};

test("toChannels mixes stereo to mono and copies mono to stereo", () => {
  const [mono] = toChannels([Float32Array.of(1, 0), Float32Array.of(0, 1)], 1);
  assert.deepEqual([...mono], [0.5, 0.5]);
  const stereo = toChannels([Float32Array.of(0.25, -0.25)], 2);
  assert.equal(stereo.length, 2);
  assert.deepEqual([...stereo[1]], [0.25, -0.25]);
  assert.notEqual(stereo[0], stereo[1], "copies, not shared buffers");
});

test("trimSilence keeps a 5 ms pad and empties silent sounds", () => {
  const rate = 1000;
  const [trimmed] = trimSilence([tone(0.1, rate, { lead: 0.2, tail: 0.3 })], 5);
  assert.ok(Math.abs(trimmed.length - (100 + 10)) <= 2, `length ${trimmed.length}`);
  assert.equal(trimSilence([new Float32Array(100)], 5)[0].length, 0);
});

test("layoutSprite starts every sound on a whole millisecond with the gap after each", () => {
  const rate = 44100;
  const sounds = [
    { key: "a", channels: [tone(0.1234, rate, { lead: 0.05 })], loop: false },
    { key: "b", channels: [tone(0.2, rate), tone(0.2, rate)], loop: false },
    { key: "music", channels: [tone(1, rate, { lead: 0.1 })], loop: true },
  ];
  const { channels, entries, seconds } = layoutSprite(sounds, { sampleRate: rate, channels: 1, gap: 0.5, trim: true });
  assert.equal(channels.length, 1);
  assert.equal(entries[0].start, 0);
  for (const entry of entries) assert.equal(Math.round(entry.start * 1000), entry.start * 1000, `${entry.key} starts on a millisecond`);
  for (let i = 1; i < entries.length; i++) assert.ok(entries[i].startFrame >= entries[i - 1].startFrame + entries[i - 1].frames + Math.round(0.5 * rate), "gap between sounds");
  // "a" was trimmed (lead silence gone, 5 ms pad kept); the loop keeps its leading silence.
  assert.ok(entries[0].frames < Math.round(0.1234 * rate) + Math.round(0.011 * rate));
  assert.equal(entries[2].frames, Math.round(1.1 * rate));
  assert.ok(Math.abs(seconds - (entries[2].end + 0.5)) < 0.001, "trailing gap");
  // The sound is where the map says.
  const at = entries[1].startFrame;
  assert.ok(Math.abs(channels[0][at + 100] - tone(0.2, rate)[100]) < 1e-6);
});

test("keys are clean and unique", () => {
  assert.deepEqual(spriteKeys(["Laser Shot.wav", "laser shot.ogg", "coin!.mp3", "-.wav", "jump.wav"]), ["Laser_Shot", "laser_shot_2", "coin", "sound", "jump"]);
});

test("engine maps: Howler in ms with loop flags, Phaser and PixiJS in seconds", () => {
  const entries = [{ key: "hit", start: 0, end: 0.2504, loop: false, startFrame: 0, frames: 11043 }, { key: "music", start: 0.751, end: 2.75, loop: true, startFrame: 33119, frames: 88200 }];
  assert.deepEqual(howlerJson(["s.ogg", "s.mp3"], entries), { src: ["s.ogg", "s.mp3"], sprite: { hit: [0, 251], music: [751, 1999, true] } });
  assert.deepEqual(phaserJson(["s.ogg"], entries), { resources: ["s.ogg"], spritemap: { hit: { start: 0, end: 0.25, loop: false }, music: { start: 0.751, end: 2.75, loop: true } } });
  assert.deepEqual(pixiJson(entries), { sprites: { hit: { start: 0, end: 0.25 }, music: { start: 0.751, end: 2.75 } } });
  const code = snippets("sfx", ["sfx.ogg", "sfx.mp3"], "hit");
  assert.match(code.howler, /sfx\.play\("hit"\)/);
  assert.match(code.phaser, /load\.audioSprite\("sfx", "sfx\.phaser\.json", \["sfx\.ogg", "sfx\.mp3"\]\)/);
  assert.match(code.pixi, /sound\.play\("sfx", "hit"\)/);
});

test("measureLag finds a shifted sound and ignores silence", () => {
  const rate = 44100;
  let seed = 9;
  const sound = Float32Array.from({ length: 4410 }, (_, i) => (((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32) - 0.5) * Math.exp(-i / 1500));
  const decoded = new Float32Array(rate);
  for (const shift of [37, -512, 0, 1290]) {
    decoded.fill(0); decoded.set(sound, 10000 + shift);
    assert.equal(measureLag(sound, decoded, 10000, 1300), shift, `shift ${shift}`);
  }
  assert.equal(measureLag(new Float32Array(500), decoded, 10000, 100), null);
});

test("measureLag prefers the smallest shift when a pure tone matches one cycle later too", () => {
  const rate = 44100;
  const sound = tone(0.1, rate, { frequency: 441 }); // exactly 100 samples per cycle
  const decoded = new Float32Array(rate);
  decoded.set(sound, 10000 + 30);
  decoded.set(sound.subarray(0, 3000), 10000 + 30); // same signal; lags 30, 130, -70… all fit
  assert.equal(measureLag(sound, decoded, 10000, 1300), 30);
});
