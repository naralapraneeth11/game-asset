import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeWav } from "../../audio-kit/wav.ts";
import { EDIT_DEFAULTS, renderEdit, sniffSampleRate } from "../edit.ts";

const tone = (length, amplitude = 0.25) => Float32Array.from({ length }, (_, index) => Math.sin(index / 10) * amplitude);
const peakDb = (channels) => 20 * Math.log10(Math.max(...channels.flatMap((channel) => [...channel].map(Math.abs))));

test("renderEdit cuts the selection and normalizes to -1 dB", () => {
  const result = renderEdit([tone(48000)], 48000, { ...EDIT_DEFAULTS, start: 1000, end: 25000, normalize: true });
  assert.equal(result.channels[0].length, 24000);
  assert.ok(Math.abs(peakDb(result.channels) + 1) < 0.01);
  assert.equal(result.loop, null);
});

test("renderEdit loops: shorter by the crossfade, with loop points", () => {
  const result = renderEdit([tone(48000), tone(48000)], 48000, { ...EDIT_DEFAULTS, start: 0, end: 48000, loop: true, crossfadeMs: 250 });
  assert.equal(result.channels[0].length, 48000 - 12000);
  assert.deepEqual(result.loop, { start: 0, end: 36000 });
  assert.equal(result.channels.length, 2);
});

test("renderEdit shortens an oversized crossfade and warns", () => {
  const result = renderEdit([tone(1000)], 1000, { ...EDIT_DEFAULTS, start: 0, end: 1000, loop: true, crossfadeMs: 5000 });
  assert.equal(result.channels[0].length, 500);
  assert.match(result.warnings[0], /shortened/);
});

test("renderEdit warns about clipping and mixes to mono", () => {
  const result = renderEdit([tone(1000, 0.9), tone(1000, 0.9)], 1000, { ...EDIT_DEFAULTS, start: 0, end: 1000, gainDb: 12, mono: true });
  assert.equal(result.channels.length, 1);
  assert.equal(result.clipped, true);
  assert.throws(() => renderEdit([tone(10)], 1000, { ...EDIT_DEFAULTS, start: 5, end: 6 }), /Select/);
});

test("sniffSampleRate reads WAV, FLAC, Ogg Vorbis, Opus and MP3 headers", () => {
  assert.equal(sniffSampleRate(encodeWav({ channels: [tone(10)], sampleRate: 32000, bitDepth: 16 })), 32000);
  const flac = new Uint8Array(42); flac.set([0x66, 0x4c, 0x61, 0x43]); flac[18] = 0x0a; flac[19] = 0xc4; flac[20] = 0x42; // 44100 Hz
  assert.equal(sniffSampleRate(flac), 44100);
  const ogg = new Uint8Array(80); ogg.set([..."OggS"].map((c) => c.charCodeAt(0))); const at = 28;
  ogg.set([1, ..."vorbis"].map((c) => (typeof c === "number" ? c : c.charCodeAt(0))), at);
  new DataView(ogg.buffer).setUint32(at + 12, 22050, true);
  assert.equal(sniffSampleRate(ogg), 22050);
  const opus = new Uint8Array(64); opus.set([..."OggS"].map((c) => c.charCodeAt(0))); opus.set([..."OpusHead"].map((c) => c.charCodeAt(0)), 28);
  assert.equal(sniffSampleRate(opus), 48000);
  const mp3 = new Uint8Array(16); mp3.set([0xff, 0xfb, 0x90, 0x64]); // MPEG-1 Layer III, 44.1 kHz
  assert.equal(sniffSampleRate(mp3), 44100);
  assert.equal(sniffSampleRate(new Uint8Array(16)), null);
});
