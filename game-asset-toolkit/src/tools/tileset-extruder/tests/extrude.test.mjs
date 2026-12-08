import { test } from "node:test";
import assert from "node:assert/strict";
import { extrudedLayout, extrudePixels, guessTiles, tiledTileset, tileLayout, EXTRUDER_DEFAULTS } from "../extrude.ts";

const settings = (patch) => ({ ...EXTRUDER_DEFAULTS, ...patch });

test("tileLayout counts tiles like Tiled, including 1 px gaps", () => {
  // Kenney-style: 16 px tiles with 1 px spacing, 4 × 3 tiles.
  const layout = tileLayout(4 * 16 + 3, 3 * 16 + 2, settings({ spacing: 1 }));
  assert.equal(layout.columns, 4);
  assert.equal(layout.rows, 3);
  assert.equal(layout.unusedRight, 0);
  // A margin only on the top and left still reads every tile.
  assert.equal(tileLayout(1 + 3 * 16, 1 + 2 * 16, settings({ margin: 1 })).columns, 3);
  assert.throws(() => tileLayout(8, 8, settings({ tileWidth: 16 })), /No whole tile/);
  assert.throws(() => tileLayout(64, 64, settings({ extrusion: 0 })), /Extrusion/);
});

test("extrudedLayout grows margin by e and spacing by 2e", () => {
  const layout = tileLayout(32, 16, settings({}));
  const out = extrudedLayout(layout, 2);
  assert.deepEqual(out, { margin: 2, spacing: 4, width: 2 * 2 + 2 * 16 + 4, height: 2 * 2 + 16 });
});

test("extrudePixels copies tiles exactly and repeats their edges", () => {
  // Two 2 × 2 tiles side by side with distinct pixels.
  const source = new Uint32Array([1, 2, 5, 6, 3, 4, 7, 8]);
  const layout = tileLayout(4, 2, settings({ tileWidth: 2, tileHeight: 2 }));
  const target = extrudedLayout(layout, 1);
  const out = new Uint32Array(target.width * target.height);
  extrudePixels(source, 4, layout, 1, out, target.width);
  const row = (y) => [...out.subarray(y * target.width, (y + 1) * target.width)];
  // Width: 1 + 2 + 2 + 2 + 1 = 8. Each tile becomes 4 × 4 with its edges repeated.
  assert.equal(target.width, 8);
  assert.deepEqual(row(0), [1, 1, 2, 2, 5, 5, 6, 6]);
  assert.deepEqual(row(1), [1, 1, 2, 2, 5, 5, 6, 6]);
  assert.deepEqual(row(2), [3, 3, 4, 4, 7, 7, 8, 8]);
  assert.deepEqual(row(3), [3, 3, 4, 4, 7, 7, 8, 8]);
});

test("guessTiles finds 16 px tiles with a 1 px gap", () => {
  const guess = guessTiles(10 * 17 - 1, 6 * 17 - 1);
  assert.equal(guess.settings.tileWidth, 16);
  assert.equal(guess.settings.spacing, 1);
  assert.equal(guess.settings.margin, 0);
  assert.equal(guessTiles(7, 5), null);
});

test("tiledTileset writes the new margin and spacing and escapes names", () => {
  const layout = tileLayout(64, 32, settings({}));
  const xml = tiledTileset('a&b "tiles"', "a-extruded.png", layout, extrudedLayout(layout, 1));
  assert.match(xml, /margin="1"/);
  assert.match(xml, /spacing="2"/);
  assert.match(xml, /tilecount="8" columns="4"/);
  assert.match(xml, /name="a&amp;b &quot;tiles&quot;"/);
});
