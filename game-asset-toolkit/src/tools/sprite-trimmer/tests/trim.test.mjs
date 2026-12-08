import { test } from "node:test";
import assert from "node:assert/strict";
import { addOutline, alphaBounds, canvasSize, checkTrimSettings, planSprite, unionBounds, TRIM_DEFAULTS } from "../trim.ts";

/** A w × h RGBA image with opaque white pixels at the given [x, y] points. */
function image(width, height, points, alpha = 255) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (const [x, y] of points) data.set([255, 255, 255, alpha], (y * width + x) * 4);
  return data;
}
const opaque = (data, width, x, y) => data[(y * width + x) * 4 + 3] === 255;

test("alphaBounds finds the visible box and respects the threshold", () => {
  assert.deepEqual(alphaBounds(image(8, 8, [[2, 3], [5, 6]]), 8, 8, 0), { x: 2, y: 3, width: 4, height: 4 });
  assert.equal(alphaBounds(image(4, 4, []), 4, 4, 0), null);
  // A faint pixel (alpha 10) is ignored above threshold 20.
  assert.equal(alphaBounds(image(4, 4, [[1, 1]], 10), 4, 4, 20), null);
});

test("unionBounds covers every frame and skips empty ones", () => {
  assert.deepEqual(unionBounds([{ x: 2, y: 2, width: 2, height: 2 }, null, { x: 0, y: 3, width: 1, height: 3 }]), { x: 0, y: 2, width: 4, height: 4 });
  assert.equal(unionBounds([null]), null);
});

test("canvasSize rules", () => {
  assert.deepEqual(canvasSize(5, 9, "fit"), { width: 5, height: 9 });
  assert.deepEqual(canvasSize(5, 9, "square"), { width: 9, height: 9 });
  assert.deepEqual(canvasSize(5, 9, "pot"), { width: 8, height: 16 });
  assert.deepEqual(canvasSize(5, 9, "multiple4"), { width: 8, height: 12 });
  assert.deepEqual(canvasSize(16, 16, "pot"), { width: 16, height: 16 });
});

test("planSprite leaves room for outline and padding, centered", () => {
  const crop = { x: 3, y: 4, width: 5, height: 3 };
  const plan = planSprite(crop, { ...TRIM_DEFAULTS, padding: 2, outline: true, outlineWidth: 1, canvas: "square" });
  // Content is 5 + 2·3 = 11 by 3 + 2·3 = 9, squared to 11.
  assert.equal(plan.width, 11);
  assert.equal(plan.height, 11);
  assert.equal(plan.drawX, 3);
  assert.equal(plan.drawY, 4);
});

test("addOutline: pixel-art style skips corners, round style fills them", () => {
  const width = 5, height = 5;
  const square = image(width, height, [[2, 2]]);
  addOutline(square, width, height, 1, [0, 0, 0], false, 0);
  assert.ok(opaque(square, width, 2, 1) && opaque(square, width, 1, 2) && opaque(square, width, 3, 2) && opaque(square, width, 2, 3));
  assert.ok(!opaque(square, width, 1, 1), "no diagonal corner in pixel-art mode");
  // The art itself keeps its color.
  assert.deepEqual([...square.subarray((2 * width + 2) * 4, (2 * width + 2) * 4 + 4)], [255, 255, 255, 255]);
  assert.deepEqual([...square.subarray((1 * width + 2) * 4, (1 * width + 2) * 4 + 4)], [0, 0, 0, 255]);

  const round = image(width, height, [[2, 2]]);
  addOutline(round, width, height, 1, [0, 0, 0], true, 0);
  assert.ok(opaque(round, width, 1, 1), "diagonal filled with round corners");
  const thick = image(width, height, [[2, 2]]);
  addOutline(thick, width, height, 2, [0, 0, 0], false, 0);
  assert.ok(opaque(thick, width, 2, 0) && opaque(thick, width, 1, 1) && !opaque(thick, width, 0, 0));
});

test("addOutline blends soft edge pixels over the outline color", () => {
  const data = image(3, 1, [[0, 0]]);
  data.set([255, 255, 255, 128], 4); // half-transparent white next to the art
  addOutline(data, 3, 1, 1, [0, 0, 0], false, 200);
  assert.deepEqual([...data.subarray(4, 8)], [128, 128, 128, 255]);
});

test("checkTrimSettings validates ranges and colors", () => {
  assert.doesNotThrow(() => checkTrimSettings(TRIM_DEFAULTS));
  assert.throws(() => checkTrimSettings({ ...TRIM_DEFAULTS, padding: -1 }), /Padding/);
  assert.throws(() => checkTrimSettings({ ...TRIM_DEFAULTS, outlineColor: "red" }), /hex/);
});
