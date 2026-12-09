import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { PaletteEngine } from "../../palette-reducer/engine.ts";
import { presetById } from "../../palette-reducer/palette.ts";
import { PIXEL_DEFAULTS, STYLES, adjust, autoScale, darkest, downscale, outline, pixelArt, targetSize } from "../pixelart.ts";

const engine = await PaletteEngine.fromBytes(readFileSync(new URL("../../../../public/tools/palette-reducer/palette-engine.wasm", import.meta.url)));

function readPng(bytes) {
  const buf = Buffer.from(bytes);
  let at = 8, header, plte = [], idat = [];
  while (at < buf.length) {
    const length = buf.readUInt32BE(at), type = buf.toString("latin1", at + 4, at + 8), data = buf.subarray(at + 8, at + 8 + length);
    if (type === "IHDR") header = { width: data.readUInt32BE(0), height: data.readUInt32BE(4), depth: data[8] };
    if (type === "PLTE") for (let i = 0; i < data.length; i += 3) plte.push("#" + [...data.subarray(i, i + 3)].map((v) => v.toString(16).padStart(2, "0")).join(""));
    if (type === "IDAT") idat.push(data);
    at += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(idat)), perByte = 8 / header.depth, stride = Math.ceil(header.width / perByte);
  const index = (x, y) => (raw[y * (stride + 1) + 1 + Math.floor(x / perByte)] >> (8 - header.depth * (1 + (x % perByte)))) & ((1 << header.depth) - 1);
  return { ...header, plte, index };
}

const scene = (width, height) => {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const sun = Math.hypot(x - width * 0.65, y - height * 0.45) < height * 0.18, hill = y > height * (0.6 + 0.08 * Math.sin(x / 20));
    rgba.set(sun ? [255, 214, 120, 255] : hill ? [60, 110 + (y % 7), 70, 255] : [90 + y / 3, 120 + y / 4, 220 - y / 3, 255], (y * width + x) * 4);
  }
  return { rgba, width, height };
};

test("target size keeps the shape and never enlarges", () => {
  assert.deepEqual(targetSize(320, 240, 64), { width: 64, height: 48 });
  assert.deepEqual(targetSize(30, 20, 64), { width: 30, height: 20 });
  assert.deepEqual(targetSize(1000, 333, 100), { width: 100, height: 33 });
});

test("downscale averages by covered area and by alpha", () => {
  const strip = Uint8Array.from([255, 0, 0, 255, 255, 0, 0, 255, 0, 0, 255, 255, 0, 0, 255, 255]); // 4 × 1: red red blue blue
  assert.deepEqual([...downscale(strip, 4, 1, 2, 1)], [255, 0, 0, 255, 0, 0, 255, 255]);
  const three = Uint8Array.from([0, 0, 0, 255, 90, 90, 90, 255, 180, 180, 180, 255]); // 3 → 2: pixel 1 is split between both
  assert.deepEqual([...downscale(three, 3, 1, 2, 1)].filter((_, i) => i % 4 === 0), [30, 150]);
  const halo = Uint8Array.from([255, 255, 255, 255, 0, 0, 0, 0]); // white next to transparent black
  const out = downscale(halo, 2, 1, 1, 1);
  assert.deepEqual([out[0], out[3]], [255, 128], "transparent black does not darken the white");
});

test("adjust: saturation, contrast and brightness", () => {
  const color = Uint8ClampedArray.from([200, 100, 50, 255]);
  adjust(color, 0, 1, 0);
  assert.ok(color[0] === color[1] && color[1] === color[2], "saturation 0 is gray");
  const mid = Uint8ClampedArray.from([160, 160, 160, 255]);
  adjust(mid, 0, 2, 1);
  assert.ok(mid[0] > 180, "contrast pushes light grays lighter");
  const dark = Uint8ClampedArray.from([10, 10, 10, 255]);
  adjust(dark, 0.2, 1, 1);
  assert.ok(dark[0] > 55);
});

test("outline wraps visible pixels on their sides with the darkest color", () => {
  const palette = Uint8Array.from([0, 0, 0, 0, 200, 50, 50, 255, 20, 10, 30, 255]);
  assert.equal(darkest(palette), 2);
  const result = outline(Uint8Array.from([0, 0, 0, 0, 1, 0, 0, 0, 0]), 3, 3, palette, 2);
  assert.equal(result.width, 5);
  const grid = Array.from({ length: 5 }, (_, y) => [...result.indices.subarray(y * 5, y * 5 + 5)].join("")).join("/");
  assert.equal(grid, "00000/00200/02120/00200/00000");
});

test("share scale lands near 1024 px", () => {
  assert.equal(autoScale(64, 48), 16);
  assert.equal(autoScale(160, 120), 6);
  assert.equal(autoScale(512, 300), 2);
});

test("the classic style makes 64 px art with up to 16 colors", () => {
  const out = pixelArt(engine, scene(400, 300), { ...PIXEL_DEFAULTS, ...STYLES[0].patch });
  const small = readPng(out.small), large = readPng(out.large);
  assert.equal(small.width, 64);
  assert.equal(small.height, 48);
  assert.ok(small.plte.length <= 16 && small.plte.length >= 4, `${small.plte.length} colors`);
  assert.equal(large.width, 64 * out.scale);
  for (const [x, y] of [[0, 0], [10, 20], [63, 47]]) assert.equal(large.index(x * out.scale + 1, y * out.scale + 1), small.index(x, y), "the large copy is the small one with hard edges");
});

test("fixed palettes use only their colors", () => {
  const gameboy = pixelArt(engine, scene(400, 300), { ...PIXEL_DEFAULTS, ...STYLES.find((s) => s.id === "gameboy").patch });
  const png = readPng(gameboy.small);
  assert.equal(png.width, 160);
  assert.deepEqual(png.plte, presetById("game-boy").colors);
  const pico = readPng(pixelArt(engine, scene(400, 300), { ...PIXEL_DEFAULTS, ...STYLES.find((s) => s.id === "pico8").patch }).small);
  assert.ok(pico.plte.every((color) => presetById("pico-8").colors.includes(color)));
});

test("outline on a transparent sprite grows it by a pixel each side", () => {
  const sprite = { rgba: new Uint8Array(40 * 40 * 4), width: 40, height: 40 };
  for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) if (Math.hypot(x - 20, y - 20) < 14) sprite.rgba.set([230, 120, 60, 255], (y * 40 + x) * 4);
  const out = pixelArt(engine, sprite, { ...PIXEL_DEFAULTS, width: 20, outline: true });
  const png = readPng(out.small);
  assert.equal(png.width, 22);
  assert.equal(png.index(0, 0), 0, "corner stays transparent");
  const edge = Array.from({ length: 22 }, (_, x) => png.index(x, 11)).find((value) => value !== 0);
  assert.equal(edge, darkest(out.palette));
  const flat = pixelArt(engine, scene(100, 80), { ...PIXEL_DEFAULTS, width: 50, outline: true });
  assert.equal(readPng(flat.small).width, 50);
  assert.match(flat.warnings.join(" "), /no(ne)?/);
});

test("small images are not enlarged", () => {
  const out = pixelArt(engine, scene(40, 30), { ...PIXEL_DEFAULTS, width: 128 });
  assert.equal(out.width, 40);
  assert.match(out.warnings[0], /not enlarged/);
});
