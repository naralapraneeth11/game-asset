import assert from "node:assert/strict";
import test from "node:test";
import { gzipSync } from "node:zlib";
import { TarReader, TarError, parsePax } from "../tar.ts";
import { decodePsd, PsdError } from "../psd.ts";
import {
  GuidScanner, PackageReader, buildTree, cleanPath, compressible, initialOpen, initialSelection, kindOf, outputFiles, previewKind, safePath, usedBy, withDependencies,
} from "../unitypackage.ts";

const encoder = new TextEncoder();
const bytes = (value) => (typeof value === "string" ? encoder.encode(value) : value);

/** One 512-byte tar header, ustar or GNU style. */
function header(name, size, flag = "0", { prefix = "", gnu = false, base256 = false } = {}) {
  const block = new Uint8Array(512);
  const put = (text, offset, length) => block.set(encoder.encode(text).subarray(0, length), offset);
  put(name, 0, 100);
  put("0000644\0", 100, 8); put("0000000\0", 108, 8); put("0000000\0", 116, 8);
  if (base256) { block[124] = 0x80; let value = size; for (let index = 135; index > 124; index--) { block[index] = value & 255; value = Math.floor(value / 256); } }
  else put(size.toString(8).padStart(11, "0") + "\0", 124, 12);
  put("14500000000\0", 136, 12);
  put("        ", 148, 8);
  put(flag, 156, 1);
  if (gnu) put("ustar  \0", 257, 8); else { put("ustar\0", 257, 6); put("00", 263, 2); }
  if (prefix) put(prefix, 345, 155);
  let sum = 0;
  for (const byte of block) sum += byte;
  put(sum.toString(8).padStart(6, "0") + "\0 ", 148, 8);
  return block;
}

function pad(data) {
  const out = new Uint8Array(Math.ceil(data.length / 512) * 512);
  out.set(data);
  return out;
}

/** A tar of [name, data | null (directory), options] entries. */
function tar(entries, { end = true } = {}) {
  const parts = [];
  for (const [name, data, options = {}] of entries) {
    if (options.long) {
      const longName = bytes(`${name}\0`);
      parts.push(header("././@LongLink", longName.length, "L", { gnu: true }), pad(longName));
    }
    if (options.pax) {
      const records = Object.entries(options.pax).map(([key, value]) => {
        const body = ` ${key}=${value}\n`;
        let length = body.length + 1;
        while (`${length}${body}`.length !== length) length++;
        return `${length}${body}`;
      }).join("");
      parts.push(header("PaxHeader", bytes(records).length, "x"), pad(bytes(records)));
    }
    const body = data === null ? new Uint8Array(0) : bytes(data);
    parts.push(header(options.long ? name.slice(0, 99) : options.headerName ?? name, options.paxSize ? 0 : body.length, data === null ? "5" : options.flag ?? "0", options), pad(body));
  }
  if (end) parts.push(new Uint8Array(1024));
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) { out.set(part, offset); offset += part.length; }
  return out;
}

function readTar(archive, chunk = archive.length) {
  const entries = [];
  let current = null;
  const reader = new TarReader({
    entry(entry) { current = { ...entry, data: [] }; entries.push(current); return true; },
    data(part) { current.data.push(...part); },
    close() { current.closed = true; },
  });
  for (let offset = 0; offset < archive.length; offset += chunk) reader.push(archive.subarray(offset, offset + chunk));
  reader.end();
  return entries.map((entry) => ({ ...entry, text: new TextDecoder().decode(new Uint8Array(entry.data)) }));
}

