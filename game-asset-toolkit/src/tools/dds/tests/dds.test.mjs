import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { DDS_DEFAULTS, channelView, decodeTga, ddsName, encodeTga, hasAlpha, isGray, isOneChannel, isTwoChannel, measuredChannels, planStrips, psnr, rebuildNormalZ, resolve, surfaceName } from "../dds.ts";
import { DdsEngine, mipCount, mipSize } from "../engine.ts";
import { encodeRgbaPng } from "../../pbr-texture/png.ts";

const engine = await DdsEngine.fromBytes(readFileSync(new URL("../../../../public/tools/dds/dds-engine.wasm", import.meta.url)));

/** A smooth, asymmetric image with optional alpha ramp. */
function image(width, height, { alpha = false, gray = false } = {}) {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4, blob = Math.max(0, 1 - Math.hypot(x - width * 0.3, y - height * 0.25) / (width * 0.3));
    const r = Math.round((x / width) * 190 + blob * 60), g = Math.round((y / height) * 170 + blob * 70), b = Math.round(70 + blob * 150);
    data.set(gray ? [r, r, r] : [r, g, b], i);
    data[i + 3] = alpha ? Math.round((x / Math.max(1, width - 1)) * 255) : 255;
  }
  return { width, height, data };
}

/** Builds a whole DDS file the way the page does: header, then each level, in strips. */
function build(source, format, { mips = true, srgb = false, legacy = false, quality = 1, mode = "color", strips = 1 << 12 } = {}) {
  const levels = [source.data, ...(mips ? engine.mipmaps(source.data, source.width, source.height, { mode, straightAlpha: mode === "color", coverageCutoff: 0, wrap: false }) : [])];
  const parts = [engine.header(format, source.width, source.height, levels.length, { srgb, legacy })];
  for (const strip of planStrips(source.width, source.height, levels.length, strips)) {
    const [w] = mipSize(source.width, source.height, strip.level);
    parts.push(engine.encode(levels[strip.level].slice(strip.y * w * 4, (strip.y + strip.height) * w * 4), w, strip.height, format, quality, mode === "color"));
  }
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

test("Auto picks BC7, BC5 and BC4, and the legacy header falls back to DXT formats", () => {
  const pick = (kind, info, settings = {}) => resolve(kind, info, { ...DDS_DEFAULTS, ...settings });
  const opaque = { alpha: false, gray: false }, clear = { alpha: true, gray: false }, gray = { alpha: false, gray: true };
  assert.deepEqual(pick("color", opaque), { format: "bc7", srgb: true, mode: "color", straightAlpha: true, perceptual: true });
  assert.equal(pick("normal", opaque).format, "bc5");
  assert.equal(pick("normal", opaque).mode, "normal");
  assert.equal(pick("normal", opaque).srgb, false);
  assert.equal(pick("data", gray).format, "bc4");
  assert.equal(pick("data", opaque).format, "bc7");
  assert.equal(pick("data", opaque).srgb, false);
  assert.equal(pick("color", opaque, { legacy: true }).format, "bc1");
  assert.equal(pick("color", clear, { legacy: true }).format, "bc3");
  assert.equal(pick("color", clear, { legacy: true }).srgb, false);
  assert.equal(pick("color", opaque, { format: "bc7", legacy: true }).format, "bc1");
  assert.equal(pick("color", opaque, { format: "bc3" }).format, "bc3");
  assert.equal(pick("color", opaque, { srgb: false }).srgb, false);
  assert.equal(pick("color", opaque, { format: "bc4" }).srgb, false);
});

test("strips cover every block row and join into exactly one pass's output", () => {
  for (const [w, h] of [[100, 70], [64, 64], [3, 9], [513, 257]]) {
    const strips = planStrips(w, h, mipCount(w, h), 900);
    for (let level = 0; level < mipCount(w, h); level++) {
      const [, lh] = mipSize(w, h, level);
      const rows = strips.filter((strip) => strip.level === level);
      assert.equal(rows.reduce((sum, strip) => sum + strip.height, 0), lh);
      rows.forEach((strip, index) => { assert.equal(strip.y % 4, 0); if (index < rows.length - 1) assert.equal(strip.height % 4, 0); });
    }
  }
  const source = image(100, 70);
  const whole = engine.encode(source.data, 100, 70, "bc7", 1, true);
  const joined = [];
  for (const strip of planStrips(100, 70, 1, 900)) joined.push(...engine.encode(source.data.slice(strip.y * 400, (strip.y + strip.height) * 400), 100, strip.height, "bc7", 1, true));
  assert.deepEqual(new Uint8Array(joined), whole);
});

test("a BC7 file with mipmaps reads back: header, levels and quality", () => {
  const source = image(128, 64);
  const bytes = build(source, "bc7", { srgb: true });
  const file = engine.open(bytes);
  try {
    assert.deepEqual({ ...file.info }, { width: 128, height: 64, depth: 1, mips: 8, layers: 1, kind: "texture", dx10: true, srgb: true, dataStart: 148, format: "BC7_UNORM_SRGB", hdr: false, alpha: true });
    assert.equal(bytes.length, 148 + [...Array(8)].reduce((sum, _, level) => sum + engine.surfaceSize("bc7", ...mipSize(128, 64, level)), 0));
    assert.ok(psnr(source.data, file.decode(0, 0).data) > 42);
    const last = file.decode(0, 7);
    assert.deepEqual([last.width, last.height], [1, 1]);
    assert.throws(() => file.decode(0, 8), /isn’t in this file/);
  } finally { file.close(); }
});

test("every format encodes and decodes at a sensible quality", () => {
  const color = image(64, 64), clear = image(64, 64, { alpha: true }), gray = image(64, 64, { gray: true });
  const cases = [["bc1", color, [0, 1, 2], 35], ["bc2", clear, [0, 1, 2, 3], 30], ["bc3", clear, [0, 1, 2, 3], 35], ["bc4", gray, [0], 45], ["bc5", color, [0, 1], 45], ["bc7", clear, [0, 1, 2, 3], 42], ["bgra8", clear, [0, 1, 2, 3], Infinity], ["rgba8", clear, [0, 1, 2, 3], Infinity]];
  for (const [format, source, channels, floor] of cases) {
    const file = engine.open(build(source, format, { mips: false, mode: format === "bc4" || format === "bc5" ? "data" : "color" }));
    try {
      const quality = psnr(source.data, file.decode(0, 0).data, channels);
      assert.ok(quality >= floor, `${format}: ${quality}`);
    } finally { file.close(); }
  }
});

test("legacy headers carry the FourCC older games look for", () => {
  for (const [format, code] of [["bc1", "DXT1"], ["bc3", "DXT5"], ["bc2", "DXT3"], ["bc4", "ATI1"], ["bc5", "ATI2"]]) {
    const header = engine.header(format, 16, 16, 1, { legacy: true });
    assert.equal(header.length, 128);
    const fourCC = new TextDecoder().decode(header.subarray(84, 88));
    assert.ok(fourCC === code || (code === "ATI1" && fourCC === "BC4U") || (code === "ATI2" && fourCC === "BC5U"), `${format}: ${fourCC}`);
  }
  assert.throws(() => engine.header("bc7", 16, 16, 1, { legacy: true }), /DX10 header/);
  const file = engine.open(build(image(32, 32), "bc3", { legacy: true }));
  try { assert.deepEqual([file.info.dx10, file.info.format, file.info.dataStart, file.info.mips], [false, "DXT5 (BC3_UNORM)", 128, 6]); }
  finally { file.close(); }
});

test("cube maps read face by face", () => {
  const faces = [0, 1, 2, 3, 4, 5].map((face) => { const { data } = image(16, 16); for (let i = 0; i < data.length; i += 4) data[i + 2] = face * 40; return data; });
  const header = engine.header("bgra8", 16, 16, 1, { cube: true });
  const bytes = new Uint8Array(header.length + 6 * 16 * 16 * 4);
  bytes.set(header);
  faces.forEach((face, index) => bytes.set(engine.encode(face, 16, 16, "bgra8", 1, false), header.length + index * 1024));
  const file = engine.open(bytes);
  try {
    assert.equal(file.info.kind, "cube");
    assert.equal(file.info.layers, 6);
    for (let face = 0; face < 6; face++) assert.deepEqual(file.decode(face, 0).data, faces[face]);
  } finally { file.close(); }
});

test("mipmaps: linear-light color, unit normals, no color bleed from clear pixels", () => {
  const board = new Uint8Array(8 * 8 * 4);
  for (let i = 0; i < 64; i++) { const v = ((i % 8) + Math.floor(i / 8)) % 2 ? 255 : 0; board.set([v, v, v, 255], i * 4); }
  const [color] = engine.mipmaps(board, 8, 8, { mode: "color", straightAlpha: true, coverageCutoff: 0, wrap: true });
  const [data] = engine.mipmaps(board, 8, 8, { mode: "data", straightAlpha: false, coverageCutoff: 0, wrap: true });
  assert.ok(Math.abs(color[0] - 188) <= 2 && Math.abs(data[0] - 128) <= 2, `${color[0]} ${data[0]}`);
  const dots = new Uint8Array(16 * 16 * 4);
  for (let i = 0; i < 256; i++) dots.set((i % 4 === 0 && Math.floor(i / 16) % 4 === 0) ? [255, 0, 0, 255] : [0, 255, 0, 0], i * 4);
  const [down] = engine.mipmaps(dots, 16, 16, { mode: "color", straightAlpha: true, coverageCutoff: 0, wrap: true });
  for (let i = 0; i < down.length; i += 4) if (down[i + 3] > 8) assert.ok(down[i] > 240 && down[i + 1] < 16);
  assert.equal(engine.mipmaps(new Uint8Array(4).fill(255), 1, 1, { mode: "color", straightAlpha: true, coverageCutoff: 0, wrap: false }).length, 0);
});

test("files that aren't DDS are refused clearly", () => {
  assert.throws(() => engine.open(new TextEncoder().encode("not a dds file, just text that is long enough")), /isn’t a DDS file/);
  const cut = build(image(32, 32), "bc7").subarray(0, 300);
  const file = engine.open(cut);
  try { assert.throws(() => file.decode(0, 0), /cut short or damaged/); } finally { file.close(); }
});

test("TGA: true-color, grayscale, 16-bit, color-mapped and run-length encoded, from either corner", () => {
  const source = image(5, 3, { alpha: true });
  assert.deepEqual(decodeTga(encodeTga(source)), source);
  const tga = (type, depth, descriptor, pixels, extra = {}) => {
    const map = extra.map ?? new Uint8Array(0);
    const out = new Uint8Array(18 + map.length + pixels.length);
    out[1] = extra.map ? 1 : 0; out[2] = type; out[5] = extra.mapLength ?? 0; out[7] = extra.mapDepth ?? 0;
    out[12] = 2; out[14] = 2; out[16] = depth; out[17] = descriptor;
    out.set(map, 18); out.set(pixels, 18 + map.length);
    return out;
  };
  // 2 × 2, 24-bit (stored BGR), bottom-left origin: the first stored row (red, green) is the bottom one.
  const bottomUp = decodeTga(tga(2, 24, 0, Uint8Array.of(0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255)));
  assert.deepEqual([...bottomUp.data], [0, 0, 255, 255, 255, 255, 255, 255, 255, 0, 0, 255, 0, 255, 0, 255]);
  // Run-length: one run of 4 identical 32-bit pixels, top-left origin, 8 alpha bits.
  const rle = decodeTga(tga(10, 32, 8 | 32, Uint8Array.of(0x83, 10, 20, 30, 128)));
  assert.deepEqual([...rle.data.subarray(0, 4)], [30, 20, 10, 128]);
  assert.deepEqual(rle.data.subarray(12), rle.data.subarray(0, 4));
  // Grayscale and 16-bit (5:5:5 with 1 alpha bit).
  assert.deepEqual([...decodeTga(tga(3, 8, 32, Uint8Array.of(9, 9, 9, 200))).data.subarray(12)], [200, 200, 200, 255]);
  const sixteen = decodeTga(tga(2, 16, 1 | 32, Uint8Array.of(0x1f, 0x80, 0, 0, 0, 0, 0, 0)));
  assert.deepEqual([...sixteen.data.subarray(0, 4)], [0, 0, 255, 255]);
  assert.equal(sixteen.data[7], 0);
  // Color-mapped: two palette entries.
  const mapped = decodeTga(tga(1, 8, 32, Uint8Array.of(0, 1, 1, 0), { map: Uint8Array.of(255, 0, 0, 0, 0, 255), mapLength: 2, mapDepth: 24 }));
  assert.deepEqual([...mapped.data.subarray(0, 8)], [0, 0, 255, 255, 255, 0, 0, 255]);
  // 32-bit files that say they have no alpha bits are opaque.
  assert.equal(decodeTga(tga(2, 32, 32, new Uint8Array(16))).data[3], 255);
  assert.throws(() => decodeTga(new Uint8Array(10)), /too short/);
  assert.throws(() => decodeTga(tga(2, 24, 0, new Uint8Array(5))), /cut short/);
});

test("PNG output is exact, including the color under clear pixels", () => {
  const source = image(9, 7, { alpha: true });
  source.data.set([12, 34, 56, 0], 0);
  const png = encodeRgbaPng(source.data, 9, 7);
  assert.deepEqual([...png.subarray(1, 4)], [80, 78, 71]);
  assert.equal(png[25], 6);
  // Inflate and undo the Paeth filter to compare bytes.
  let at = 8, idat = [];
  while (at < png.length) { const length = new DataView(png.buffer).getUint32(at); const type = new TextDecoder().decode(png.subarray(at + 4, at + 8)); if (type === "IDAT") idat.push(png.subarray(at + 8, at + 8 + length)); at += 12 + length; }
  const raw = inflateSync(Buffer.concat(idat.map((part) => Buffer.from(part))));
  const out = new Uint8Array(9 * 7 * 4), stride = 36;
  for (let y = 0; y < 7; y++) for (let i = 0; i < stride; i++) {
    const a = i >= 4 ? out[y * stride + i - 4] : 0, b = y ? out[(y - 1) * stride + i] : 0, c = i >= 4 && y ? out[(y - 1) * stride + i - 4] : 0;
    const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
    out[y * stride + i] = (raw[y * (stride + 1) + 1 + i] + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255;
  }
  assert.deepEqual(out, source.data);
  assert.equal(encodeRgbaPng(image(4, 4).data, 4, 4)[25], 2);
});

test("viewer helpers: channels, rebuilt normals, names and format kinds", () => {
  const pixel = Uint8Array.of(10, 20, 30, 40);
  assert.deepEqual([...channelView(pixel, "g")], [20, 20, 20, 255]);
  assert.deepEqual([...channelView(pixel, "a")], [40, 40, 40, 255]);
  assert.deepEqual([...channelView(pixel, "rgb")], [10, 20, 30, 255]);
  assert.equal(channelView(pixel, "rgba"), pixel);
  assert.deepEqual([...rebuildNormalZ(Uint8Array.of(128, 128, 0, 0))], [128, 128, 255, 255]);
  const tilted = rebuildNormalZ(Uint8Array.of(218, 128, 0, 0));
  assert.ok(Math.abs(tilted[2] - Math.round((Math.sqrt(1 - (218 / 127.5 - 1) ** 2) * 0.5 + 0.5) * 255)) <= 1);
  assert.equal(surfaceName("sky.dds", "cube", 3, 6, 0, "png"), "sky_ny.png");
  assert.equal(surfaceName("fog.dds", "volume", 4, 16, 2, "tga"), "fog_z04_mip2.tga");
  assert.equal(surfaceName("ui.dds", "array", 1, 3, 0, "png"), "ui_1.png");
  assert.equal(surfaceName("rock.dds", "texture", 0, 1, 0, "png"), "rock.png");
  assert.equal(ddsName("Brick Wall (2).tga"), "Brick_Wall_2_.dds");
  assert.ok(isTwoChannel("BC5_UNORM") && isTwoChannel("ATI2 (BC5_UNORM)") && !isTwoChannel("BC7_UNORM"));
  assert.ok(isOneChannel("BC4_UNORM") && !isOneChannel("BC7_UNORM"));
  assert.deepEqual(measuredChannels("bc5", true), [0, 1]);
  assert.deepEqual(measuredChannels("bc1", true), [0, 1, 2]);
  assert.deepEqual(measuredChannels("bc7", true), [0, 1, 2, 3]);
  assert.ok(isGray(image(4, 4, { gray: true }).data) && !isGray(image(4, 4).data));
  assert.ok(hasAlpha(image(4, 4, { alpha: true }).data) && !hasAlpha(image(4, 4).data));
});
