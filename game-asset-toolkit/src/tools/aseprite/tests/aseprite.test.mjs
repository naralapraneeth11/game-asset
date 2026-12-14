import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { SHEET_DEFAULTS, alphaBounds, animations, asepriteJson, drawSheet, godotSpriteFrames, isShown, planSheet, scaleImage, stem, tagOrder } from "../aseprite.ts";
import { AseEngine } from "../engine.ts";

const engine = await AseEngine.fromBytes(readFileSync(new URL("../../../../public/tools/aseprite/ase-engine.wasm", import.meta.url)));
const data = (name) => new Uint8Array(readFileSync(new URL(`./data/${name}`, import.meta.url)));

/** Decodes the 8-bit PNGs Aseprite exports (gray, RGB, palette, gray + alpha, RGBA). */
function png(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 8, width = 0, height = 0, type = 0, depth = 0, palette = null, alpha = null;
  const idat = [];
  while (at < bytes.length) {
    const length = view.getUint32(at), kind = String.fromCharCode(...bytes.subarray(at + 4, at + 8)), body = bytes.subarray(at + 8, at + 8 + length);
    if (kind === "IHDR") { width = view.getUint32(at + 8); height = view.getUint32(at + 12); depth = body[8]; type = body[9]; }
    if (kind === "PLTE") palette = body;
    if (kind === "tRNS") alpha = body;
    if (kind === "IDAT") idat.push(body);
    at += 12 + length;
  }
  assert.equal(depth, 8, "test PNGs are 8-bit");
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type];
  const stride = width * channels, raw = inflateSync(Buffer.concat(idat.map((part) => Buffer.from(part))));
  const rows = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) for (let i = 0; i < stride; i++) {
    const a = i >= channels ? rows[y * stride + i - channels] : 0, b = y ? rows[(y - 1) * stride + i] : 0, c = i >= channels && y ? rows[(y - 1) * stride + i - channels] : 0;
    const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
    const filter = raw[y * (stride + 1)], value = raw[y * (stride + 1) + 1 + i];
    rows[y * stride + i] = (value + [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][filter]) & 255;
  }
  const out = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const s = rows.subarray(i * channels, i * channels + channels);
    out.set(type === 6 ? s : type === 2 ? [s[0], s[1], s[2], 255] : type === 0 ? [s[0], s[0], s[0], 255] : type === 4 ? [s[0], s[0], s[0], s[1]] : [palette[s[0] * 3], palette[s[0] * 3 + 1], palette[s[0] * 3 + 2], alpha && s[0] < alpha.length ? alpha[s[0]] : 255], i * 4);
  }
  return { width, height, data: out };
}

/** Same pixels, or both fully transparent (whatever color hides under alpha 0). */
function differences(a, b) {
  let count = 0;
  for (let i = 0; i < a.length; i += 4) {
    if (a[i + 3] === 0 && b[i + 3] === 0) continue;
    if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2] || a[i + 3] !== b[i + 3]) count++;
  }
  return count;
}

test("frames match Aseprite's own exports: layers, groups, linked cels, indexed, grayscale, tilemaps", () => {
  const cases = [
    ["layers_and_tags", ["layers_and_tags_01", "layers_and_tags_02", "layers_and_tags_03", "layers_and_tags_04"]],
    ["linked_cels", ["linked_cels_01", "linked_cels_02", "linked_cels_03"]],
    ["transparency", ["transparency_01", "transparency_02"]],
    ["indexed", ["indexed_01"]],
    ["grayscale", ["grayscale"]],
    ["tilemap", ["tilemap"]],
    ["background", ["background"]],
  ];
  for (const [file, references] of cases) {
    const info = engine.open(data(`${file}.aseprite`));
    references.forEach((reference, frame) => {
      const expected = png(data(`${reference}.png`));
      assert.deepEqual([info.width, info.height], [expected.width, expected.height], file);
      assert.equal(differences(engine.render(frame), expected.data), 0, `${file} frame ${frame}`);
    });
  }
});

test("info lists layers, tags, durations and color mode", () => {
  const info = engine.open(data("layers_and_tags.aseprite"));
  assert.deepEqual([info.width, info.height, info.frames.length, info.layers.length, info.tags.length, info.colorMode], [16, 16, 4, 6, 3, "rgba"]);
  assert.ok(info.frames.every((ms) => ms > 0));
  assert.ok(info.layers.some((layer) => layer.type === "group"), JSON.stringify(info.layers));
  for (const layer of info.layers) assert.ok(layer.parent === -1 || info.layers[layer.parent].type === "group");
  assert.ok(info.tags.every((tag) => tag.from <= tag.to && ["forward", "reverse", "pingpong"].includes(tag.direction)));
  assert.equal(engine.open(data("indexed.aseprite")).colorMode, "indexed");
  assert.equal(engine.open(data("grayscale.aseprite")).colorMode, "grayscale");
  const sliced = engine.open(data("slice.aseprite"));
  assert.ok(sliced.slices.length > 0 && sliced.slices[0].keys.length > 0, JSON.stringify(sliced.slices));
});