test("the tar reader handles ustar prefixes, GNU long names, pax paths and base-256 sizes, in any chunk size", () => {
  const long = `./${"a".repeat(40)}/${"b".repeat(80)}/asset`;
  const archive = tar([
    ["./", null],
    ["./guid/asset", "hello"],
    ["name.txt", "prefixed", { prefix: "some/dir" }],
    [long, "long body", { long: true }],
    ["short", "pax body", { pax: { path: "pax/named/file.txt" } }],
    ["big", "x".repeat(700), { base256: true }],
    ["link", "", { flag: "2" }],
  ]);
  for (const chunk of [1, 7, 511, 512, 513, archive.length]) {
    const entries = readTar(archive, chunk);
    assert.deepEqual(entries.map((entry) => [entry.name, entry.type, entry.text]), [
      ["./", "directory", ""],
      ["./guid/asset", "file", "hello"],
      ["some/dir/name.txt", "file", "prefixed"],
      [long, "file", "long body"],
      ["pax/named/file.txt", "file", "pax body"],
      ["big", "file", "x".repeat(700)],
      ["link", "other", ""],
    ], `chunk ${chunk}`);
    assert.ok(entries.filter((entry) => entry.type === "file").every((entry) => entry.closed));
  }
});

test("the tar reader tells a damaged, cut-short or foreign archive apart", () => {
  const archive = tar([["a", "x".repeat(1000)], ["b", "5678"]]);
  assert.throws(() => readTar(archive.subarray(0, 512 + 100)), (error) => error instanceof TarError && error.code === "truncated");
  assert.throws(() => readTar(archive.subarray(0, 1536 + 100)), (error) => error instanceof TarError && error.code === "truncated", "inside a header");
  // Cut between entries, or in the last padding, with no end marker: every file arrived.
  assert.equal(readTar(archive.subarray(0, 1536)).length, 1);
  assert.equal(readTar(archive.subarray(0, 1536 + 512 + 100)).length, 2);
  const damaged = archive.slice(); damaged[1536 + 3] ^= 0xff;
  assert.throws(() => readTar(damaged), (error) => error instanceof TarError && error.code === "damaged");
  assert.throws(() => readTar(encoder.encode("not a tar".padEnd(600, "!"))), (error) => error instanceof TarError && error.code === "not-tar");
  assert.throws(() => readTar(new Uint8Array(0)), (error) => error instanceof TarError && error.code === "not-tar");
  assert.deepEqual(parsePax(encoder.encode("18 path=some/file\n13 size=1234\n")), { path: "some/file", size: "1234" });
});

test("GUID references are found wherever the chunks split them", () => {
  const id = "0123456789abcdef0123456789ABCDEF";
  const text = encoder.encode(`m_Texture: {fileID: 2800000, guid: ${id}, type: 3}\nguid: nothex00000000000000000000000000\nguid: ${"f".repeat(32)}`);
  for (let split = 0; split <= text.length; split++) {
    const scanner = new GuidScanner();
    scanner.push(text.subarray(0, split)); scanner.push(text.subarray(split));
    assert.deepEqual([...scanner.found].sort(), [id.toLowerCase(), "f".repeat(32)], `split at ${split}`);
  }
});

const G = (n) => n.toString(16).padStart(32, "0");
const yaml = (refs) => `%YAML 1.1\n%TAG !u! tag:unity3d.com,2011:\n--- !u!21 &2100000\n${refs.map((ref) => `  ref: {fileID: 1, guid: ${ref}, type: 2}`).join("\n")}\n`;

function samplePackage() {
  const entries = [
    [".", null],
    ["./.icon.png", "ICON"],
    [`./${G(1)}`, null], [`./${G(1)}/pathname`, "Assets/Art"], [`./${G(1)}/asset.meta`, `guid: ${G(1)}\nfolderAsset: yes\n`],
    [`./${G(2)}/asset`, "FBXDATA"], [`./${G(2)}/pathname`, "Assets/Art/Rock.fbx\n00"], [`./${G(2)}/asset.meta`, `guid: ${G(2)}\nexternalObjects:\n  second: {fileID: 2100000, guid: ${G(3)}, type: 2}\n`], [`./${G(2)}/preview.png`, "THUMB"],
    [`./${G(3)}/pathname`, "Assets/Art/Rock.mat"], [`./${G(3)}/asset`, yaml([G(4), "0000000000000000f000000000000000", G(3)])], [`./${G(3)}/asset.meta`, `guid: ${G(3)}\n`],
    [`./${G(4)}/asset`, "PNGDATA"], [`./${G(4)}/pathname`, "Assets\\Art\\Textures\\Rock.png"],
    [`./${G(5)}/asset`, yaml([G(2), G(3)])], [`./${G(5)}/pathname`, "Assets/Art/Rock.prefab"],
    [`./${G(6)}/asset`, "BINARY\0DATA"], [`./${G(6)}/pathname`, "Assets/Art/Data.asset"],
    [`./${G(7)}/asset`, "first"], [`./${G(7)}/pathname`, "Assets/Readme.txt"],
    [`./${G(8)}/asset`, "second"], [`./${G(8)}/pathname`, "Assets/Readme.txt"],
    [`./${G(9)}/asset`, "escape"], [`./${G(9)}/pathname`, "../../etc/./passwd"],
    [`./${G(10)}/asset`, "lost"],
    [`./${G(11)}/asset`, "file in the way"], [`./${G(11)}/pathname`, "Assets/Art/Textures"],
    ["./stray.txt", "ignored"],
  ];
  return tar(entries);
}

