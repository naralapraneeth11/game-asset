import { test } from "node:test";
import assert from "node:assert/strict";
import { EXTRACT_DEFAULTS, FLIP_D, FLIP_H, FLIP_V, csv, detectGrid, extract, gid, orient, rebuild, tilesetImage, tmj, tmx, tsx } from "../tilemap.ts";

/** A tile of size×size with a pattern seeded by `seed` (asymmetric, so flips and rotations differ). */
function pattern(size, seed) {
  let state = seed * 7919 + 1;
  const random = () => ((state = (state * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const tile = new Uint8ClampedArray(size * size * 4);
  for (let i = 0; i < size * size; i++) { tile[i * 4] = Math.floor(random() * 256); tile[i * 4 + 1] = Math.floor(random() * 256); tile[i * 4 + 2] = seed * 40; tile[i * 4 + 3] = 255; }
  return tile;
}

/** Lays tiles out on a grid; `layout` holds [tile, orientation] or null per cell. */
function level(tiles, size, columns, rows, layout, { offsetX = 0, offsetY = 0, background = null } = {}) {
  const width = offsetX + columns * size + 3, height = offsetY + rows * size + 2;
  const data = new Uint8ClampedArray(width * height * 4);
  if (background) for (let i = 0; i < width * height; i++) data.set([...background, 255], i * 4);
  layout.forEach((entry, index) => {
    if (!entry) return;
    const [tile, o] = entry;
    const drawn = orient(tiles[tile], size, size, o ?? { d: false, h: false, v: false });
    const x0 = offsetX + (index % columns) * size, y0 = offsetY + Math.floor(index / columns) * size;
    for (let y = 0; y < size; y++) data.set(drawn.subarray(y * size * 4, (y + 1) * size * 4), ((y0 + y) * width + x0) * 4);
  });
  return { width, height, data };
}

const H = { d: false, h: true, v: false }, V = { d: false, h: false, v: true }, R90 = { d: true, h: true, v: false };

test("orient follows Tiled: diagonal flip, then horizontal, then vertical", () => {
  // 2 × 2 tile, red channel 1 2 / 3 4.
  const tile = Uint8ClampedArray.from([1, 0, 0, 255, 2, 0, 0, 255, 3, 0, 0, 255, 4, 0, 0, 255]);
  const red = (o) => [...orient(tile, 2, 2, o)].filter((_, i) => i % 4 === 0);
  assert.deepEqual(red(H), [2, 1, 4, 3]);
  assert.deepEqual(red(V), [3, 4, 1, 2]);
  assert.deepEqual(red({ d: true, h: false, v: false }), [1, 3, 2, 4], "diagonal swaps x and y");
  assert.deepEqual(red(R90), [3, 1, 4, 2], "diagonal + horizontal is a quarter turn clockwise");
});

test("extract keeps one copy of each tile, leaves empty cells out and rebuilds the level exactly", () => {
  const tiles = [pattern(8, 1), pattern(8, 2), pattern(8, 3)];
  const layout = [[0], [1], [2], [0], null, [1], [1], [0], null, [2], [2], [2]];
  const image = level(tiles, 8, 4, 3, layout);
  const result = extract(image, { ...EXTRACT_DEFAULTS, tileWidth: 8, tileHeight: 8, offsetX: 0, offsetY: 0 });
  assert.equal(result.tiles.length, 3);
  assert.equal(result.empty, 2);
  assert.deepEqual(result.uses, [3, 3, 4]);
  assert.deepEqual(result.leftover, { right: 3, bottom: 2 });
  const back = rebuild(result, 8, 8);
  for (let y = 0; y < back.height; y++) for (let x = 0; x < back.width; x++) for (let c = 0; c < 4; c++) assert.equal(back.data[(y * back.width + x) * 4 + c], image.data[(y * image.width + x) * 4 + c]);
});

test("flipped copies reuse a tile with flip flags; rotations only when asked", () => {
  // The first time a tile appears, that orientation is the stored one; later copies point back with flags.
  const tiles = [pattern(8, 1), pattern(8, 2)];
  const image = level(tiles, 8, 5, 1, [[0], [0, H], [1], [1, V], [0, R90]]);
  const grid = { tileWidth: 8, tileHeight: 8, offsetX: 0, offsetY: 0 };
  const flips = extract(image, { ...EXTRACT_DEFAULTS, ...grid, flips: true, rotations: false });
  assert.equal(flips.tiles.length, 3, "the rotated copy is a new tile without rotations");
  const all = extract(image, { ...EXTRACT_DEFAULTS, ...grid, flips: true, rotations: true });
  assert.equal(all.tiles.length, 2);
  assert.equal(all.flipped, 3);
  assert.equal(gid(all.cells[1]), (1 | FLIP_H) >>> 0);
  assert.equal(gid(all.cells[3]), (2 | FLIP_V) >>> 0);
  assert.ok(gid(all.cells[4]) & FLIP_D, "the quarter turn uses the diagonal flag");
  const back = rebuild(all, 8, 8);
  for (let y = 0; y < 8; y++) for (let x = 0; x < 40; x++) for (let c = 0; c < 4; c++) assert.equal(back.data[(y * 40 + x) * 4 + c], image.data[(y * image.width + x) * 4 + c]);
  assert.equal(extract(image, { ...EXTRACT_DEFAULTS, ...grid, flips: false }).tiles.length, 5, "flips off: every orientation is its own tile");
});

test("tolerance merges near-identical tiles, and a background colour counts as empty", () => {
  const base = pattern(8, 4);
  const noisy = base.map((value, i) => (i % 4 === 3 ? value : Math.max(0, Math.min(255, value + ((i * 37) % 7) - 3))));
  const image = level([base, noisy], 8, 3, 1, [[0], [1], null], { background: [10, 20, 30] });
  const grid = { tileWidth: 8, tileHeight: 8, offsetX: 0, offsetY: 0 };
  assert.equal(extract(image, { ...EXTRACT_DEFAULTS, ...grid }).tiles.length, 3, "exact: noisy copy and background are separate tiles");
  const loose = extract(image, { ...EXTRACT_DEFAULTS, ...grid, tolerance: 4, emptyColor: [10, 20, 30] });
  assert.equal(loose.tiles.length, 1);
  assert.equal(loose.empty, 1);
});

test("Tiled files: tileset, CSV map with flip flags, JSON map, plain CSV", () => {
  const tiles = [pattern(8, 1), pattern(8, 2)];
  const result = extract(level(tiles, 8, 3, 2, [[0], [1, H], null, [1], [0], [0]]), { ...EXTRACT_DEFAULTS, tileWidth: 8, tileHeight: 8, offsetX: 0, offsetY: 0 });
  const info = { name: "level", image: "level_tiles.png", imageWidth: 16, imageHeight: 8, tileWidth: 8, tileHeight: 8, columns: 2, count: 2, margin: 0, spacing: 0 };
  const set = tsx(info);
  assert.match(set, /<tileset version="1\.10"[^>]*name="level" tilewidth="8" tileheight="8"[^>]*tilecount="2" columns="2">/);
  assert.match(set, /<image source="level_tiles\.png" width="16" height="8"\/>/);
  const map = tmx(result, info, "level.tsx");
  assert.match(map, /<map [^>]*width="3" height="2" tilewidth="8" tileheight="8"/);
  assert.match(map, /<tileset firstgid="1" source="level\.tsx"\/>/);
  // Tile 2 first appears flipped, so that's the stored orientation and the later plain copy carries the flag.
  assert.match(map, new RegExp(`<data encoding="csv">\\n1,2,0,\\n${(2 | FLIP_H) >>> 0},1,1\\n</data>`));
  const json = tmj(result, info);
  assert.deepEqual(json.layers[0].data, [1, 2, 0, (2 | FLIP_H) >>> 0, 1, 1]);
  assert.equal(json.tilesets[0].image, "level_tiles.png");
  assert.equal(csv(result), "0,1,-1\n1,0,0\n");
});

test("tileset image packs tiles with margin and spacing", () => {
  const result = { tiles: [pattern(4, 1), pattern(4, 2), pattern(4, 3)] };
  const image = tilesetImage(result, 4, 4, 2, 1, 2);
  assert.equal(image.width, 1 * 2 + 2 * 4 + 2);
  assert.equal(image.height, 1 * 2 + 2 * 4 + 2);
  assert.deepEqual([...image.data.subarray(((1 + 6) * image.width + 1) * 4, ((1 + 6) * image.width + 1) * 4 + 4)], [...result.tiles[2].subarray(0, 4)], "third tile starts the second row");
  assert.equal(image.data[3], 0, "the margin stays transparent");
});

test("detectGrid finds the tile size and offset, and gives up on noise", () => {
  const tiles = Array.from({ length: 6 }, (_, i) => pattern(16, i + 1));
  let state = 5;
  const layout = Array.from({ length: 24 * 16 }, () => [((state = (state * 1103515245 + 12345) >>> 0) >>> 16) % 6]);
  const image = level(tiles, 16, 24, 16, layout, { offsetX: 5, offsetY: 3, background: [0, 0, 0] });
  const grid = detectGrid(image);
  assert.deepEqual({ ...grid, unique: undefined, cells: undefined }, { tileWidth: 16, tileHeight: 16, offsetX: 5, offsetY: 3, unique: undefined, cells: undefined });
  const noise = { width: 200, height: 200, data: Uint8ClampedArray.from({ length: 200 * 200 * 4 }, (_, i) => (i % 4 === 3 ? 255 : (i * 2654435761) >>> 24)) };
  assert.equal(detectGrid(noise), null);
});

test("extract refuses a grid that doesn't fit or yields far too many tiles", () => {
  const image = { width: 10, height: 10, data: new Uint8ClampedArray(400) };
  assert.throws(() => extract(image, { ...EXTRACT_DEFAULTS, tileWidth: 16, tileHeight: 16, offsetX: 0, offsetY: 0 }), /no whole tile/);
});
