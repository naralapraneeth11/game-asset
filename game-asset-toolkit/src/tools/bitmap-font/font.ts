/**
 * Bitmap font data: character sets, shelf packing and the AngelCode BMFont
 * formats (text .fnt, XML and JSON) that Godot, Phaser, PixiJS and libGDX
 * read. Pure, so the tests run it in Node.
 */

export type CharsetPreset = "ascii" | "latin1" | "digits" | "custom";
export type FntFormat = "text" | "xml" | "json";

export const CHARSETS: readonly { value: CharsetPreset; label: string; hint: string }[] = [
  { value: "ascii", label: "ASCII", hint: "95 characters: A–Z, a–z, 0–9 and punctuation" },
  { value: "latin1", label: "Latin-1", hint: "ASCII plus accents such as é, ñ and ü" },
  { value: "digits", label: "Score digits", hint: "0–9 and + - . , : % / x for scores and timers" },
  { value: "custom", label: "Custom", hint: "Only the characters you type" },
];

export const FONT_LIMITS = { glyphs: 4096, size: 512, atlas: 4096, fontBytes: 20 * 1024 * 1024, kerningGlyphs: 256 } as const;

/** Unicode code points for a preset, sorted, always including the space. */
export function charset(preset: CharsetPreset, custom: string): number[] {
  const points = new Set<number>([32]);
  const range = (from: number, to: number) => { for (let point = from; point <= to; point++) points.add(point); };
  if (preset === "ascii" || preset === "latin1") range(32, 126);
  if (preset === "latin1") range(160, 255);
  if (preset === "digits") for (const char of "0123456789+-.,:%/x") points.add(char.codePointAt(0)!);
  if (preset === "custom") for (const char of custom) { const point = char.codePointAt(0)!; if (point >= 32 && !(point >= 127 && point < 160)) points.add(point); }
  if (points.size > FONT_LIMITS.glyphs) throw new Error(`Use up to ${FONT_LIMITS.glyphs} characters.`);
  return [...points].sort((a, b) => a - b);
}

export interface Glyph {
  id: number;
  width: number;
  height: number;
  /** From the pen position to the glyph's left edge. */
  xoffset: number;
  /** From the top of the line to the glyph's top edge. */
  yoffset: number;
  xadvance: number;
  x: number;
  y: number;
}

export interface PackResult { width: number; height: number; glyphs: Glyph[] }

const pow2 = (value: number) => 2 ** Math.ceil(Math.log2(Math.max(1, value)));

/**
 * Shelf packing: tallest glyphs first, left to right in rows. Tries widths
 * from 64 px up and keeps the first square-ish fit. Empty glyphs (the space)
 * take no room.
 */
export function packGlyphs(input: readonly Glyph[], spacing: number, powerOfTwo: boolean, maxSize: number): PackResult {
  const visible = input.filter((glyph) => glyph.width > 0 && glyph.height > 0);
  const widest = Math.max(1, ...visible.map((glyph) => glyph.width));
  const area = visible.reduce((sum, glyph) => sum + (glyph.width + spacing) * (glyph.height + spacing), 0);
  const order = [...visible].sort((a, b) => b.height - a.height || b.width - a.width || a.id - b.id);
  const place = (width: number) => {
    const spots = new Map<number, { x: number; y: number }>();
    let x = spacing, y = spacing, shelf = 0;
    for (const glyph of order) {
      if (x + glyph.width + spacing > width) { x = spacing; y += shelf + spacing; shelf = 0; }
      spots.set(glyph.id, { x, y });
      x += glyph.width + spacing;
      shelf = Math.max(shelf, glyph.height);
    }
    return { spots, height: y + shelf + spacing };
  };
  for (let width = Math.max(64, pow2(Math.sqrt(area))); width <= maxSize; width *= 2) {
    if (widest + spacing * 2 > width) continue;
    const { spots, height } = place(width);
    const finalHeight = powerOfTwo ? pow2(height) : height;
    if (finalHeight > maxSize || (height > width * 1.05 && width * 2 <= maxSize)) continue;
    const finalWidth = powerOfTwo ? width : Math.max(...visible.map((glyph) => spots.get(glyph.id)!.x + glyph.width), 1) + spacing;
    return {
      width: finalWidth,
      height: finalHeight,
      glyphs: input.map((glyph) => ({ ...glyph, ...(spots.get(glyph.id) ?? { x: 0, y: 0 }) })),
    };
  }
  throw new Error(`The glyphs do not fit in a ${maxSize} × ${maxSize} atlas. Use a smaller size, fewer characters or a larger maximum.`);
}

