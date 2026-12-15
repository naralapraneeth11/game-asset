import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { FLAG_BEST_OFFSET, FLAG_RESTORE, FLAG_ROTSPRITE, RotSpriteEngine, angleLabel, composeSheet, countColors, noNewColors, normalizeAngle, planSheet, sheetJson } from "../rotsprite.ts";

const root = new URL("../../../../", import.meta.url);
const engine = await RotSpriteEngine.fromBytes(readFileSync(new URL("public/tools/pixel-rotator/rotsprite-engine.wasm", root)));
const ALL = FLAG_ROTSPRITE | FLAG_BEST_OFFSET | FLAG_RESTORE;

/** A 12 × 8 arrow: outline, fill and a one-pixel highlight, on transparency. */
function arrow() {
  const width = 12, height = 8, data = new Uint8Array(width * height * 4);
  const put = (x, y, rgba) => data.set(rgba, (y * width + x) * 4);
  for (let y = 1; y < 7; y++) for (let x = 1; x < 9; x++) put(x, y, (y === 1 || y === 6 || x === 1) ? [20, 20, 30, 255] : [60, 160, 90, 255]);
  for (let y = 2; y < 6; y++) put(9, y, [20, 20, 30, 255]);
  put(10, 3, [20, 20, 30, 255]); put(10, 4, [20, 20, 30, 255]);
  put(5, 3, [250, 250, 200, 255]);
  // Transparent pixels with junk color must still count as one transparent color.
  put(0, 0, [255, 0, 0, 0]);
  return { width, height, data };
}

test("0° gives the sprite back and quarter turns are exact", () => {
  const sprite = arrow();
  engine.prepare(sprite, 0);
  const same = engine.rotate(0, 1, ALL);
  assert.deepEqual([same.width, same.height], [12, 8]);
  for (let i = 0; i < sprite.data.length; i += 4) {
    if (sprite.data[i + 3] === 0) assert.equal(same.data[i + 3], 0);
    else assert.deepEqual([...same.data.subarray(i, i + 4)], [...sprite.data.subarray(i, i + 4)]);
  }
  const quarter = engine.rotate(90, 2, ALL);
  assert.deepEqual([quarter.width, quarter.height], [16, 24]);
  // Clockwise: the arrow's tip at (10, 3) ends up at (8 − 1 − 3, 10) = (4, 10), each pixel 2 × 2.
  const at = (x, y) => [...quarter.data.subarray((y * 16 + x) * 4, (y * 16 + x) * 4 + 4)];
  assert.deepEqual(at(8, 20), [20, 20, 30, 255]);
  assert.deepEqual(at(9, 21), [20, 20, 30, 255]);
  engine.reset();
});

test("RotSprite never makes new colors and keeps the highlight", () => {
  const sprite = arrow();
  engine.prepare(sprite, 0);
  for (const angle of [10, 22.5, 33, 45, 72, 135, -60]) {
    for (const scale of [1, 3]) {
      const out = engine.rotate(angle, scale, ALL);
      assert.ok(noNewColors(sprite, out), `${angle}° at ${scale}×`);
      const highlight = [...Array(out.width * out.height).keys()].some((i) => out.data[i * 4] === 250 && out.data[i * 4 + 2] === 200);
      assert.ok(highlight, `the one-pixel highlight survives ${angle}° at ${scale}×`);
    }
  }
  engine.reset();
});

test("limits come back as readable errors", () => {
  assert.throws(() => engine.prepare({ width: 600, height: 600, data: new Uint8Array(600 * 600 * 4) }, 0), /up to 512 × 512/);
  engine.prepare(arrow(), 0);
  assert.throws(() => engine.rotate(10, 8, ALL, { width: 600, height: 600 }), /larger than 4096 × 4096/);
  engine.reset();
  assert.throws(() => engine.rotate(10, 1, ALL), /couldn’t be rotated/);
});

test("sheets: cells fit every angle, frames turn the chosen way", () => {
  const plan = planSheet(12, 8, 8, 0, false);
  // Diagonal of 12 × 8 is 14.4: 15 wide would break the width's parity, so 16; 15 → 16 for the height too.
  assert.deepEqual(plan.cell, { width: 16, height: 16 });
  assert.deepEqual(plan.angles, [0, -45, -90, -135, 180, 135, 90, 45]);
  assert.deepEqual([plan.columns, plan.rows], [8, 1]);
  assert.deepEqual(planSheet(13, 8, 4, 90, true).angles, [90, 180, -90, 0]);
  assert.equal(planSheet(13, 8, 4, 0, true).cell.width % 2, 1);
  const big = planSheet(16, 16, 32, 0, true);
  assert.deepEqual([big.columns, big.rows], [8, 4]);

  engine.prepare(arrow(), 0);
  const frames = plan.angles.map((angle) => engine.rotate(angle, 1, ALL, plan.cell));
  engine.reset();
  assert.ok(frames.every((frame) => frame.width === 16 && frame.height === 16));
  const sheet = composeSheet(frames, plan.columns);
  assert.deepEqual([sheet.width, sheet.height], [128, 16]);
  // Frame 2 sits at x = 32: its pixels are copied unchanged.
  assert.deepEqual([...sheet.data.subarray((5 * 128 + 32 + 7) * 4, (5 * 128 + 32 + 7) * 4 + 4)], [...frames[2].data.subarray((5 * 16 + 7) * 4, (5 * 16 + 7) * 4 + 4)]);

  const json = sheetJson(plan, 2, "arrow_8dir@2x.png", false);
  assert.equal(json.frameWidth, 32);
  assert.deepEqual(json.frames.map((f) => f.angle), [0, 45, 90, 135, 180, -135, -90, -45]);
  assert.deepEqual(json.frames[3], { index: 3, angle: 135, x: 96, y: 0, w: 32, h: 32 });
});

test("angles and colors", () => {
  assert.equal(normalizeAngle(450), 90);
  assert.equal(normalizeAngle(-180), 180);
  assert.equal(normalizeAngle(-190.25), 169.75);
  assert.equal(angleLabel(22.5), "22.5");
  const sprite = arrow();
  assert.equal(countColors(sprite), 4);
  const tinted = { ...sprite, data: sprite.data.slice() };
  tinted.data[(3 * 12 + 5) * 4] = 249;
  assert.ok(!noNewColors(sprite, tinted));
});