function openPackage(archive, chunk = 4096) {
  const reader = new PackageReader();
  const gz = gzipSync(archive);
  const raw = new Uint8Array(archive);
  for (let offset = 0; offset < raw.length; offset += chunk) reader.push(raw.subarray(offset, offset + chunk));
  return reader.finish("Sample.unitypackage", gz.length);
}

test("a package becomes assets with clean, unique paths, metas, thumbnails and references", async () => {
  const pkg = openPackage(samplePackage(), 333);
  const byPath = new Map(pkg.assets.map((asset) => [asset.path, asset]));
  assert.deepEqual([...byPath.keys()].sort(), [
    "Assets/Art", "Assets/Art/Data.asset", "Assets/Art/Rock.fbx", "Assets/Art/Rock.mat", "Assets/Art/Rock.prefab", "Assets/Art/Textures (2)", "Assets/Art/Textures/Rock.png",
    "Assets/Readme (2).txt", "Assets/Readme.txt", `Unnamed/${G(10)}`, "etc/passwd",
  ]);
  const folder = byPath.get("Assets/Art");
  assert.equal(folder.folder, true);
  assert.equal(folder.data, null);
  assert.ok(folder.meta);
  const rock = byPath.get("Assets/Art/Rock.fbx");
  assert.equal(rock.kind, "model");
  assert.equal(await rock.data.text(), "FBXDATA");
  assert.equal(await rock.thumbnail.text(), "THUMB");
  assert.deepEqual(rock.uses, [G(3)], "a model's .meta remaps its material");
  const material = byPath.get("Assets/Art/Rock.mat");
  assert.deepEqual(material.uses, [G(4)], "itself excluded");
  assert.equal(material.outside, 1, "the built-in shader is outside the package");
  assert.deepEqual(byPath.get("Assets/Art/Rock.prefab").uses.sort(), [G(2), G(3)]);
  assert.equal(byPath.get("Assets/Art/Data.asset").binary, true);
  assert.equal(material.binary, false);
  assert.equal(await byPath.get("Assets/Readme.txt").data.text(), "first");
  assert.equal(await pkg.icon.text(), "ICON");
  assert.equal(pkg.notes.length, 3);
  assert.match(pkg.notes.join(" "), /1 file has no path/);
  assert.match(pkg.notes.join(" "), /2 files share their path/);
  assert.match(pkg.notes.join(" "), /1 unexpected entry was skipped/);
});

test("the tree, first-open folders, dependencies and selections", () => {
  const pkg = openPackage(samplePackage());
  const tree = buildTree(pkg.assets);
  assert.deepEqual(tree.children.map((node) => node.name), ["Assets", "etc", "Unnamed"]);
  const assets = tree.children[0];
  assert.deepEqual(assets.children.map((node) => [node.name, node.folder]), [["Art", true], ["Readme (2).txt", false], ["Readme.txt", false]]);
  const art = assets.children[0];
  assert.ok(art.asset, "the folder record is attached");
  assert.deepEqual(art.children.map((node) => node.name), ["Textures", "Data.asset", "Rock.fbx", "Rock.mat", "Rock.prefab", "Textures (2)"]);
  assert.deepEqual([...initialOpen(tree)], ["assets"]);
  const byId = new Map(pkg.assets.map((asset) => [asset.id, asset]));
  assert.deepEqual([...withDependencies([G(5)], byId)].sort(), [G(2), G(3), G(4), G(5)]);
  assert.deepEqual(usedBy(pkg.assets).get(G(3)).sort(), [G(2), G(5)]);
  const models = initialSelection(pkg.assets, "models");
  assert.deepEqual([...models].sort(), [G(2), G(4)]);
  assert.equal(initialSelection(pkg.assets, "all").size, pkg.assets.filter((asset) => !asset.folder).length);
});