export interface FontInfo {
  face: string;
  size: number;
  lineHeight: number;
  base: number;
  padding: number;
  spacing: number;
  smooth: boolean;
  outline: number;
  pageFile: string;
  width: number;
  height: number;
  /** Set for distance-field atlases: what kind, and how many pixels the field spans. */
  distanceField?: { fieldType: "msdf" | "sdf" | "mtsdf"; distanceRange: number };
}

export interface Kerning { first: number; second: number; amount: number }

const clean = (text: string) => text.replace(/["\r\n]/g, "").slice(0, 100);
const xml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function blocks(info: FontInfo, glyphs: readonly Glyph[]) {
  const pad = info.padding;
  return {
    info: { face: clean(info.face), size: info.size, bold: 0, italic: 0, charset: "", unicode: 1, stretchH: 100, smooth: info.smooth ? 1 : 0, aa: info.smooth ? 1 : 0, padding: `${pad},${pad},${pad},${pad}`, spacing: `${info.spacing},${info.spacing}`, outline: info.outline },
    common: { lineHeight: info.lineHeight, base: info.base, scaleW: info.width, scaleH: info.height, pages: 1, packed: 0, alphaChnl: 0, redChnl: 0, greenChnl: 0, blueChnl: 0 },
    chars: glyphs.map((glyph) => ({ id: glyph.id, x: glyph.x, y: glyph.y, width: glyph.width, height: glyph.height, xoffset: glyph.xoffset, yoffset: glyph.yoffset, xadvance: glyph.xadvance, page: 0, chnl: 15 })),
  };
}

type Row = Record<string, string | number>;

/** AngelCode BMFont text format (.fnt): Godot, libGDX, PixiJS. */
export function fntText(info: FontInfo, glyphs: readonly Glyph[], kernings: readonly Kerning[]): string {
  const { info: head, common, chars } = blocks(info, glyphs);
  const line = (tag: string, row: Row, quoted: readonly string[] = []) => `${tag} ${Object.entries(row).map(([key, value]) => `${key}=${quoted.includes(key) ? `"${value}"` : value}`).join(" ")}`;
  return [
    line("info", head, ["face", "charset"]),
    line("common", common),
    ...(info.distanceField ? [line("distanceField", info.distanceField)] : []),
    `page id=0 file="${clean(info.pageFile)}"`,
    `chars count=${chars.length}`,
    ...chars.map((char) => line("char", char)),
    ...(kernings.length ? [`kernings count=${kernings.length}`, ...kernings.map((pair) => line("kerning", { first: pair.first, second: pair.second, amount: pair.amount }))] : []),
    "",
  ].join("\n");
}

/** BMFont XML: what Phaser's `load.bitmapFont` expects, also read by PixiJS. */
export function fntXml(info: FontInfo, glyphs: readonly Glyph[], kernings: readonly Kerning[]): string {
  const { info: head, common, chars } = blocks(info, glyphs);
  const tag = (name: string, row: Row) => `<${name} ${Object.entries(row).map(([key, value]) => `${key}="${xml(String(value))}"`).join(" ")}/>`;
  return [
    `<?xml version="1.0"?>`,
    `<font>`,
    `  ${tag("info", head)}`,
    `  ${tag("common", common)}`,
    ...(info.distanceField ? [`  ${tag("distanceField", info.distanceField)}`] : []),
    `  <pages>`,
    `    <page id="0" file="${xml(clean(info.pageFile))}"/>`,
    `  </pages>`,
    `  <chars count="${chars.length}">`,
    ...chars.map((char) => `    ${tag("char", char)}`),
    `  </chars>`,
    ...(kernings.length ? [`  <kernings count="${kernings.length}">`, ...kernings.map((pair) => `    ${tag("kerning", { first: pair.first, second: pair.second, amount: pair.amount })}`), `  </kernings>`] : []),
    `</font>`,
    ``,
  ].join("\n");
}

/** The same data as JSON, for custom loaders. */
export function fntJson(info: FontInfo, glyphs: readonly Glyph[], kernings: readonly Kerning[]): string {
  const { info: head, common, chars } = blocks(info, glyphs);
  return JSON.stringify({ info: head, common, pages: [clean(info.pageFile)], ...(info.distanceField ? { distanceField: info.distanceField } : {}), chars, kernings }, null, 2) + "\n";
}

export const FORMATS: Record<FntFormat, { label: string; extension: string; write: typeof fntText; engines: string }> = {
  text: { label: "BMFont text (.fnt)", extension: "fnt", write: fntText, engines: "Godot, libGDX, PixiJS" },
  xml: { label: "BMFont XML (.xml)", extension: "xml", write: fntXml, engines: "Phaser, PixiJS" },
  json: { label: "JSON", extension: "json", write: fntJson, engines: "Custom loaders" },
};
