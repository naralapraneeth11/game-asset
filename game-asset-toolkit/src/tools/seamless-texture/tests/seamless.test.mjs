import { test } from "node:test";
import assert from "node:assert/strict";
import { evenLighting, mirrorTile, offsetBlend, seamScore } from "../seamless.ts";

/** A non-tiling texture: noise over a strong diagonal gradient. */
function texture(width, height, seed = 7) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    seed = (seed * 16807) % 2147483647;
    const noise = (seed / 2147483647) * 40, g = (x / width) * 160 + (y / height) * 60, at = (y * width + x) * 4;
    data.set([g + noise, g * 0.8 + noise, 80 + noise, 255], at);
  }
  return data;
}

test("offsetBlend removes the wrap-around seam", () => {
  const source = texture(128, 96);
  assert.ok(seamScore(source, 128, 96) > 3, "the source has a visible seam");
  const out = offsetBlend(source, 128, 96, 0.25);
  assert.ok(seamScore(out, 128, 96) < 1.3, `seam score ${seamScore(out, 128, 96)}`);
  assert.equal(out.length, source.length);
  assert.throws(() => offsetBlend(source, 128, 96, 0.9));
});

test("offsetBlend leaves no hidden seam in the middle", () => {
  const out = offsetBlend(texture(128, 128), 128, 128, 0.25);
  const columnJump = (x) => { let sum = 0; for (let y = 0; y < 128; y++) sum += Math.abs(out[(y * 128 + x - 1) * 4] - out[(y * 128 + x) * 4]); return sum / 128; };
  const jumps = Array.from({ length: 127 }, (_, index) => columnJump(index + 1)).sort((a, b) => a - b);
  assert.ok(jumps[126] < jumps[63] * 1.6, `largest column jump ${jumps[126]} vs median ${jumps[63]}`);
});

test("mirrorTile doubles the size and tiles perfectly", () => {
  const out = mirrorTile(texture(10, 6), 10, 6);
  assert.equal(out.width, 20);
  assert.equal(out.height, 12);
  assert.equal(seamScore(out.data, 20, 12), 0);
});

test("evenLighting flattens a brightness ramp but keeps detail", () => {
  const source = texture(96, 96);
  const out = evenLighting(source, 96, 96, 1);
  const columnMean = (data, x) => { let sum = 0; for (let y = 0; y < 96; y++) sum += data[(y * 96 + x) * 4]; return sum / 96; };
  const spread = (data) => columnMean(data, 90) - columnMean(data, 5);
  assert.ok(Math.abs(spread(out)) < Math.abs(spread(source)) * 0.4, `ramp ${spread(source).toFixed(1)} → ${spread(out).toFixed(1)}`);
});
