import { test } from "node:test";
import assert from "node:assert/strict";
import gifenc from "gifenc";
import { decompressFrames, parseGIF } from "gifuct-js";
import { atlasJson, contentBounds, everyNth, gifCompositor, godotSpriteFrames, keptDurations, safeName, sheetLayout, unionBounds } from "../frames.ts";
import { detectBackground, findSprites, foregroundMask, guessGrid, readingOrder, uniformPlacement } from "../detect.ts";

const RED = [255, 0, 0, 255], BLUE = [0, 0, 255, 255], CLEAR = [0, 0, 0, 0];
const at = (pixels, width, x, y) => Array.from(pixels.slice((y * width + x) * 4, (y * width + x) * 4 + 4));
/** A patch of one color, with optional transparent pixels. */
const patch = (width, height, color, holes = []) => { const data = new Uint8ClampedArray(width * height * 4); for (let i = 0; i < width * height; i++) data.set(holes.includes(i) ? CLEAR : color, i * 4); return data; };

test("GIF frames build up, with each disposal method", () => {
  const compose = gifCompositor(4, 4);
  // Frame 1 paints a red 2 × 2 square at (1, 1) and asks to restore what was beneath it afterwards.
  let pixels = compose.draw({ left: 1, top: 1, width: 2, height: 2, disposal: 3, patch: patch(2, 2, RED) });
  assert.deepEqual(at(pixels, 4, 1, 1), RED);
  // Frame 2 paints blue at (0, 0); the red is restored away first (to transparent) and blue is kept for the next frame.
  pixels = compose.draw({ left: 0, top: 0, width: 1, height: 1, disposal: 1, patch: patch(1, 1, BLUE) });
  assert.deepEqual(at(pixels, 4, 1, 1), CLEAR, "disposal 3 restored the previous pixels");
  assert.deepEqual(at(pixels, 4, 0, 0), BLUE);
  // Frame 3 paints a red patch over the whole screen whose first pixel is transparent: blue shows through, and it clears afterwards.
  pixels = compose.draw({ left: 0, top: 0, width: 4, height: 4, disposal: 2, patch: patch(4, 4, RED, [0]) });
  assert.deepEqual(at(pixels, 4, 0, 0), BLUE, "transparent patch pixels leave what is beneath");
  assert.deepEqual(at(pixels, 4, 3, 3), RED);
  pixels = compose.draw({ left: 3, top: 3, width: 1, height: 1, disposal: 1, patch: patch(1, 1, BLUE) });
  assert.deepEqual(at(pixels, 4, 0, 0), CLEAR, "disposal 2 cleared the frame to transparent");
  assert.deepEqual(at(pixels, 4, 3, 3), BLUE);
});

test("a background color fills cleared areas when asked for", () => {
  const compose = gifCompositor(2, 1, [10, 20, 30, 255]);
  assert.deepEqual(at(compose.pixels, 2, 1, 0), [10, 20, 30, 255]);
  compose.draw({ left: 0, top: 0, width: 2, height: 1, disposal: 2, patch: patch(2, 1, RED) });
  const pixels = compose.draw({ left: 0, top: 0, width: 1, height: 1, disposal: 1, patch: patch(1, 1, BLUE) });
  assert.deepEqual(at(pixels, 2, 1, 0), [10, 20, 30, 255]);
});

