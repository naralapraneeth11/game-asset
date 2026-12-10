import { test } from "node:test";
import assert from "node:assert/strict";
import { unzlibSync } from "fflate";
import { MATERIAL_DEFAULTS, MaterialBuilder, blur, buildMaterial, delight, godotMaterial, heightFrom, lighterIsRaised, luminance, occlusionFrom, packMetallicSmoothness, packOrm, roughnessFrom, seamRatio, stretch } from "../material.ts";
import { crc32, encodeGrayPng } from "../png.ts";

const near = (actual, expected, tolerance, label) => assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} is not within ${tolerance} of ${expected}`);
const mean = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;
const corr = (a, b) => {
  const ma = mean(a), mb = mean(b);
  let ab = 0, aa = 0, bb = 0;
  for (let i = 0; i < a.length; i++) { ab += (a[i] - ma) * (b[i] - mb); aa += (a[i] - ma) ** 2; bb += (b[i] - mb) ** 2; }
  return ab / Math.sqrt(aa * bb);
};

/** An opaque RGBA image from a 0–1 gray function. */
function image(width, height, gray) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const v = Math.round(Math.max(0, Math.min(1, gray(x, y))) * 255), at = (y * width + x) * 4;
    rgba[at] = rgba[at + 1] = rgba[at + 2] = v; rgba[at + 3] = 255;
  }
  return rgba;
}

/** Light bricks with thin dark grooves between them, repeating so it tiles; `noise` adds deterministic grain. */
function bricks(width, height, { grooveLight = 0.15, brickLight = 0.75, noise = 0.05 } = {}) {
  let seed = 3;
  const random = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  return image(width, height, (x, y) => {
    const row = Math.floor(y / 16), shift = row % 2 ? 16 : 0;
    const groove = y % 16 < 2 || (x + shift) % 32 < 2;
    return (groove ? grooveLight : brickLight) + (random() - 0.5) * noise;
  });
}

const roll = (rgba, width, height, dx) => {
  const out = new Uint8ClampedArray(rgba.length);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) out.set(rgba.subarray((y * width + x) * 4, (y * width + x) * 4 + 4), (y * width + ((x + dx) % width)) * 4);
  return out;
};

test("blur keeps flat images flat and the average unchanged, wrapping or not", () => {
  const flat = new Float32Array(64 * 32).fill(0.4);
  for (const wrap of [true, false]) assert.ok(blur(flat, 64, 32, 5, wrap).every((value) => Math.abs(value - 0.4) < 1e-6));
  const spike = new Float32Array(64 * 32); spike[0] = 1;
  near(mean(blur(spike, 64, 32, 4, true)), mean(spike), 1e-7, "wrapped blur keeps the mean");
  const wrapped = blur(spike, 64, 32, 4, true);
  assert.ok(wrapped[63] > 0.001 && wrapped[31 * 64] > 0.001, "a wrapped blur spreads across the edges");
  assert.equal(blur(spike, 64, 32, 4, false)[63], 0, "a clamped blur doesn't");
  assert.deepEqual(blur(spike, 64, 32, 0, true), spike);
});

test("stretch maps the 1st–99th percentiles to 0–1", () => {
  const values = Float32Array.from({ length: 1000 }, (_, i) => i / 999);
  values[999] = 50; // one outlier
  const out = stretch(values);
  assert.ok(out[0] === 0 && out[999] === 1);
  near(out[500], 0.5, 0.02, "middle");
  assert.ok(stretch(new Float32Array(10).fill(0.3)).every((value) => value === 0.5), "flat input reads as mid-gray");
});

test("lighter is raised for dark cracks in a light surface, darker for light mortar between dark bricks", () => {
  const dark = bricks(128, 128), light = bricks(128, 128, { grooveLight: 0.9, brickLight: 0.35 });
  assert.equal(lighterIsRaised(luminance(dark, 128, 128), 128, 128, true), true);
  assert.equal(lighterIsRaised(luminance(light, 128, 128), 128, 128, true), false);
});

test("height puts bricks above grooves either way round, and auto picks the right way", () => {
  for (const [rgba, label] of [[bricks(128, 128), "dark grooves"], [bricks(128, 128, { grooveLight: 0.9, brickLight: 0.35 }), "light grooves"]]) {
    const maps = buildMaterial(rgba, 128, 128, MATERIAL_DEFAULTS);
    const groove = [], top = [];
    for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) {
      const row = Math.floor(y / 16), shift = row % 2 ? 16 : 0;
      ((y % 16 < 2 || (x + shift) % 32 < 2) ? groove : top).push(maps.heightField[y * 128 + x]);
    }
    assert.ok(mean(top) > mean(groove) + 0.2, `${label}: bricks ${mean(top)} above grooves ${mean(groove)}`);
  }
  const light = luminance(bricks(64, 64), 64, 64);
  const up = heightFrom(light, 64, 64, { detail: 0.5, tileable: true, invert: false }, 1);
  const down = heightFrom(light, 64, 64, { detail: 0.5, tileable: true, invert: true }, 1);
  near(corr(up, down), -1, 1e-6, "invert flips the height");
});

test("with Tileable on, moving the photo just moves every map", () => {
  const rgba = bricks(96, 64), moved = roll(rgba, 96, 64, 37);
  const a = buildMaterial(rgba, 96, 64, MATERIAL_DEFAULTS), b = buildMaterial(moved, 96, 64, MATERIAL_DEFAULTS);
  let worst = 0;
  for (let y = 0; y < 64; y++) for (let x = 0; x < 96; x++) {
    const i = y * 96 + x, j = y * 96 + ((x + 37) % 96);
    worst = Math.max(worst, Math.abs(a.heightField[i] - b.heightField[j]), Math.abs(a.occlusion[i] - b.occlusion[j]), Math.abs(a.roughness[i] - b.roughness[j]), Math.abs(a.normal[i * 4] - b.normal[j * 4]) / 255);
  }
  assert.ok(worst < 0.03, `maps shift with the photo (worst difference ${worst})`);
});

test("shadow detail darkens grooves and pits, not open tops", () => {
  const field = new Float32Array(64 * 64).fill(1);
  for (let y = 28; y < 36; y++) for (let x = 28; x < 36; x++) field[y * 64 + x] = 0; // a pit
  const ao = occlusionFrom(field, 64, 64, { occlusion: 1, reach: 0.1, tileable: true });
  assert.ok(ao[32 * 64 + 32] < 0.7, `pit ${ao[32 * 64 + 32]}`);
  assert.ok(ao[5 * 64 + 5] > 0.98, `open top ${ao[5 * 64 + 5]}`);
  assert.ok(occlusionFrom(field, 64, 64, { occlusion: 0, reach: 0.1, tileable: true }).every((value) => value === 1), "strength 0 is fully open");
});

test("removing the lighting evens out a gradient but keeps detail", () => {
  const rgba = image(128, 64, (x, y) => (0.2 + 0.6 * (x / 127)) * ((x + y) % 8 < 4 ? 1 : 0.8));
  const light = luminance(rgba, 128, 64);
  const side = (pixels, from, to) => { const values = []; for (let y = 0; y < 64; y++) for (let x = from; x < to; x++) values.push(pixels[(y * 128 + x) * 4]); return mean(values); };
  const before = side(rgba, 96, 128) / side(rgba, 0, 32);
  const out = delight(rgba, light, 128, 64, 1, false);
  const after = side(out, 96, 128) / side(out, 0, 32);
  assert.ok(after < before * 0.6, `right/left ratio ${before.toFixed(2)} → ${after.toFixed(2)}`);
  assert.ok(new Set(Array.from({ length: 8 }, (_, x) => out[(10 * 128 + 60 + x) * 4])).size > 1, "the checker detail survives");
  assert.deepEqual(delight(rgba, light, 128, 64, 0, false).filter((_, i) => i % 4 !== 3), rgba.filter((_, i) => i % 4 !== 3), "amount 0 leaves the photo alone");
});

test("roughness follows brightness the chosen way and stays in range", () => {
  const rgba = bricks(64, 64, { noise: 0.4 }), light = luminance(rgba, 64, 64);
  const open = new Float32Array(light.length).fill(1);
  const smoother = roughnessFrom(light, open, 64, 64, { roughness: 0.6, variation: 0.6, brighter: "smoother", tileable: true });
  const rougher = roughnessFrom(light, open, 64, 64, { roughness: 0.6, variation: 0.6, brighter: "rougher", tileable: true });
  assert.ok(corr(smoother, light) < -0.5 && corr(rougher, light) > 0.5);
  for (const values of [smoother, rougher]) assert.ok(values.every((value) => value >= 0.02 && value <= 1));
  const flat = roughnessFrom(light, open, 64, 64, { roughness: 0.4, variation: 0, brighter: "smoother", tileable: true });
  assert.ok(flat.every((value) => Math.abs(value - 0.4) < 1e-6), "no variation means one roughness");
});

test("the engine sets the normal map convention", () => {
  const rgba = image(32, 32, (x, y) => y / 31); // brighter toward the bottom: a slope facing up the image
  const gl = buildMaterial(rgba, 32, 32, { ...MATERIAL_DEFAULTS, tileable: false, engine: "godot" });
  const dx = buildMaterial(rgba, 32, 32, { ...MATERIAL_DEFAULTS, tileable: false, engine: "unreal" });
  const at = (16 * 32 + 16) * 4;
  assert.ok(Math.abs(gl.normal[at + 1] - 128) > 5, "the slope bends the normal");
  near(gl.normal[at + 1] + dx.normal[at + 1], 255, 1, "DirectX flips green");
  near(gl.normal[at], dx.normal[at], 0, "red is the same");
});

test("the builder reuses stages a change doesn't touch", () => {
  const builder = new MaterialBuilder(bricks(64, 64), 64, 64, 1);
  const first = builder.build(MATERIAL_DEFAULTS);
  const rough = builder.build({ ...MATERIAL_DEFAULTS, roughness: 0.3 });
  assert.equal(rough.heightField, first.heightField);
  assert.equal(rough.occlusion, first.occlusion);
  assert.notEqual(rough.roughness, first.roughness);
  const detail = builder.build({ ...MATERIAL_DEFAULTS, detail: 0.9 });
  assert.notEqual(detail.heightField, first.heightField);
  assert.notEqual(detail.normal, first.normal);
  assert.equal(detail.baseColor, first.baseColor);
});

test("seamRatio tells a tiling photo from one that doesn't tile", () => {
  assert.ok(seamRatio(bricks(128, 96), 128, 96) <= 1.1, "repeating bricks tile");
  const gradient = image(128, 96, (x, y) => 0.1 + 0.8 * (x / 127) + 0.02 * Math.sin(y));
  assert.ok(seamRatio(gradient, 128, 96) > 3, "a gradient jumps at the wrap");
});

test("ORM and metallic-smoothness packing, and the Godot material", () => {
  const ao = Float32Array.of(1, 0.5), rough = Float32Array.of(0.2, 1);
  assert.deepEqual([...packOrm(ao, rough)], [255, 51, 0, 255, 128, 255, 0, 255]);
  assert.deepEqual([...packMetallicSmoothness(rough)], [0, 0, 0, 204, 0, 0, 0, 0]);
  const tres = godotMaterial("wall", { baseColor: "wall_basecolor.png", orm: "wall_orm.png", normal: "wall_normal.png" });
  assert.match(tres, /^\[gd_resource type="ORMMaterial3D" load_steps=4 format=3\]/);
  for (const line of ['path="wall_orm.png"', 'orm_texture = ExtResource("2_orm")', "normal_enabled = true"]) assert.ok(tres.includes(line), line);
});

test("16-bit grayscale PNGs decode back to the same values", () => {
  const width = 5, height = 3;
  const values = Float32Array.from({ length: width * height }, (_, i) => i / (width * height - 1));
  for (const depth of [16, 8]) {
    const png = encodeGrayPng(values, width, height, depth);
    assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    const view = new DataView(png.buffer, png.byteOffset);
    assert.equal(String.fromCharCode(...png.subarray(12, 16)), "IHDR");
    assert.equal(view.getUint32(16), width); assert.equal(view.getUint32(20), height);
    assert.equal(png[24], depth); assert.equal(png[25], 0);
    assert.equal(view.getUint32(29), crc32(png, 12, 29), "IHDR CRC");
    const idatLength = view.getUint32(33);
    assert.equal(String.fromCharCode(...png.subarray(37, 41)), "IDAT");
    const raw = unzlibSync(png.subarray(41, 41 + idatLength));
    const bytes = depth / 8, stride = width * bytes, decoded = [];
    for (let y = 0; y < height; y++) {
      const row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)), out = new Uint8Array(stride);
      assert.equal(raw[y * (stride + 1)], 1, "Sub filter");
      for (let i = 0; i < stride; i++) out[i] = (row[i] + (i >= bytes ? out[i - bytes] : 0)) & 255;
      for (let x = 0; x < width; x++) decoded.push(depth === 16 ? (out[x * 2] << 8) | out[x * 2 + 1] : out[x]);
    }
    const max = depth === 16 ? 65535 : 255;
    assert.deepEqual(decoded, Array.from(values, (value) => Math.round(value * max)));
    assert.equal(String.fromCharCode(...png.subarray(png.length - 8, png.length - 4)), "IEND");
  }
});
