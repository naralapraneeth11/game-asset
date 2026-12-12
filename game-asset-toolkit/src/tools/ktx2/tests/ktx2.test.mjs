import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { Document, WebIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS, EXTTextureWebP } from "@gltf-transform/extensions";
import { NodeBasisEncoder } from "ktx2-encoder";
import { compressTextures } from "../glb.ts";
import { KTX2_DEFAULTS, KTX2_LIMITS, codecFor, encodeKtx2, fitSize, gpuBytes, hasAlpha, kindFromName, kindFromSlots, ktx2Name, mipCount, psnr, readKtx2Header, transcodeKtx2, uniqueNames } from "../ktx2.ts";

const encoder = await new NodeBasisEncoder().init();
/** three.js ships the transcoder as a script that defines a global BASIS factory. */
const basisDir = new URL("../../../../node_modules/three/examples/jsm/libs/basis/", import.meta.url);
const factory = new Function("require", "__filename", "__dirname", `${readFileSync(new URL("basis_transcoder.js", basisDir), "utf8")}\nreturn BASIS;`)(createRequire(import.meta.url), fileURLToPath(new URL("basis_transcoder.js", basisDir)), fileURLToPath(basisDir));
const transcoder = await factory({ wasmBinary: readFileSync(new URL("basis_transcoder.wasm", basisDir)) });
transcoder.initializeBasis();

/** A smooth, asymmetric test image: a diagonal gradient with a bright blob near the top left. */
function image(width, height, { alpha = false } = {}) {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4, blob = Math.max(0, 1 - Math.hypot(x - width * 0.25, y - height * 0.2) / (width * 0.2));
    data[i] = Math.round((x / width) * 200 + blob * 55);
    data[i + 1] = Math.round((y / height) * 180 + blob * 60);
    data[i + 2] = Math.round(90 + blob * 120);
    data[i + 3] = alpha ? Math.round((x / (width - 1)) * 255) : 255;
  }
  return { width, height, data };
}
const flip = ({ width, height, data }) => { const out = new Uint8Array(data.length), row = width * 4; for (let y = 0; y < height; y++) out.set(data.subarray(y * row, (y + 1) * row), (height - 1 - y) * row); return out; };

test("kinds come from file names", () => {
  for (const name of ["Brick_Normal.png", "rock-normal-gl.jpg", "metal_nrm.png", "wall_n.png", "BarkNormalDX.png"]) assert.equal(kindFromName(name), "normal", name);
  for (const name of ["brick_roughness.jpg", "rock_AO.png", "Metal_Metallic.png", "crate-orm.png", "cliff_height.png", "leaf_mask.png", "door_r.png"]) assert.equal(kindFromName(name), "data", name);
  for (const name of ["brick_diffuse.jpg", "Albedo.png", "hero_basecolor.png", "sky.jpg", "Normandy_castle.png", "emissive.png"]) assert.equal(kindFromName(name), "color", name);
  assert.equal(kindFromSlots(["normalTexture"], false), "normal");
  assert.equal(kindFromSlots(["clearcoatNormalTexture"], false), "normal");
  assert.equal(kindFromSlots(["baseColorTexture"], true), "color");
  assert.equal(kindFromSlots(["metallicRoughnessTexture", "occlusionTexture"], false), "data");
});

test("presets pick the codec per kind", () => {
  assert.deepEqual(["color", "normal", "data"].map((kind) => codecFor(kind, "balanced")), ["etc1s", "uastc", "etc1s"]);
  assert.deepEqual(["color", "normal", "data"].map((kind) => codecFor(kind, "smallest")), ["etc1s", "etc1s", "etc1s"]);
  assert.deepEqual(["color", "normal", "data"].map((kind) => codecFor(kind, "quality")), ["uastc", "uastc", "uastc"]);
});

test("sizes fit the largest side, the encoder limit and the rounding", () => {
  assert.deepEqual(fitSize(1024, 1024, 0, "four"), { width: 1024, height: 1024, reasons: [] });
  assert.deepEqual(fitSize(1023, 767, 0, "four"), { width: 1024, height: 768, reasons: ["round"] });
  assert.deepEqual(fitSize(1023, 767, 0, "none"), { width: 1023, height: 767, reasons: [] });
  assert.deepEqual(fitSize(1000, 600, 0, "pow2"), { width: 1024, height: 512, reasons: ["round"] });
  assert.deepEqual(fitSize(2048, 1024, 512, "four"), { width: 512, height: 256, reasons: ["max"] });
  const big = fitSize(4096, 4096, 0, "four");
  assert.deepEqual(big, { width: 2048, height: 2048, reasons: ["limit"] });
  assert.ok(fitSize(4096, 3072, 0, "four").width * 3072 <= KTX2_LIMITS.pixels);
  // Rounding up to a power of two can go over the limit, which halves again.
  const pow = fitSize(3500, 3500, 0, "pow2");
  assert.ok(pow.width * pow.height <= KTX2_LIMITS.pixels && Number.isInteger(Math.log2(pow.width)), JSON.stringify(pow));
  assert.deepEqual(fitSize(3, 2, 0, "four"), { width: 4, height: 4, reasons: ["round"] });
});