test("hiding layers and groups leaves them out, as Aseprite would", () => {
  const info = engine.open(data("layers_and_tags.aseprite"));
  const all = info.layers.map(() => true);
  const full = engine.render(1);
  engine.setVisible(all.map(() => false));
  assert.ok(engine.render(1).every((value, index) => index % 4 !== 3 || value === 0), "nothing shown with every layer hidden");
  // Hiding one drawn layer changes the frame; showing it again restores it exactly.
  const drawn = info.layers.findIndex((layer, index) => layer.type === "normal" && isShown(info.layers, info.layers.map((l) => l.visible), index));
  engine.setVisible(all.map((_, index) => index !== drawn));
  assert.notDeepEqual(engine.render(1), full);
  engine.setVisible(info.layers.map((layer) => layer.visible));
  assert.deepEqual(engine.render(1), full);
  // A hidden group hides everything in it.
  const group = info.layers.findIndex((layer) => layer.type === "group");
  const visible = all.map((_, index) => index !== group);
  for (const [index, layer] of info.layers.entries()) if (layer.parent === group) assert.equal(isShown(info.layers, visible, index), false);
});

test("damaged and wrong files give readable errors", () => {
  assert.throws(() => engine.open(new TextEncoder().encode("x".repeat(200))), /isn’t an Aseprite file/);
  const cut = data("layers_and_tags.aseprite").subarray(0, 300);
  assert.throws(() => engine.open(cut), /cut short|couldn’t be read|damaged/);
});

test("play order follows the tag's direction", () => {
  assert.deepEqual(tagOrder({ from: 2, to: 5, direction: "forward" }), [2, 3, 4, 5]);
  assert.deepEqual(tagOrder({ from: 2, to: 5, direction: "reverse" }), [5, 4, 3, 2]);
  assert.deepEqual(tagOrder({ from: 2, to: 5, direction: "pingpong" }), [2, 3, 4, 5, 4, 3]);
  assert.deepEqual(tagOrder({ from: 7, to: 7, direction: "pingpong" }), [7]);
  const info = { frames: [100, 100, 100], tags: [{ name: "run", from: 0, to: 1, direction: "forward", repeat: 0 }, { name: "run", from: 2, to: 2, direction: "forward", repeat: 2 }], layers: [], slices: [], width: 1, height: 1, colorMode: "rgba" };
  assert.deepEqual(animations(info, "hero").map((a) => [a.name, a.loop]), [["run", true], ["run-2", false]]);
  assert.deepEqual(animations({ ...info, tags: [] }, "hero"), [{ name: "hero", order: [0, 1, 2], loop: true, repeat: 0 }]);
  assert.equal(stem("Hero Walk (v2).aseprite"), "Hero_Walk_v2_");
});

/** Four 8 × 8 frames: a dot moving right, then a copy of frame 0. */
function dots() {
  return [1, 3, 5, 1].map((x) => { const f = new Uint8Array(8 * 8 * 4); for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) f.set([200, 40, 40, 255], ((2 + dy) * 8 + x + dx) * 4); return f; });
}
const info4 = { frames: [100, 100, 200, 100], tags: [{ name: "move", from: 0, to: 2, direction: "pingpong", repeat: 0 }], layers: [{ name: "Layer", type: "normal", visible: true, parent: -1, blend: "normal", opacity: 255 }], slices: [{ name: "hit", keys: [{ frame: 0, x: 1, y: 2, w: 3, h: 4, center: null, pivot: [2, 3] }] }], width: 8, height: 8, colorMode: "rgba" };

test("sheets trim, merge duplicates, keep padding and never overlap", () => {
  const frames = dots();
  for (const layout of ["packed", "grid", "rows", "horizontal", "vertical"]) for (const trim of [true, false]) for (const merge of [true, false]) {
    const plan = planSheet(frames, 8, 8, info4, { ...SHEET_DEFAULTS, layout, trim, merge, padding: 2 });
    const owners = plan.frames.filter((f) => f.duplicateOf === null);
    // Trimmed, every frame is the same 2 × 2 dot, so merging keeps one; untrimmed, only frame 3 repeats frame 0.
    assert.equal(owners.length, merge ? (trim ? 1 : 3) : 4, `${layout} ${trim} ${merge}`);
    if (merge) assert.equal(plan.frames[3].duplicateOf, 0);
    for (const [i, a] of owners.entries()) {
      assert.ok(a.frame.x >= 2 && a.frame.y >= 2 && a.frame.x + a.frame.w <= plan.width - 2 && a.frame.y + a.frame.h <= plan.height - 2, `${layout}: inside the padded sheet`);
      for (const b of owners.slice(i + 1)) assert.ok(a.frame.x + a.frame.w + 2 <= b.frame.x || b.frame.x + b.frame.w + 2 <= a.frame.x || a.frame.y + a.frame.h + 2 <= b.frame.y || b.frame.y + b.frame.h + 2 <= a.frame.y, `${layout}: frames ${a.frame.x},${a.frame.y} and ${b.frame.x},${b.frame.y} overlap`);
    }
    if (trim) assert.deepEqual(plan.frames[0].source, { x: 1, y: 2, w: 2, h: 2 });
  }
  const horizontal = planSheet(frames, 8, 8, info4, { ...SHEET_DEFAULTS, layout: "horizontal", trim: false, merge: false, padding: 0 });
  assert.deepEqual([horizontal.width, horizontal.height], [32, 8]);
  const rows = planSheet(frames, 8, 8, info4, { ...SHEET_DEFAULTS, layout: "rows", trim: false, merge: false, padding: 0 });
  assert.deepEqual([rows.width, rows.height], [24, 16], "tagged frames in one row, the rest in another");
});