test("a real GIF decodes and composes frame by frame", () => {
  const { GIFEncoder } = gifenc;
  const encoder = GIFEncoder(), palette = [[0, 0, 0], [255, 0, 0], [0, 0, 255]];
  for (let f = 0; f < 3; f++) {
    const index = new Uint8Array(8 * 8);
    index[f * 9] = 1 + (f % 2); // a dot moving along the diagonal
    encoder.writeFrame(index, 8, 8, { palette, transparent: true, transparentIndex: 0, delay: 50 * (f + 1), dispose: 2 });
  }
  encoder.finish();
  const bytes = encoder.bytes(), gif = parseGIF(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  const frames = decompressFrames(gif, true);
  assert.equal(frames.length, 3);
  assert.deepEqual(frames.map((frame) => frame.delay), [50, 100, 150]);
  const compose = gifCompositor(8, 8);
  const last = frames.map((frame) => Array.from(compose.draw({ left: frame.dims.left, top: frame.dims.top, width: frame.dims.width, height: frame.dims.height, disposal: frame.disposalType, patch: frame.patch }))).at(-1);
  assert.deepEqual(at(last, 8, 2, 2), RED);
  assert.deepEqual(at(last, 8, 1, 1), CLEAR, "the previous dot was cleared");
  assert.deepEqual(contentBounds(last, 8, 8), { x: 2, y: 2, w: 1, h: 1 });
});

test("bounds of content, and of several frames together", () => {
  const pixels = new Uint8ClampedArray(5 * 4 * 4);
  pixels.set(RED, (1 * 5 + 2) * 4); pixels.set(RED, (3 * 5 + 4) * 4);
  assert.deepEqual(contentBounds(pixels, 5, 4), { x: 2, y: 1, w: 3, h: 3 });
  assert.equal(contentBounds(new Uint8ClampedArray(16), 2, 2), null);
  assert.deepEqual(unionBounds([{ x: 2, y: 2, w: 2, h: 2 }, null, { x: 0, y: 3, w: 1, h: 4 }]), { x: 0, y: 2, w: 4, h: 5 });
});

test("kept frames hold until the next kept one, so the length stays", () => {
  const durations = [100, 100, 50, 50, 200, 100];
  assert.deepEqual(keptDurations(durations, [0, 1, 2, 3, 4, 5]), durations);
  assert.deepEqual(keptDurations(durations, [0, 2, 4]), [200, 100, 300], "every 2nd: the last one also covers the frame after it");
  assert.deepEqual(keptDurations(durations, [4, 0]), [300, 300], "unsorted input is sorted; one gap counts as a regular step");
  assert.deepEqual(keptDurations(durations, [0, 1, 4]), [100, 200, 200], "irregular picks: the last holds its own time");
  assert.equal(keptDurations(durations, [0, 2, 4]).reduce((a, b) => a + b), 600);
  assert.deepEqual(everyNth(10, 3), [0, 3, 6, 9]);
  assert.deepEqual(everyNth(10, 2, 3, 7), [3, 5, 7]);
});

test("sheets are laid out close to square, or with the columns asked for", () => {
  const square = sheetLayout(8, { w: 32, h: 32 }, 0, 1);
  assert.deepEqual([square.columns, square.rows, square.width, square.height], [3, 3, 102, 102]);
  assert.deepEqual(square.cells[4], { x: 35, y: 35, w: 32, h: 32 });
  const strip = sheetLayout(8, { w: 32, h: 32 }, 8, 0);
  assert.deepEqual([strip.columns, strip.rows, strip.width, strip.height], [8, 1, 256, 32]);
  const wide = sheetLayout(6, { w: 64, h: 16 }, 0, 0);
  assert.ok(wide.columns < wide.rows, "wide frames stack in fewer columns");
});

test("the atlas JSON reads as TexturePacker frames with Aseprite timing", () => {
  const frames = [{ name: "run_0001", rect: { x: 0, y: 0, w: 16, h: 16 }, duration: 100 }, { name: "run_0002", rect: { x: 16, y: 0, w: 16, h: 16 }, duration: 150 }];
  const json = JSON.parse(atlasJson(frames, "run.png", { w: 32, h: 16 }, "run", true));
  assert.equal(json.frames.length, 2);
  assert.deepEqual(json.frames[1].frame, { x: 16, y: 0, w: 16, h: 16 });
  assert.equal(json.frames[1].duration, 150);
  assert.deepEqual(json.meta.frameTags, [{ name: "run", from: 0, to: 1, direction: "forward" }]);
  assert.deepEqual(json.animations.run, ["run_0001", "run_0002"]);
  assert.equal(json.meta.image, "run.png");
});

test("Godot SpriteFrames time frames by speed and multipliers", () => {
  const frames = [{ name: "a", rect: { x: 0, y: 0, w: 8, h: 8 }, duration: 80 }, { name: "b", rect: { x: 8, y: 0, w: 8, h: 8 }, duration: 200 }];
  const tres = godotSpriteFrames(frames, "ball sheet.png", "ball", true);
  assert.match(tres, /^\[gd_resource type="SpriteFrames" load_steps=4 format=3\]/);
  assert.match(tres, /\[ext_resource type="Texture2D" path="ball sheet.png" id="1_sheet"\]/);
  assert.match(tres, /region = Rect2\(8, 0, 8, 8\)/);
  assert.match(tres, /"duration": 1,\n"texture": SubResource\("AtlasTexture_1"\)/);
  assert.match(tres, /"duration": 2\.5,\n"texture": SubResource\("AtlasTexture_2"\)/);
  assert.match(tres, /"loop": true,\n"name": &"ball",\n"speed": 12\.5/);
  assert.equal(safeName("My Hero (walk).gif"), "My_Hero_walk");
});

/** An image with filled rectangles, transparent or on a background color. */
function sheet(width, height, rects, background = CLEAR) {
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) pixels.set(background, i * 4);
  for (const [x0, y0, w, h, color = RED] of rects) for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) pixels.set(color, (y * width + x) * 4);
  return pixels;
}

