import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { MsdfEngine, MsdfError, MSDF_DEFAULTS, buildMsdfAtlas, msdfFontInfo, atlasGenJson } from "../msdf.ts";
import { charset, fntJson, fntText, fntXml } from "../font.ts";

const root = new URL("../../../../", import.meta.url);
const engine = await MsdfEngine.fromBytes(readFileSync(new URL("public/tools/bitmap-font/msdf-engine.wasm", root)));
const fixture = (name) => new Uint8Array(readFileSync(new URL(`src/tools/bitmap-font/tests/data/${name}`, root)));
const median = (rgba, i) => [rgba[i], rgba[i + 1], rgba[i + 2]].sort((a, b) => a - b)[1];

test("fonts open with their names and metrics; other files are refused", () => {
  const carlito = engine.open(fixture("FixtureSansTT.ttf"));
  assert.equal(carlito.name(), "Fixture Sans TT");
  const m = carlito.metrics();
  assert.equal(m.unitsPerEm, 2048);
  assert.ok(m.ascender > 1500 && m.descender < -400);
  carlito.close();
  const source = engine.open(fixture("FixtureSansCFF.otf"));
  assert.equal(source.name(), "Fixture Sans CFF");
  assert.equal(source.metrics().unitsPerEm, 1000);
  source.close();
  assert.throws(() => engine.open(new TextEncoder().encode("not a font at all")), MsdfError);
});

test("glyphs: a distance field with the outline at 0.5, spaces with no bitmap, missing characters reported", () => {
  const font = engine.open(fixture("FixtureSansTT.ttf"));
  const scale = 64 / 2048;
  const o = font.glyph("O".codePointAt(0), scale, 4, "msdf");
  assert.equal(o.status, "ok");
  assert.equal(o.pixels.length, o.width * o.height * 4);
  const row = Math.floor(o.height / 2) * o.width * 4;
  // Across the middle of an O: outside, inside the ring, the counter (outside), the ring again, outside.
  const across = Array.from({ length: o.width }, (_, x) => median(o.pixels, row + x * 4) > 127);
  const runs = across.reduce((list, inside, x) => (x && inside === across[x - 1] ? list : [...list, inside]), []);
  assert.deepEqual(runs, [false, true, false, true, false]);
  assert.ok(o.left <= 0 && o.top > 30 && o.advance > 30, JSON.stringify({ left: o.left, top: o.top, advance: o.advance }));
  const space = font.glyph(32, scale, 4, "msdf");
  assert.equal(space.status, "empty");
  assert.ok(space.advance > 10);
  assert.equal(font.glyph(0x4e2d, scale, 4, "msdf").status, "missing");
  // SDF keeps one value in red, green and blue, with opaque alpha.
  const sdf = font.glyph("I".codePointAt(0), scale, 4, "sdf");
  for (let i = 0; i < sdf.pixels.length; i += 4) { assert.equal(sdf.pixels[i], sdf.pixels[i + 1]); assert.equal(sdf.pixels[i + 3], 255); }
  font.close();
});

test("kerning comes from GPOS for TrueType and CFF fonts", () => {
  for (const name of ["FixtureSansTT.ttf", "FixtureSansCFF.otf"]) {
    const font = engine.open(fixture(name));
    const pairs = font.kerning(["A", "V", "T", "o", "H"].map((c) => c.codePointAt(0)));
    const av = pairs.find((p) => p.first === 65 && p.second === 86);
    const to = pairs.find((p) => p.first === 84 && p.second === 111);
    assert.ok(av && av.amount < 0, `${name}: AV kerns tighter`);
    assert.ok(to && to.amount < 0, `${name}: To kerns tighter`);
    assert.ok(!pairs.some((p) => p.first === 72 && p.second === 72), `${name}: HH doesn't kern`);
    font.close();
  }
});

test("an atlas holds every glyph without overlaps, with BMFont metrics that match the glyph boxes", () => {
  const font = engine.open(fixture("FixtureSansCFF.otf"));
  const atlas = buildMsdfAtlas(font, charset("ascii", ""), MSDF_DEFAULTS);
  font.close();
  assert.equal(atlas.glyphs.length, 95);
  assert.equal(atlas.missing.length, 0);
  assert.equal(atlas.rgba.length, atlas.width * atlas.height * 4);
  const boxes = atlas.glyphs.filter((g) => g.width && g.height);
  for (const a of boxes) {
    assert.ok(a.x >= 0 && a.y >= 0 && a.x + a.width <= atlas.width && a.y + a.height <= atlas.height);
    for (const b of boxes) if (a !== b) assert.ok(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y, `${a.id} and ${b.id} overlap`);
  }
  const H = atlas.glyphs.find((g) => g.id === 72), g = atlas.glyphs.find((glyph) => glyph.id === 103);
  assert.ok(H.yoffset + H.height <= atlas.base + 3, "H sits on the baseline");
  assert.ok(g.yoffset + g.height > atlas.base + 5, "g reaches below it");
  assert.equal(atlas.lineHeight, Math.round((atlas.metrics.ascender - atlas.metrics.descender + atlas.metrics.lineGap) * 42 / 1000));
  // The glyph's pixels sit where its metrics say: the H's stems are inside at mid height.
  const midRow = H.y + Math.floor(H.height / 2);
  const inside = Array.from({ length: H.width }, (_, x) => median(atlas.rgba, (midRow * atlas.width + H.x + x) * 4) > 127);
  assert.ok(inside.some(Boolean) && !inside[0] && !inside[H.width - 1]);
});

test("BMFont files carry the distance field; msdf-atlas-gen JSON is consistent", () => {
  const font = engine.open(fixture("FixtureSansTT.ttf"));
  const atlas = buildMsdfAtlas(font, charset("digits", ""), { ...MSDF_DEFAULTS, range: 6, type: "msdf" });
  font.close();
  const info = msdfFontInfo(atlas, "carlito.png");
  const text = fntText(info, atlas.glyphs, atlas.kernings);
  assert.match(text, /^info face="Fixture Sans TT" size=42 /);
  assert.match(text, /\ncommon lineHeight=\d+ base=\d+ scaleW=\d+ scaleH=\d+ .*\ndistanceField fieldType=msdf distanceRange=6\npage id=0 file="carlito\.png"/);
  assert.match(fntXml(info, atlas.glyphs, atlas.kernings), /<common [^>]*\/>\n {2}<distanceField fieldType="msdf" distanceRange="6"\/>/);
  assert.deepEqual(JSON.parse(fntJson(info, atlas.glyphs, atlas.kernings)).distanceField, { fieldType: "msdf", distanceRange: 6 });
  const gen = JSON.parse(atlasGenJson(atlas));
  assert.deepEqual(gen.atlas, { type: "msdf", distanceRange: 6, distanceRangeMiddle: 0, size: 42, width: atlas.width, height: atlas.height, yOrigin: "top" });
  const zero = gen.glyphs.find((glyph) => glyph.unicode === 48), box = atlas.glyphs.find((glyph) => glyph.id === 48);
  assert.equal(zero.atlasBounds.right - zero.atlasBounds.left, box.width);
  assert.ok(Math.abs((zero.planeBounds.right - zero.planeBounds.left) * 42 - box.width) < 1e-4, "plane bounds in ems match the bitmap");
  assert.ok(zero.planeBounds.bottom < 0.05 && zero.planeBounds.top > 0.6);
  assert.ok(Math.abs(gen.metrics.ascender - atlas.metrics.ascender / 2048) < 1e-6);
});