test("GPU memory counts mip levels and whole blocks", () => {
  assert.equal(gpuBytes(4, 4, 32, false), 64);
  assert.equal(gpuBytes(1024, 1024, 32, true), [...Array(11)].reduce((sum, _, level) => sum + (1024 >> level) ** 2 * 4, 0));
  // 8 bits per pixel: 16 bytes per 4 × 4 block; the 2 × 2 and 1 × 1 levels still take a whole block.
  assert.equal(gpuBytes(8, 8, 8, true), 4 * 16 + 16 + 16 + 16);
  assert.equal(gpuBytes(8, 8, 4, false), 4 * 8);
  assert.equal(mipCount(1024, 512), 11);
  assert.equal(mipCount(1, 1), 1);
});

test("names, alpha and PSNR helpers", () => {
  assert.equal(ktx2Name("Brick Wall (1).png"), "Brick_Wall_1_.ktx2");
  assert.deepEqual(uniqueNames(["a.ktx2", "b.ktx2", "A.ktx2", "a.ktx2"]), ["a.ktx2", "b.ktx2", "A-2.ktx2", "a-3.ktx2"]);
  const { data } = image(8, 8);
  assert.equal(hasAlpha(data), false);
  assert.equal(hasAlpha(image(8, 8, { alpha: true }).data), true);
  assert.equal(psnr(data, data), Infinity);
  const off = data.map((value, index) => index % 4 === 3 ? value : Math.min(255, value + 1));
  assert.ok(Math.abs(psnr(data, off) - 48.13) < 0.01);
});

test("color textures encode as sRGB ETC1S with a full mip chain, and decode close to the source", () => {
  const source = image(128, 64);
  const bytes = encodeKtx2(encoder, source, { kind: "color", codec: "etc1s", settings: KTX2_DEFAULTS });
  const header = readKtx2Header(bytes);
  assert.equal(header.codec, "etc1s");
  assert.equal(header.srgb, true);
  assert.equal(header.supercompression, 1);
  assert.deepEqual([header.width, header.height, header.levels, header.faces, header.layers], [128, 64, mipCount(128, 64), 1, 0]);
  const decoded = transcodeKtx2(transcoder, bytes);
  assert.deepEqual([decoded.width, decoded.height], [128, 64]);
  assert.ok(psnr(source.data, decoded.data) > 32, `PSNR ${psnr(source.data, decoded.data)}`);
});

test("normal and data maps are linear; UASTC is near-lossless and Zstandard-compressed", () => {
  const source = image(64, 64);
  const normal = encodeKtx2(encoder, source, { kind: "normal", codec: "uastc", settings: KTX2_DEFAULTS });
  const header = readKtx2Header(normal);
  assert.equal(header.codec, "uastc");
  assert.equal(header.srgb, false);
  assert.equal(header.supercompression, 2);
  assert.ok(psnr(source.data, transcodeKtx2(transcoder, normal).data) > 40);
  const data = readKtx2Header(encodeKtx2(encoder, source, { kind: "data", codec: "etc1s", settings: KTX2_DEFAULTS }));
  assert.equal(data.codec, "etc1s");
  assert.equal(data.srgb, false);
});

test("settings reach the encoder: mipmaps, quality, flipping and alpha", () => {
  const source = image(64, 64);
  assert.equal(readKtx2Header(encodeKtx2(encoder, source, { kind: "color", codec: "etc1s", settings: { ...KTX2_DEFAULTS, mipmaps: false } })).levels, 1);
  const low = encodeKtx2(encoder, source, { kind: "color", codec: "etc1s", settings: { ...KTX2_DEFAULTS, etc1sQuality: 1 } });
  const high = encodeKtx2(encoder, source, { kind: "color", codec: "etc1s", settings: { ...KTX2_DEFAULTS, etc1sQuality: 255 } });
  assert.ok(psnr(source.data, transcodeKtx2(transcoder, high).data) > psnr(source.data, transcodeKtx2(transcoder, low).data));
  const flipped = transcodeKtx2(transcoder, encodeKtx2(encoder, source, { kind: "color", codec: "uastc", settings: KTX2_DEFAULTS, flipY: true }));
  assert.ok(psnr(flip(source), flipped.data) > 40 && psnr(source.data, flipped.data) < 25);
  const clear = image(64, 64, { alpha: true });
  const withAlpha = transcodeKtx2(transcoder, encodeKtx2(encoder, clear, { kind: "color", codec: "etc1s", settings: KTX2_DEFAULTS }));
  assert.ok(psnr(clear.data, withAlpha.data, true) > 30);
  assert.throws(() => readKtx2Header(new Uint8Array(100)), /isn’t a KTX2 file/);
});

