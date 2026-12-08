import { test } from "node:test";
import assert from "node:assert/strict";
import { BITS, BLOB_MASKS, SIDE_MASKS, cellMask, checkLayout, composeTile, findTemplates, generate, godotTileset, guessLayout, jsonTileset, normalize, role, sourceQuarter, tiledTileset, toRpgMaker } from "../autotile.ts";
import { SAMPLE_NAMES, sampleTemplate } from "../sample.ts";

const { N, NE, E, SE, S, SW, W, NW } = BITS;
const sample = sampleTemplate(16, 2);
const slots = findTemplates(sample, "simple", 16);

test("47 blob tiles and 16 side tiles", () => {
  assert.equal(BLOB_MASKS.length, 47);
  assert.equal(new Set(SIDE_MASKS).size, 16);
  assert.ok(SIDE_MASKS.every((mask) => BLOB_MASKS.includes(mask)));
  assert.equal(normalize(NE | NW | SE | SW), 0, "corners alone change nothing");
  assert.equal(normalize(255), 255);
});

test("quarter roles", () => {
  assert.deepEqual([0, 1, 2, 3].map((q) => role(0, q)), ["outer", "outer", "outer", "outer"]);
  assert.deepEqual([0, 1, 2, 3].map((q) => role(255, q)), ["fill", "fill", "fill", "fill"]);
  assert.deepEqual([0, 1, 2, 3].map((q) => role(N | E | S | W, q)), ["inner", "inner", "inner", "inner"]);
  assert.deepEqual([0, 1, 2, 3].map((q) => role(N, q)), ["vEdge", "vEdge", "outer", "outer"]);
  assert.deepEqual([0, 1, 2, 3].map((q) => role(E | W, q)), ["hEdge", "hEdge", "hEdge", "hEdge"]);
});

test("RPG Maker quarters match RPG Maker's own floor autotile table", () => {
  const quarters = (mask) => [0, 1, 2, 3].map((q) => sourceQuarter("rpgmaker", q, role(mask, q)));
  assert.deepEqual(quarters(255), [[2, 4], [1, 4], [2, 3], [1, 3]]); // shape 0: surrounded
  assert.deepEqual(quarters(255 & ~NW), [[2, 0], [1, 4], [2, 3], [1, 3]]); // shape 1: top-left inner corner
  assert.deepEqual(quarters(E | SE | S | SW | W), [[2, 2], [1, 2], [2, 3], [1, 3]]); // shape 20: top edge
  assert.deepEqual(quarters(0), [[0, 2], [3, 2], [0, 5], [3, 5]]); // shape 46: single tile
});

/** Draws a map with the generated tiles, like the painter does. */
function render(tileset, map, width, height) {
  const tile = tileset.tile, out = { rgba: new Uint8ClampedArray(width * tile * height * tile * 4), width: width * tile, height: height * tile };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const terrain = map[y * width + x];
    if (terrain < 0) continue;
    const entry = tileset.terrains[terrain].tiles[tileset.terrains[terrain].lookup[cellMask(map, width, height, x, y)]];
    for (let row = 0; row < tile; row++) {
      const from = ((entry.y * tile + row) * tileset.image.width + entry.x * tile) * 4;
      out.rgba.set(tileset.image.rgba.subarray(from, from + tile * 4), ((y * tile + row) * out.width + x * tile) * 4);
    }
  }
  return out;
}

test("tiles join without seams on a random map", () => {
  const tileset = generate(sample, "simple", 16, "blob", slots, SAMPLE_NAMES);
  let seed = 9;
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const width = 40, height = 30, map = Array.from({ length: width * height }, () => (random() < 0.55 ? 0 : -1));
  const used = new Set(map.map((terrain, i) => (terrain < 0 ? -1 : normalize(cellMask(map, width, height, i % width, Math.floor(i / width))))));
  assert.ok(used.size > 40, `map exercises ${used.size} tile shapes`);
  const image = render(tileset, map, width, height), alpha = (x, y) => image.rgba[(y * image.width + x) * 4 + 3] > 0;
  let mismatches = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (map[y * width + x] < 0) continue;
    for (let i = 0; i < 16; i++) {
      if (x + 1 < width && map[y * width + x + 1] === 0 && alpha(x * 16 + 15, y * 16 + i) !== alpha(x * 16 + 16, y * 16 + i)) mismatches++;
      if (y + 1 < height && map[(y + 1) * width + x] === 0 && alpha(x * 16 + i, y * 16 + 15) !== alpha(x * 16 + i, y * 16 + 16)) mismatches++;
    }
  }
  assert.equal(mismatches, 0);
});

test("RPG Maker A2 output rebuilds the same tiles", () => {
  const a2 = toRpgMaker(sample, "simple", 16, slots);
  assert.equal(a2.width, 2 * 2 * 16);
  assert.equal(a2.height, 3 * 16);
  const direct = generate(sample, "simple", 16, "blob", slots, []);
  const again = generate(a2, "rpgmaker", 16, "blob", findTemplates(a2, "rpgmaker", 16), []);
  assert.deepEqual(again.image.rgba, direct.image.rgba);
});