test("output files bring .meta files and their folders' .meta files only when asked", () => {
  const pkg = openPackage(samplePackage());
  const without = outputFiles(pkg.assets, new Set([G(2)]), false);
  assert.deepEqual(without.map((file) => [file.path, file.deflate]), [["Assets/Art/Rock.fbx", false]]);
  const withMetas = outputFiles(pkg.assets, new Set([G(2), G(3)]), true);
  assert.deepEqual(withMetas.map((file) => [file.path, file.deflate]), [
    ["Assets/Art/Rock.fbx", false], ["Assets/Art/Rock.fbx.meta", true], ["Assets/Art/Rock.mat", true], ["Assets/Art/Rock.mat.meta", true], ["Assets/Art.meta", true],
  ]);
});

test("paths are cleaned for the archive and made safe on every OS", () => {
  assert.equal(cleanPath("Assets\\A\\./B/../C.png\r\n00"), "Assets/A/B/C.png");
  assert.equal(cleanPath("  \n"), "");
  assert.equal(safePath("Assets/Docs/Notes: v1?.txt"), "Assets/Docs/Notes_ v1_.txt");
  assert.equal(safePath("Assets/CON/aux.txt/name. "), "Assets/_CON/_aux.txt/name");
  assert.equal(safePath("../.."), "file");
  assert.equal(kindOf("Rock.FBX"), "model");
  assert.equal(kindOf("a.shadergraph"), "code");
  assert.equal(kindOf("weird.xyz"), "other");
  assert.equal(previewKind("a.psd"), "decoded-image");
  assert.equal(previewKind("a.mat"), "text");
  assert.equal(previewKind("a.blend"), "none");
  assert.equal(compressible("a.cs"), true);
  assert.equal(compressible("a.png"), false);
});

/** A flat 8-bit PSD from planar channels; `layers` sets the layer count, negative for transparency. */
function psd({ width, height, depth = 8, mode = 3, planes, rle = true, layers = 0, version = 1, palette = null, merged = true }) {
  const rowBytes = depth === 1 ? Math.ceil(width / 8) : width * (depth / 8);
  const packbits = (row) => {
    const out = [];
    for (let index = 0; index < row.length;) {
      let run = 1;
      while (index + run < row.length && run < 128 && row[index + run] === row[index]) run++;
      if (run >= 2) { out.push(257 - run, row[index]); index += run; continue; }
      let literal = 1;
      while (index + literal < row.length && literal < 128 && row[index + literal] !== row[index + literal - 1]) literal++;
      out.push(literal - 1, ...row.slice(index, index + literal));
      index += literal;
    }
    return out;
  };
  const u16 = (value) => [value >> 8, value & 255];
  const u32 = (value) => [value >>> 24, (value >> 16) & 255, (value >> 8) & 255, value & 255];
  const out = [...encoder.encode("8BPS"), ...u16(version), 0, 0, 0, 0, 0, 0, ...u16(planes.length), ...u32(height), ...u32(width), ...u16(depth), ...u16(mode)];
  const colorData = palette ?? [];
  out.push(...u32(colorData.length), ...colorData);
  const resources = merged ? [] : [...encoder.encode("8BIM"), ...u16(1057), 0, 0, ...u32(5), ...u32(1), 0, 0];
  out.push(...u32(resources.length), ...resources);
  const layerInfo = layers ? [...(version === 2 ? [0, 0, 0, 0, ...u32(2)] : u32(2)), ...u16(layers & 0xffff)] : [];
  const section = [...layerInfo, ...(layers ? u32(0) : [])];
  if (version === 2) out.push(0, 0, 0, 0, ...u32(section.length)); else out.push(...u32(section.length));
  out.push(...section);
  out.push(...u16(rle ? 1 : 0));
  if (rle) {
    const rows = planes.flatMap((plane) => Array.from({ length: height }, (_, row) => packbits([...plane.slice(row * rowBytes, (row + 1) * rowBytes)])));
    for (const row of rows) out.push(...(version === 2 ? u32(row.length) : u16(row.length)));
    for (const row of rows) out.push(...row);
  } else for (const plane of planes) out.push(...plane);
  return new Uint8Array(out);
}