test("backgrounds are told apart: transparent, or a solid color from the corners", () => {
  assert.deepEqual(detectBackground(sheet(10, 10, [[2, 2, 3, 3]]), 10, 10), { kind: "transparent" });
  const magenta = sheet(10, 10, [[2, 2, 3, 3], [0, 0, 1, 1, BLUE]], [255, 0, 255, 255]);
  assert.deepEqual(detectBackground(magenta, 10, 10), { kind: "color", color: [255, 0, 255] }, "three corners outvote one");
  const mask = foregroundMask(magenta, 10, 10, { kind: "color", color: [255, 0, 255] });
  assert.equal(mask.reduce((a, b) => a + b), 9 + 1);
});

test("sprites are found, nearby parts joined, specks dropped, in reading order", () => {
  // Row one: a body with a sword 1 px away, and a small sprite. Row two: a wide sprite. Plus a 1-pixel speck.
  const rects = [[2, 2, 6, 10], [9, 2, 1, 8], [20, 4, 4, 4], [3, 20, 25, 6], [40, 40, 1, 1]];
  const pixels = sheet(48, 48, rects), mask = foregroundMask(pixels, 48, 48, { kind: "transparent" });
  const joined = findSprites(mask, 48, 48, { gap: 1, minPixels: 4 });
  assert.deepEqual(joined, [{ x: 2, y: 2, w: 8, h: 10 }, { x: 20, y: 4, w: 4, h: 4 }, { x: 3, y: 20, w: 25, h: 6 }]);
  const apart = findSprites(mask, 48, 48, { gap: 0, minPixels: 1 });
  assert.equal(apart.length, 5, "with no gap allowed, the sword and the speck are sprites of their own");
});

test("reading order groups sprites into rows even when their tops differ", () => {
  const order = readingOrder([{ x: 50, y: 4, w: 10, h: 20 }, { x: 0, y: 40, w: 10, h: 10 }, { x: 10, y: 0, w: 10, h: 30 }, { x: 30, y: 8, w: 10, h: 10 }]);
  assert.deepEqual(order.map((box) => box.x), [10, 30, 50, 0]);
});

test("grids are guessed from empty lines, or from square frames in a strip", () => {
  // 4 × 2 cells of 32 px, sprites centered with empty borders.
  const rects = [];
  for (let i = 0; i < 7; i++) rects.push([(i % 4) * 32 + 8, Math.floor(i / 4) * 32 + 6, 16, 20]);
  const grid = sheet(128, 64, rects);
  assert.deepEqual(guessGrid(foregroundMask(grid, 128, 64, { kind: "transparent" }), 128, 64), { columns: 4, rows: 2 });
  // A strip of 6 square frames that fill their cells edge to edge.
  const strip = sheet(96, 16, [[0, 0, 96, 16]]);
  assert.deepEqual(guessGrid(foregroundMask(strip, 96, 16, { kind: "transparent" }), 96, 16), { columns: 6, rows: 1 });
  const blob = sheet(50, 30, [[0, 0, 50, 30]]);
  assert.equal(guessGrid(foregroundMask(blob, 50, 30, { kind: "transparent" }), 50, 30), null);
});

test("sprites can share one size, centered or standing on the bottom", () => {
  const boxes = [{ x: 0, y: 0, w: 10, h: 20 }, { x: 20, y: 0, w: 16, h: 12 }];
  assert.deepEqual(uniformPlacement(boxes, "bottom"), { size: { w: 16, h: 20 }, offsets: [{ x: 3, y: 0 }, { x: 0, y: 8 }] });
  assert.deepEqual(uniformPlacement(boxes, "center").offsets[1], { x: 0, y: 4 });
});