test("GLB textures get the kind their material slots call for", async () => {
  const doc = new Document();
  doc.createBuffer();
  const rasters = { 1: image(64, 64), 2: image(32, 32), 3: image(64, 32), 4: image(48, 48) };
  const texture = (id, mime = "image/png") => doc.createTexture(`tex${id}`).setImage(new Uint8Array([id, 0, 0, 0])).setMimeType(mime);
  const base = texture(1), normal = texture(2), orm = texture(3), webp = texture(4, "image/webp");
  const already = texture(9, "image/ktx2"), unused = texture(5);
  doc.createExtension(EXTTextureWebP);
  doc.createMaterial("m").setBaseColorTexture(base).setNormalTexture(normal).setMetallicRoughnessTexture(orm).setOcclusionTexture(orm).setEmissiveTexture(webp);
  doc.createMaterial("k").setBaseColorTexture(already);
  const fits = [];
  const decode = async (bytes, mime, fit) => { const { width, height } = fit(rasters[bytes[0]].width, rasters[bytes[0]].height); fits.push([bytes[0], mime, width]); return { raster: rasters[bytes[0]], sourceWidth: width, sourceHeight: height }; };
  const calls = [];
  const report = await compressTextures(doc, encoder, transcoder, decode, KTX2_DEFAULTS, (done, total, name) => calls.push([done, total, name]));
  assert.deepEqual(report.map((entry) => [entry.name, entry.kind, entry.codec, entry.skipped ?? null]), [
    ["tex1", "color", "etc1s", null], ["tex2", "normal", "uastc", null], ["tex3", "data", "etc1s", null], ["tex4", "color", "etc1s", null],
    ["tex9", null, null, "Already KTX2"], ["tex5", null, null, "Not used by any material"],
  ]);
  assert.deepEqual(report[2].slots.sort(), ["metallicRoughnessTexture", "occlusionTexture"]);
  assert.deepEqual(fits.map(([id, mime]) => [id, mime]), [[1, "image/png"], [2, "image/png"], [3, "image/png"], [4, "image/webp"]]);
  for (const entry of report.slice(0, 4)) assert.ok(entry.psnr > 30, `${entry.name} PSNR ${entry.psnr}`);
  assert.deepEqual(calls.at(-1), [6, 6, ""]);
  assert.equal(readKtx2Header(base.getImage()).srgb, true);
  assert.equal(readKtx2Header(normal.getImage()).srgb, false);
  assert.equal(readKtx2Header(normal.getImage()).codec, "uastc");
  assert.equal(readKtx2Header(orm.getImage()).srgb, false);
  assert.equal(unused.getMimeType(), "image/png");
  const used = doc.getRoot().listExtensionsUsed().map((extension) => [extension.extensionName, extension.isRequired()]);
  assert.deepEqual(used, [["KHR_texture_basisu", true]]);
  // The written GLB reads back with KTX2 images in place.
  const io = new WebIO().registerExtensions(ALL_EXTENSIONS);
  const back = await io.readBinary(await io.writeBinary(doc));
  assert.deepEqual(back.getRoot().listTextures().map((item) => item.getMimeType()), ["image/ktx2", "image/ktx2", "image/ktx2", "image/ktx2", "image/ktx2", "image/png"]);
  assert.ok(back.getRoot().listExtensionsUsed().some((extension) => extension.extensionName === "KHR_texture_basisu"));
});

test("GLB textures that can't be read are reported, not fatal", async () => {
  const doc = new Document();
  doc.createBuffer();
  const good = doc.createTexture("good").setImage(new Uint8Array([1])).setMimeType("image/png");
  const bad = doc.createTexture("bad").setImage(new Uint8Array([2])).setMimeType("image/png");
  const odd = doc.createTexture("odd").setImage(new Uint8Array([3])).setMimeType("image/gif");
  doc.createMaterial().setBaseColorTexture(good).setEmissiveTexture(bad).setNormalTexture(odd);
  const decode = async (bytes, mime, fit) => { if (bytes[0] === 2) throw new Error("broken"); const raster = image(16, 16); fit(16, 16); return { raster, sourceWidth: 16, sourceHeight: 16 }; };
  const report = await compressTextures(doc, encoder, null, decode, { ...KTX2_DEFAULTS, preset: "smallest" });
  assert.deepEqual(report.map((entry) => [entry.name, entry.codec, entry.skipped ?? null, entry.psnr]), [["good", "etc1s", null, null], ["bad", "etc1s", "The image couldn’t be read", null], ["odd", null, "image/gif images aren’t supported", null]]);
  assert.equal(good.getMimeType(), "image/ktx2");
  assert.equal(bad.getMimeType(), "image/png");
});