test("PSD merged images decode in RGB, grayscale, indexed, bitmap and 16-bit, raw and RLE, PSD and PSB", () => {
  const width = 5, height = 3, count = width * height;
  const r = Array.from({ length: count }, (_, index) => (index * 17) & 255);
  const g = Array.from({ length: count }, (_, index) => index < 7 ? 200 : 10);
  const b = Array.from({ length: count }, () => 99);
  for (const rle of [false, true]) for (const version of [1, 2]) {
    const image = decodePsd(psd({ width, height, planes: [r, g, b], rle, version }));
    assert.equal(image.width, width); assert.equal(image.height, height);
    for (let index = 0; index < count; index++) assert.deepEqual([...image.data.subarray(index * 4, index * 4 + 4)], [r[index], g[index], b[index], 255], `rle ${rle} v${version} pixel ${index}`);
  }
  const gray = decodePsd(psd({ width, height, mode: 1, planes: [r, g] }));
  assert.deepEqual([...gray.data.subarray(4, 8)], [17, 17, 17, 200], "a flat file's extra channel is its alpha");
  const palette = [...Array(256).keys()].map((value) => value).concat([...Array(256).keys()].map((value) => 255 - value), Array(256).fill(7));
  const indexed = decodePsd(psd({ width, height, mode: 2, planes: [r], palette }));
  assert.deepEqual([...indexed.data.subarray(4, 8)], [17, 238, 7, 255]);
  const bits = decodePsd(psd({ width: 10, height: 1, depth: 1, mode: 0, planes: [[0b10100000, 0b01000000]], rle: false }));
  assert.deepEqual([...bits.data].filter((_, index) => index % 4 === 0), [0, 255, 0, 255, 255, 255, 255, 255, 255, 0], "1 is black");
  const deep = decodePsd(psd({ width: 2, height: 1, depth: 16, planes: [[0x12, 0x34, 0xff, 0xff], [0, 0, 0x80, 0], [0, 0, 0, 0]], rle: false }));
  assert.deepEqual([...deep.data], [0x12, 0, 0, 255, 0xff, 0x80, 0, 255]);
});

test("PSD transparency is unmatted from white only when the document has transparency", () => {
  const planes = [[255, 128], [255, 128], [255, 191], [0, 128]];
  const transparent = decodePsd(psd({ width: 2, height: 1, planes, layers: -1 }));
  assert.deepEqual([...transparent.data], [255, 255, 255, 0, 2, 2, 128, 128]);
  const saved = decodePsd(psd({ width: 2, height: 1, planes, layers: 1 }));
  assert.deepEqual([...saved.data], [255, 255, 255, 0, 128, 128, 191, 128], "a saved alpha channel leaves color alone");
  assert.equal(decodePsd(psd({ width: 2, height: 1, planes, merged: false })).merged, false);
});

test("PSD errors are readable", () => {
  const good = psd({ width: 4, height: 4, planes: [Array(16).fill(1), Array(16).fill(2), Array(16).fill(3)] });
  assert.throws(() => decodePsd(good.subarray(0, good.length - 3)), PsdError);
  assert.throws(() => decodePsd(encoder.encode("GIF89a".padEnd(40, "\0"))), /not a Photoshop file/);
  const zipped = psd({ width: 4, height: 4, planes: [Array(16).fill(1)], rle: false });
  zipped[zipped.length - 16 - 1] = 2;
  assert.throws(() => decodePsd(zipped), /ZIP compression/);
  const lab = psd({ width: 1, height: 1, mode: 9, planes: [[1], [2], [3]], rle: false });
  assert.throws(() => decodePsd(lab), /Lab color/);
});