test("the drawn sheet holds each frame where the plan says, at any scale", () => {
  const frames = dots();
  for (const scale of [1, 3]) {
    const plan = planSheet(frames, 8, 8, info4, { ...SHEET_DEFAULTS, scale });
    const sheet = drawSheet(frames, 8, plan, scale);
    plan.frames.forEach((entry, index) => {
      const big = scaleImage(frames[index], 8, 8, scale);
      for (let y = 0; y < entry.frame.h; y++) for (let x = 0; x < entry.frame.w; x++) {
        const a = ((entry.frame.y + y) * plan.width + entry.frame.x + x) * 4, b = ((entry.source.y + y) * 8 * scale + entry.source.x + x) * 4;
        assert.deepEqual([...sheet.subarray(a, a + 4)], [...big.subarray(b, b + 4)], `frame ${index} at ${x},${y}, scale ${scale}`);
      }
    });
  }
  assert.deepEqual(alphaBounds(new Uint8Array(16), 2, 2), null);
});

test("Aseprite JSON: frames, sizes, tags, slices, in hash and array form", () => {
  const frames = dots();
  const plan = planSheet(frames, 8, 8, info4, { ...SHEET_DEFAULTS, scale: 2 });
  const hash = JSON.parse(asepriteJson("hero", "hero.png", plan, info4, [true], "hash", 2));
  assert.deepEqual(Object.keys(hash.frames), ["hero 0.aseprite", "hero 1.aseprite", "hero 2.aseprite", "hero 3.aseprite"]);
  const first = hash.frames["hero 0.aseprite"];
  assert.deepEqual([first.trimmed, first.sourceSize, first.spriteSourceSize, first.duration], [true, { w: 16, h: 16 }, { x: 2, y: 4, w: 4, h: 4 }, 100]);
  assert.deepEqual(hash.frames["hero 3.aseprite"].frame, first.frame, "a merged duplicate points at the same spot");
  assert.deepEqual(hash.meta.frameTags, [{ name: "move", from: 0, to: 2, direction: "pingpong" }]);
  assert.deepEqual(hash.meta.size, { w: plan.width, h: plan.height });
  assert.deepEqual(hash.meta.slices[0].keys[0], { frame: 0, bounds: { x: 2, y: 4, w: 6, h: 8 }, pivot: { x: 4, y: 6 } });
  assert.equal(hash.meta.image, "hero.png");
  assert.deepEqual(hash.animations, { move: ["hero 0.aseprite", "hero 1.aseprite", "hero 2.aseprite", "hero 1.aseprite"] }, "PixiJS animations in play order");
  const array = JSON.parse(asepriteJson("hero", "hero.png", plan, info4, [true], "array", 2));
  assert.equal(array.frames.length, 4);
  assert.equal(array.frames[2].filename, "hero 2.aseprite");
  assert.equal(array.frames[2].duration, 200);
});

test("Godot SpriteFrames: an animation per tag, durations as multiples, margins for trimmed frames", () => {
  const frames = dots();
  const plan = planSheet(frames, 8, 8, info4, SHEET_DEFAULTS);
  const tres = godotSpriteFrames("hero.png", plan, info4, "hero");
  assert.match(tres, /^\[gd_resource type="SpriteFrames" load_steps=\d+ format=3\]/);
  assert.match(tres, /\[ext_resource type="Texture2D" path="res:\/\/hero\.png" id="1_sheet"\]/);
  assert.match(tres, /"name": &"move",\n"speed": 10\.0/);
  // Ping-pong 0 1 2 1: four frames, the third twice as long.
  const move = tres.slice(tres.indexOf('"frames": ['), tres.indexOf('"loop"'));
  assert.equal((move.match(/"duration"/g) ?? []).length, 4);
  assert.deepEqual([...move.matchAll(/"duration": ([\d.]+)/g)].map((m) => Number(m[1])), [1, 1, 2, 1]);
  assert.match(tres, /margin = Rect2\(1, 2, 6, 6\)/);
  // Frames 0 and 3 are identical, so they share one AtlasTexture.
  assert.equal((tres.match(/\[sub_resource type="AtlasTexture"/g) ?? []).length, 3);
  assert.match(tres, /"loop": true/);
});
