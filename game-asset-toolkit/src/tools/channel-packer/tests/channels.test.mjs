import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULTS, groupSets, guessKind, missing, pack, provides, resample, signalBytes, targetSize, unpack } from "../channels.ts";

/** A 2×2 raster whose pixels are the given RGBA tuples. */
const raster = (pixels, width = 2, height = 2) => ({ width, height, data: Uint8Array.from(pixels.flat()) });
/** A gray map: each value repeated in RGB, opaque. */
const gray = (values, width = 2, height = 2) => raster(values.map((v) => [v, v, v, 255]), width, height);
const channel = (data, c) => [...data].filter((_, i) => i % 4 === c);

test("file names give the map kind and the set name", () => {
  const cases = [
    ["Rock_AO.png", "ao", "Rock"],
    ["Rock_Roughness_4K.png", "roughness", "Rock"],
    ["Bricks076C_2K-PNG_Metalness.png", "metallic", "Bricks076C"],
    ["Metal_Plate_01_AO.jpg", "ao", "Metal_Plate_01"],
    ["rock_wall_arm_4k.png", "orm", "rock_wall"],
    ["rock_wall_nor_gl_4k.png", "ignore", "rock_wall"],
    ["Wood_MaskMap.tga", "mask-map", "Wood"],
    ["Wood_MetallicSmoothness.png", "metallic-smoothness", "Wood"],
    ["T_Crate_ORM.png", "orm", "T_Crate"],
    ["T_Crate_BC.png", "ignore", "T_Crate"],
    ["T_Crate_R.png", "roughness", "T_Crate"],
    ["Fabric_AmbientOcclusion.png", "ao", "Fabric"],
    ["Fabric_Glossiness.png", "smoothness", "Fabric"],
    ["M_Barrel_Height.png", "height", "M_Barrel"],
  ];
  for (const [name, kind, base] of cases) assert.deepEqual(guessKind(name), { kind, base }, name);
  assert.equal(guessKind("photo.png").kind, null);
});

test("files group into sets by name, case-insensitively", () => {
  const sets = groupSets([{ name: "Rock_AO.png" }, { name: "rock_roughness.png" }, { name: "Wood_ORM.png" }, { name: "Rock_Metallic.png" }]);
  assert.deepEqual(sets.map((s) => [s.name, s.inputs.map((i) => i.kind)]), [["Rock", ["ao", "roughness", "metallic"]], ["Wood", ["orm"]]]);
});

test("ORM packs occlusion, roughness and metallic into R, G, B with opaque alpha", () => {
  const inputs = [
    { kind: "ao", raster: gray([10, 20, 30, 40]) },
    { kind: "roughness", raster: gray([50, 60, 70, 80]) },
    { kind: "metallic", raster: gray([0, 255, 0, 255]) },
  ];
  const data = pack("orm", inputs, 2, 2);
  assert.deepEqual(channel(data, 0), [10, 20, 30, 40]);
  assert.deepEqual(channel(data, 1), [50, 60, 70, 80]);
  assert.deepEqual(channel(data, 2), [0, 255, 0, 255]);
  assert.deepEqual(channel(data, 3), [255, 255, 255, 255]);
  assert.deepEqual(missing("orm", inputs), []);
});

test("an HDRP mask map inverts roughness into smoothness and fills what's missing", () => {
  const inputs = [{ kind: "metallic", raster: gray([255, 0, 255, 0]) }, { kind: "roughness", raster: gray([0, 64, 128, 255]) }];
  const data = pack("mask-map", inputs, 2, 2, { detail: 0 });
  assert.deepEqual(channel(data, 0), [255, 0, 255, 0], "metallic in R");
  assert.deepEqual(channel(data, 1), [255, 255, 255, 255], "occlusion defaults to white");
  assert.deepEqual(channel(data, 2), [0, 0, 0, 0], "detail mask takes the chosen fallback");
  assert.deepEqual(channel(data, 3), [255, 191, 127, 0], "smoothness is 1 − roughness");
  assert.deepEqual(missing("mask-map", inputs), ["ao", "detail"]);
});

