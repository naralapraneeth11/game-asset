import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { unzlibSync } from "fflate";
import { PaletteEngine } from "../engine.ts";
import { encodeIndexedPng, parsePaletteText, parseRiffPalette, paletteBytes, paletteFromPixels, paletteStripPng, pixelate, presetById, PRESETS, scaleIndices, usage, writeGpl, writeHex, writeJasc } from "../palette.ts";

const wasm = readFileSync(new URL("../../../../public/tools/palette-reducer/palette-engine.wasm", import.meta.url));
const engine = await PaletteEngine.fromBytes(wasm);

const image = (width, height, pixel) => {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) rgba.set(pixel(x, y), (y * width + x) * 4);
  return { rgba, width, height };
};

/** Reads back an indexed PNG written by encodeIndexedPng. */
function readIndexedPng(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  assert.deepEqual([...bytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  let at = 8, header, plte, trns, idat = [];
  while (at < bytes.length) {
    const length = view.getUint32(at), type = String.fromCharCode(...bytes.subarray(at + 4, at + 8)), data = bytes.subarray(at + 8, at + 8 + length);
    if (type === "IHDR") header = { width: view.getUint32(at + 8), height: view.getUint32(at + 12), depth: data[8], colorType: data[9] };
    if (type === "PLTE") plte = data;
    if (type === "tRNS") trns = data;
    if (type === "IDAT") idat.push(data);
    at += 12 + length;
  }
  const raw = unzlibSync(Buffer.concat(idat)), perByte = 8 / header.depth, stride = Math.ceil(header.width / perByte), indices = [];
  for (let y = 0; y < header.height; y++) for (let x = 0; x < header.width; x++) {
    const byte = raw[y * (stride + 1) + 1 + Math.floor(x / perByte)];
    indices.push((byte >> (8 - header.depth * (1 + (x % perByte)))) & ((1 << header.depth) - 1));
  }
  return { ...header, plte, trns, indices };
}

test("the engine reports its ABI", () => assert.ok(engine));

test("pixel art within the limit keeps its exact colors", () => {
  const colors = [[255, 0, 77, 255], [0, 0, 0, 255], [41, 173, 255, 255]];
  const sprite = image(9, 9, (x, y) => colors[(x + y) % 3]);
  const palette = engine.buildPalette([sprite], 16, false);
  assert.equal(palette.length / 4, 3);
  const indices = engine.remap(sprite, palette, { soft: false, dither: "none", pattern: 4, strength: 1 });
  for (let i = 0; i < 81; i++) assert.deepEqual([...palette.subarray(indices[i] * 4, indices[i] * 4 + 4)], [...sprite.rgba.subarray(i * 4, i * 4 + 4)]);
});

test("a photo-like gradient reduces to the requested count", () => {
  const photo = image(128, 64, (x, y) => [x * 2, y * 4, 255 - x * 2, 255]);
  for (const k of [4, 16, 64]) assert.equal(engine.buildPalette([photo], k, false).length / 4, k);
});

test("transparency becomes palette entry 0 and stays transparent", () => {
  const sprite = image(8, 8, (x) => (x < 4 ? [0, 0, 0, 0] : [200, 50, 50, 255]));
  const palette = engine.buildPalette([sprite], 8, false);
  assert.deepEqual([...palette.subarray(0, 4)], [0, 0, 0, 0]);
  const indices = engine.remap(sprite, palette, { soft: false, dither: "diffusion", pattern: 4, strength: 1 });
  assert.equal(indices[0], 0);
  assert.notEqual(indices[7], 0);
});

test("a fixed palette maps colors to their nearest entry", () => {
  const pico = paletteBytes(presetById("pico-8").colors);
  const tile = image(2, 1, (x) => (x ? [250, 0, 80, 255] : [5, 5, 5, 255]));
  const indices = engine.remap(tile, pico, { soft: false, dither: "none", pattern: 4, strength: 1 });
  assert.equal(presetById("pico-8").colors[indices[0]], "#000000");
  assert.equal(presetById("pico-8").colors[indices[1]], "#ff004d");
});

test("ordered dithering mixes two colors in a regular pattern", () => {
  const gray = image(8, 8, () => [119, 119, 119, 255]);
  const bw = paletteBytes(["#000000", "#ffffff"]);
  const indices = engine.remap(gray, bw, { soft: false, dither: "ordered", pattern: 2, strength: 1 });
  const white = indices.reduce((sum, i) => sum + i, 0);
  assert.ok(white >= 24 && white <= 40, `${white} of 64 white`);
  // A 2 × 2 pattern repeats every two pixels.
  for (let y = 0; y < 6; y++) for (let x = 0; x < 6; x++) assert.equal(indices[y * 8 + x], indices[(y + 2) * 8 + x + 2]);
});

test("soft alpha keeps partially transparent palette entries", () => {
  const glow = image(64, 1, (x) => [255, 200, 0, x * 4]);
  const palette = engine.buildPalette([glow], 8, true);
  const alphas = [];
  for (let i = 3; i < palette.length; i += 4) alphas.push(palette[i]);
  assert.ok(alphas.some((a) => a > 0 && a < 255), alphas.join(","));
});

test("indexed PNG uses the smallest bit depth and round-trips", () => {
  for (const colors of [2, 4, 16, 200]) {
    const palette = new Uint8Array(colors * 4);
    for (let i = 0; i < colors; i++) palette.set([i, 255 - i, i * 3 % 256, i === 0 ? 0 : 255], i * 4);
    const width = 13, height = 5, indices = Uint8Array.from({ length: width * height }, (_, i) => (i * 7) % colors);
    const png = readIndexedPng(encodeIndexedPng(indices, width, height, palette));
    assert.equal(png.colorType, 3);
    assert.equal(png.depth, colors <= 2 ? 1 : colors <= 4 ? 2 : colors <= 16 ? 4 : 8);
    assert.equal(png.plte.length, colors * 3);
    assert.deepEqual([...png.trns], [0]);
    assert.deepEqual(png.indices, [...indices]);
  }
});

test("palette files: hex, GIMP, JASC and RIFF all read back", () => {
  const colors = ["#1a1c2c", "#5d275d", "#ffcd75"];
  assert.deepEqual(parsePaletteText(writeHex(colors)), colors);
  assert.deepEqual(parsePaletteText(writeGpl(colors, "Test")), colors);
  assert.deepEqual(parsePaletteText(writeJasc(colors)), colors);
  assert.deepEqual(parsePaletteText("color: #FFF; border: 0x1A1C2C, #abc"), ["#ffffff", "#1a1c2c", "#aabbcc"]);
  const riff = new Uint8Array(24 + 12);
  const view = new DataView(riff.buffer);
  riff.set([..."RIFF"].map((c) => c.charCodeAt(0)), 0); view.setUint32(4, riff.length - 8, true);
  riff.set([..."PAL data"].map((c) => c.charCodeAt(0)), 8); view.setUint32(16, 4 + 12, true);
  view.setUint16(20, 0x300, true); view.setUint16(22, 3, true);
  colors.forEach((hex, i) => riff.set([parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16), 0], 24 + i * 4));
  assert.deepEqual(parseRiffPalette(riff), colors);
  assert.throws(() => parsePaletteText("no colors here"), /No colors/);
});

test("palette images and strips", () => {
  const strip = readIndexedPng(paletteStripPng(["#000000", "#ff004d", "#29adff"]));
  assert.equal(strip.width, 3);
  assert.deepEqual(strip.indices, [0, 1, 2]);
  const rgba = new Uint8Array(300 * 4);
  for (let i = 0; i < 300; i++) rgba.set([i % 256, i >> 8, 7, 255], i * 4);
  assert.throws(() => paletteFromPixels(rgba), /more than 256/);
});

test("presets are valid", () => {
  for (const preset of PRESETS) {
    assert.ok(preset.colors.every((color) => /^#[0-9a-f]{6}$/.test(color)), preset.id);
    assert.equal(new Set(preset.colors).size, preset.colors.length, preset.id);
  }
  assert.equal(presetById("pico-8").colors.length, 16);
  assert.equal(presetById("endesga-32").colors.length, 32);
});

test("pixelate averages blocks by alpha, and indices scale back up", () => {
  const sprite = image(4, 2, (x) => (x % 2 ? [255, 0, 0, 255] : [0, 0, 255, 0]));
  const small = pixelate(sprite.rgba, 4, 2, 2);
  assert.equal(small.width, 2);
  assert.deepEqual([...small.rgba.subarray(0, 4)], [255, 0, 0, 128]); // transparent blue does not tint it
  assert.deepEqual([...scaleIndices(Uint8Array.from([1, 2]), 2, 1, 2, 4, 2)], [1, 1, 2, 2, 1, 1, 2, 2]);
  assert.deepEqual(usage(Uint8Array.from([0, 1, 1, 2]), 3), [1, 2, 1]);
});
