import { test } from "node:test";
import assert from "node:assert/strict";
import gifenc from "gifenc";
import { parseGIF, decompressFrames } from "gifuct-js";
import { checkSettings, frameDelays, playOrder, repeatField, ANIMATOR_DEFAULTS } from "../animation.ts";
import { planPalette, writeGif } from "../palette.ts";

/** A w × h RGBA frame filled by `paint(x, y)` returning [r, g, b, a]. */
function frame(width, height, paint) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(paint(x, y), (y * width + x) * 4);
  return data;
}

test("playOrder: forward, reverse and ping-pong without doubled ends", () => {
  assert.deepEqual(playOrder(4, false, false), [0, 1, 2, 3]);
  assert.deepEqual(playOrder(4, true, false), [3, 2, 1, 0]);
  assert.deepEqual(playOrder(4, false, true), [0, 1, 2, 3, 2, 1]);
  assert.deepEqual(playOrder(4, true, true), [3, 2, 1, 0, 1, 2]);
  assert.deepEqual(playOrder(2, false, true), [0, 1]);
  assert.deepEqual(playOrder(0, false, false), []);
});

test("frameDelays: 10 ms steps that add up to the exact duration", () => {
  const delays = frameDelays(12, 12);
  assert.ok(delays.every((delay) => delay % 10 === 0 && delay >= 20));
  assert.equal(delays.reduce((a, b) => a + b, 0), 1000);
  assert.deepEqual(frameDelays(3, 10), [100, 100, 100]);
  // 60 fps is clamped to the 50 fps browsers actually play.
  assert.deepEqual(frameDelays(2, 60), [20, 20]);
  assert.throws(() => frameDelays(2, 0));
});

test("repeatField maps loop choices to gifenc's repeat count", () => {
  assert.equal(repeatField("forever", 3), 0);
  assert.equal(repeatField("once", 3), -1);
  assert.equal(repeatField("count", 3), 2);
  assert.throws(() => repeatField("count", 1));
});

test("checkSettings rejects oversized output and warns above 50 fps", () => {
  assert.deepEqual(checkSettings(ANIMATOR_DEFAULTS, 32, 32, 8), []);
  assert.equal(checkSettings({ ...ANIMATOR_DEFAULTS, fps: 60 }, 32, 32, 8).length, 1);
  assert.throws(() => checkSettings({ ...ANIMATOR_DEFAULTS, scale: 8 }, 512, 512, 2), /2048/);
  assert.throws(() => checkSettings(ANIMATOR_DEFAULTS, 16, 16, 301), /300/);
});

test("pixel art round-trips through GIF exactly, with transparency", () => {
  const colors = [[255, 0, 0, 255], [0, 128, 255, 255], [20, 20, 20, 255], [0, 0, 0, 0]];
  const frames = [0, 1, 2].map((shift) => frame(6, 5, (x, y) => colors[(x + y + shift) % colors.length]));
  const { plan, index } = planPalette(frames, 128, () => { throw new Error("quantizer must not run for small palettes"); });
  assert.equal(plan.exact, true);
  assert.equal(plan.transparent, true);
  assert.equal(plan.palette.length, 4);

  const order = playOrder(3, false, true);
  const delays = frameDelays(order.length, 10);
  const bytes = writeGif(gifenc.GIFEncoder(), frames.map(index), order, 6, 5, plan, delays, repeatField("forever", 0));
  const decoded = decompressFrames(parseGIF(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)), true);
  assert.equal(decoded.length, order.length);
  decoded.forEach((gifFrame, step) => {
    assert.equal(gifFrame.delay, delays[step]);
    const source = frames[order[step]];
    for (let at = 0; at < source.length; at += 4) {
      if (source[at + 3] < 128) assert.equal(gifFrame.patch[at + 3], 0, "transparent pixel");
      else assert.deepEqual([...gifFrame.patch.subarray(at, at + 4)], [...source.subarray(at, at + 3), 255]);
    }
  });
});

test("more than 255 colors falls back to the quantizer and stays in range", () => {
  const big = frame(20, 20, (x, y) => [x * 12, y * 12, (x * y) % 256, 255]);
  const { plan, index } = planPalette([big], 128, (rgba, max) => gifenc.quantize(rgba, max, { format: "rgb565" }));
  assert.equal(plan.exact, false);
  assert.equal(plan.transparent, false);
  assert.ok(plan.palette.length <= 256);
  const indexed = index(big);
  assert.ok(indexed.every((value) => value < plan.palette.length));
});

test("a fully transparent selection is reported, not encoded", () => {
  const empty = frame(4, 4, () => [0, 0, 0, 0]);
  assert.throws(() => planPalette([empty], 128, () => []), /transparent/);
});