test("terrains are found, colored, and empty template slots skipped", () => {
  assert.equal(slots.length, 2);
  assert.match(slots[0].color, /^#[0-9a-f]{6}$/);
  const padded = { rgba: new Uint8ClampedArray(sample.width * 2 * sample.height * 4), width: sample.width * 2, height: sample.height };
  for (let y = 0; y < sample.height; y++) padded.rgba.set(sample.rgba.subarray(y * sample.width * 4, (y + 1) * sample.width * 4), y * padded.width * 4);
  assert.equal(findTemplates(padded, "simple", 16).length, 2);
});

test("Godot TileSet has terrain peering bits", () => {
  const blob = generate(sample, "simple", 16, "blob", slots, ["Grass", 'Deep "water"']);
  const tres = godotTileset(blob, "terrain.png");
  assert.match(tres, /^\[gd_resource type="TileSet" load_steps=3 format=3\]/);
  assert.match(tres, /terrain_set_0\/mode = 0/);
  assert.match(tres, /terrain_set_0\/terrain_1\/name = "Deep \\"water\\""/);
  assert.equal(tres.match(/\/terrain_set = 0/g).length, 94);
  const full = blob.terrains[0].tiles.find((entry) => entry.mask === 255);
  assert.equal(tres.match(new RegExp(`^${full.x}:${full.y}/0/terrains_peering_bit/`, "gm")).length, 8);
  const sides = godotTileset(generate(sample, "simple", 16, "sides", slots, []), "terrain.png");
  assert.match(sides, /terrain_set_0\/mode = 2/);
  assert.doesNotMatch(sides, /corner/);
});

test("Tiled wang sets leave out the single-tile island", () => {
  const blob = generate(sample, "simple", 16, "blob", slots, []);
  const tsx = tiledTileset(blob, "terrain", "terrain.png");
  assert.equal(tsx.match(/<wangset /g).length, 2);
  assert.equal(tsx.match(/<wangtile /g).length, 46 * 2);
  const full = blob.terrains[0].tiles.find((entry) => entry.mask === 255);
  assert.match(tsx, new RegExp(`tileid="${full.id}" wangid="1,1,1,1,1,1,1,1"`));
  assert.match(tiledTileset(generate(sample, "simple", 16, "sides", slots, []), "t", "t.png"), /type="edge"/);
});

test("JSON lookup handles any raw neighbor mask", () => {
  const blob = generate(sample, "simple", 16, "blob", slots, []);
  const json = JSON.parse(jsonTileset(blob, "terrain.png"));
  const terrain = json.terrains[0];
  assert.equal(terrain.lookup.length, 256);
  assert.equal(terrain.tiles[terrain.lookup[N | NE]].mask, N, "a stray corner is ignored");
  assert.equal(terrain.tiles[terrain.lookup[255]].mask, 255);
  const sides = generate(sample, "simple", 16, "sides", slots, []);
  assert.equal(sides.terrains[0].tiles[sides.terrains[0].lookup[N | E]].mask, N | E | NE, "side mode fills the corner between two sides");
});

test("layouts are guessed and checked", () => {
  assert.deepEqual(guessLayout(768, 576), { kind: "rpgmaker", tile: 48 });
  assert.deepEqual(guessLayout(96, 144), { kind: "rpgmaker", tile: 48 });
  assert.deepEqual(guessLayout(80, 48), { kind: "simple", tile: 16 });
  assert.deepEqual(guessLayout(160, 48), { kind: "simple", tile: 16 });
  assert.deepEqual(guessLayout(160, 48, sample), { kind: "simple", tile: 16 }, "the empty corner settles it");
  const a2 = toRpgMaker(sample, "simple", 16, [...slots, ...slots]);
  assert.deepEqual(guessLayout(a2.width, a2.height, a2), { kind: "rpgmaker", tile: 16 }, "four A2 blocks fit the simple layout too, but have no empty corner");
  assert.match(checkLayout(80, 48, "simple", 15), /even/);
  assert.match(checkLayout(40, 48, "simple", 16), /at least 80 × 48/);
  assert.equal(checkLayout(80, 48, "simple", 16), null);
});

test("cell masks count only the same terrain", () => {
  const map = [0, 0, 1, -1, 0, 0, 0, 0, 0];
  assert.equal(cellMask(map, 3, 3, 1, 1), N | NW | SW | S | SE | E); // NE is another terrain, W is empty
  assert.equal(cellMask(map, 3, 3, 0, 0), E | SE, "raw masks keep the diagonal; lookups normalize it");
});

test("composeTile writes exactly one tile", () => {
  const target = { rgba: new Uint8ClampedArray(32 * 16 * 4), width: 32, height: 16 };
  composeTile(sample, "simple", 0, 0, 16, 255, target, 16, 0);
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) assert.equal(target.rgba[(y * 32 + x) * 4 + 3], 0);
  assert.ok(target.rgba[(8 * 32 + 24) * 4 + 3] > 0);
});
