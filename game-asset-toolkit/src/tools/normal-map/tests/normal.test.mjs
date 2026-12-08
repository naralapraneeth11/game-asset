import { test } from "node:test";
import assert from "node:assert/strict";
import { bevelHeight, brightnessHeight, heightField, normalMap, shade, opaqueWarning, NORMAL_DEFAULTS } from "../normal.ts";

function disc(size = 32, radius = 12) {
  const rgba = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if ((x - size / 2) ** 2 + (y - size / 2) ** 2 < radius ** 2) rgba.set([200, 200, 200, 255], (y * size + x) * 4);
  return rgba;
}
const pixel = (data, size, x, y) => [...data.subarray((y * size + x) * 4, (y * size + x) * 4 + 4)];

test("a flat image gives flat normals", () => {
  const rgba = new Uint8ClampedArray(16 * 16 * 4).fill(180);
  const n = normalMap(brightnessHeight(rgba, 16, 16, false), rgba, 16, 16, 5, "opengl", true);
  assert.deepEqual(pixel(n, 16, 8, 8), [128, 128, 255, 180]);
});

test("bevel normals face outward; OpenGL green is up, DirectX flips it", () => {
  const rgba = disc();
  const field = heightField(rgba, 32, 32, { ...NORMAL_DEFAULTS, source: "bevel", blur: 0 });
  const gl = normalMap(field, rgba, 32, 32, 3, "opengl", false);
  const dx = normalMap(field, rgba, 32, 32, 3, "directx", false);
  assert.ok(pixel(gl, 32, 6, 16)[0] < 64, "left edge faces left");
  assert.ok(pixel(gl, 32, 26, 16)[0] > 192, "right edge faces right");
  assert.ok(pixel(gl, 32, 16, 6)[1] > 192, "top edge faces up in OpenGL");
  assert.ok(pixel(dx, 32, 16, 6)[1] < 64, "and down in DirectX");
  assert.deepEqual(pixel(gl, 32, 16, 16).slice(0, 3), [128, 128, 255], "the plateau is flat");
  assert.deepEqual(pixel(gl, 32, 0, 0), [128, 128, 255, 0], "transparent pixels are flat and stay transparent");
});

test("bevelHeight rises from 0 at the edge to 1 inside the bevel", () => {
  const field = bevelHeight(disc(), 32, 32, 4, false);
  assert.equal(field[0], 0);
  assert.ok(Math.abs(field[16 * 32 + 16] - 1) < 1e-6);
  assert.ok(field[16 * 32 + 5] > 0 && field[16 * 32 + 5] < 1);
});

test("shade lights faces turned toward the light", () => {
  const rgba = disc();
  const n = normalMap(heightField(rgba, 32, 32, { ...NORMAL_DEFAULTS, source: "bevel", blur: 0 }), rgba, 32, 32, 3, "opengl", false);
  const out = new Uint8ClampedArray(rgba.length);
  shade(rgba, n, 32, 32, -40, 16, 10, 0.1, "opengl", out); // light far to the left
  assert.ok(pixel(out, 32, 6, 16)[0] > pixel(out, 32, 26, 16)[0] + 40, "left edge brighter than right edge");
});

test("opaqueWarning only applies when the bevel shapes the height", () => {
  assert.equal(opaqueWarning({ ...NORMAL_DEFAULTS, source: "brightness" }), null);
  assert.match(opaqueWarning(NORMAL_DEFAULTS), /turn on Tileable/);
  assert.doesNotMatch(opaqueWarning({ ...NORMAL_DEFAULTS, source: "bevel", wrap: true }), /Tileable/);
});
