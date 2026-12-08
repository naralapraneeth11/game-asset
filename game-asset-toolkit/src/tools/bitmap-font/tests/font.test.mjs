import { test } from "node:test";
import assert from "node:assert/strict";
import { charset, fntJson, fntText, fntXml, packGlyphs } from "../font.ts";

const glyph = (id, width, height) => ({ id, width, height, xoffset: 0, yoffset: 2, xadvance: width + 1, x: 0, y: 0 });

test("charset presets and custom text", () => {
  assert.equal(charset("ascii", "").length, 95);
  assert.equal(charset("latin1", "").length, 95 + 96);
  assert.deepEqual(charset("custom", "ABBA ✓😀"), [32, 65, 66, 0x2713, 0x1f600]);
  assert.ok(charset("digits", "").includes("%".codePointAt(0)));
  assert.equal(charset("custom", "")[0], 32, "the space is always included");
});

test("packGlyphs places every glyph inside the atlas without overlaps", () => {
  const glyphs = Array.from({ length: 95 }, (_, index) => glyph(32 + index, 8 + (index % 7) * 3, 12 + (index % 5) * 4));
  glyphs[0] = glyph(32, 0, 0); // the space has no pixels
  const { width, height, glyphs: placed } = packGlyphs(glyphs, 1, true, 2048);
  assert.ok([width, height].every((side) => (side & (side - 1)) === 0), `power of two: ${width}×${height}`);
  const boxes = placed.filter((item) => item.width && item.height);
  for (const box of boxes) assert.ok(box.x >= 1 && box.y >= 1 && box.x + box.width <= width && box.y + box.height <= height, `inside: ${box.id}`);
  for (let a = 0; a < boxes.length; a++) for (let b = a + 1; b < boxes.length; b++) {
    const p = boxes[a], q = boxes[b];
    assert.ok(p.x + p.width <= q.x || q.x + q.width <= p.x || p.y + p.height <= q.y || q.y + q.height <= p.y, `overlap ${p.id}/${q.id}`);
  }
  assert.throws(() => packGlyphs([glyph(65, 300, 300), glyph(66, 300, 300)], 1, true, 256), /do not fit/);
});

const info = { face: 'My "Font"', size: 16, lineHeight: 20, base: 15, padding: 1, spacing: 1, smooth: true, outline: 0, pageFile: "my-font.png", width: 64, height: 64 };
const glyphs = [glyph(32, 0, 0), { ...glyph(65, 9, 11), x: 1, y: 1 }];
const kernings = [{ first: 65, second: 86, amount: -2 }];

test("fntText writes the AngelCode text format", () => {
  const text = fntText(info, glyphs, kernings);
  assert.match(text, /^info face="My Font" size=16 /);
  assert.match(text, /common lineHeight=20 base=15 scaleW=64 scaleH=64 pages=1/);
  assert.match(text, /page id=0 file="my-font.png"/);
  assert.match(text, /chars count=2/);
  assert.match(text, /char id=65 x=1 y=1 width=9 height=11 xoffset=0 yoffset=2 xadvance=10 page=0 chnl=15/);
  assert.match(text, /kernings count=1\nkerning first=65 second=86 amount=-2/);
});

test("fntXml escapes and fntJson parses", () => {
  const xml = fntXml({ ...info, face: "A&B" }, glyphs, kernings);
  assert.match(xml, /<info face="A&amp;B"/);
  assert.match(xml, /<char id="65" x="1" y="1" width="9"/);
  assert.match(xml, /<kernings count="1">/);
  const json = JSON.parse(fntJson(info, glyphs, []));
  assert.equal(json.common.lineHeight, 20);
  assert.equal(json.chars[1].id, 65);
  assert.deepEqual(json.pages, ["my-font.png"]);
});