test("metallic-smoothness repeats metallic in RGB and reads gloss as smoothness", () => {
  const inputs = [{ kind: "metallic", raster: gray([1, 2, 3, 4]) }, { kind: "smoothness", raster: gray([9, 8, 7, 6]) }];
  const data = pack("metallic-smoothness", inputs, 2, 2);
  for (const c of [0, 1, 2]) assert.deepEqual(channel(data, c), [1, 2, 3, 4]);
  assert.deepEqual(channel(data, 3), [9, 8, 7, 6]);
});

test("gray is the average of RGB, and fallbacks round to bytes", () => {
  const colored = raster([[30, 60, 90, 255], [0, 0, 3, 255], [255, 255, 255, 0], [10, 10, 10, 255]]);
  assert.deepEqual([...signalBytes("ao", [{ kind: "ao", raster: colored }], 2, 2)], [60, 1, 255, 10]);
  assert.deepEqual([...signalBytes("metallic", [], 2, 2, 0.5)], [128, 128, 128, 128]);
  assert.equal(DEFAULTS.ao, 1);
});

test("a mask map repacks into ORM channel for channel", () => {
  // R metallic, G occlusion, B detail, A smoothness.
  const mask = raster([[200, 10, 0, 255], [100, 20, 0, 0], [0, 30, 0, 128], [50, 40, 0, 64]]);
  const data = pack("orm", [{ kind: "mask-map", raster: mask }], 2, 2);
  assert.deepEqual(channel(data, 0), [10, 20, 30, 40], "occlusion from G");
  assert.deepEqual(channel(data, 1), [0, 255, 127, 191], "roughness is 1 − mask alpha");
  assert.deepEqual(channel(data, 2), [200, 100, 0, 50], "metallic from R");
});

test("a direct map wins over the same signal inside a packed map", () => {
  const orm = raster([[1, 2, 3, 255], [1, 2, 3, 255], [1, 2, 3, 255], [1, 2, 3, 255]]);
  const inputs = [{ kind: "orm", raster: orm }, { kind: "roughness", raster: gray([99, 99, 99, 99]) }];
  assert.deepEqual([...signalBytes("roughness", inputs, 2, 2)], [99, 99, 99, 99]);
  assert.deepEqual([...signalBytes("ao", inputs, 2, 2)], [1, 1, 1, 1]);
  assert.ok(provides("metallic", inputs));
  assert.ok(!provides("height", inputs));
});

test("unpacking an ORM gives occlusion, roughness and metallic maps", () => {
  const orm = raster([[10, 20, 30, 255], [11, 21, 31, 255], [12, 22, 32, 255], [13, 23, 33, 255]]);
  const maps = unpack([{ kind: "orm", raster: orm }], 2, 2);
  assert.deepEqual(maps.map((m) => [m.suffix, [...m.values]]), [["_AO", [10, 11, 12, 13]], ["_Roughness", [20, 21, 22, 23]], ["_Metallic", [30, 31, 32, 33]]]);
  const fromSmooth = unpack([{ kind: "metallic-smoothness", raster: raster([[5, 5, 5, 255], [5, 5, 5, 0], [5, 5, 5, 255], [5, 5, 5, 0]]) }], 2, 2);
  assert.deepEqual(fromSmooth.map((m) => [m.suffix, [...m.values]]), [["_Roughness", [0, 255, 0, 255]], ["_Metallic", [5, 5, 5, 5]]]);
});

test("sets pack at the largest size and resampling keeps flat maps exact", () => {
  assert.deepEqual(targetSize([{ width: 512, height: 1024 }, { width: 2048, height: 256 }]), { width: 2048, height: 1024 });
  const flat = resample(raster(Array(4).fill([7, 200, 33, 0])), 8, 6);
  assert.equal(flat.data.length, 8 * 6 * 4);
  assert.deepEqual(new Set(channel(flat.data, 0)), new Set([7]));
  assert.deepEqual(new Set(channel(flat.data, 3)), new Set([0]), "alpha isn't premultiplied or touched");
  // A 2×1 ramp doubled: the ends stay put and the middle blends.
  const ramp = resample(raster([[0, 0, 0, 0], [100, 100, 100, 100]], 2, 1), 4, 1);
  assert.deepEqual(channel(ramp.data, 0), [0, 25, 75, 100]);
  const same = gray([1, 2, 3, 4]);
  assert.equal(resample(same, 2, 2), same);
});
