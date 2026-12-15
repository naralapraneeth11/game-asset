/**
 * MSDF fonts: the Rust engine's wrapper, the atlas builder and the
 * msdf-atlas-gen JSON writer. No DOM, so the worker and Node tests share it.
 */

import { packGlyphs, type FontInfo, type Glyph, type Kerning } from "./font";

export type FieldType = "msdf" | "sdf" | "mtsdf";

const MODE: Record<FieldType, number> = { sdf: 0, msdf: 1, mtsdf: 2 };
const ABI_VERSION = 1;

interface Exports {
  memory: WebAssembly.Memory;
  abi_version(): number;
  msdf_alloc(len: number): number;
  msdf_free(ptr: number, len: number): void;
  font_open(ptr: number, len: number, index: number): number;
  font_close(handle: number): void;
  font_metrics(handle: number, out: number): number;
  font_name(handle: number): number;
  output_ptr(): number;
  bitmap_ptr(): number;
  glyph_render(handle: number, codepoint: number, scale: number, range: number, mode: number, out: number): number;
  font_kerning(handle: number, ptr: number, count: number): number;
}

export class MsdfError extends Error {}

export interface FontMetrics { unitsPerEm: number; ascender: number; descender: number; lineGap: number; capHeight: number; xHeight: number; glyphs: number }

export type RenderedGlyph =
  | { status: "missing" }
  | { status: "empty" | "ok"; advance: number; left: number; top: number; width: number; height: number; pixels: Uint8Array | null };

export class MsdfEngine {
  private readonly exports: Exports;
  private constructor(exports: Exports) { this.exports = exports; }

  static async fromBytes(bytes: BufferSource): Promise<MsdfEngine> {
    const { instance } = await WebAssembly.instantiate(bytes, {});
    const exports = instance.exports as unknown as Exports;
    if (exports.abi_version() !== ABI_VERSION) throw new MsdfError("The font engine is out of date. Reload the page.");
    return new MsdfEngine(exports);
  }

  /** Opens a TTF or OTF font. The engine keeps its own copy. */
  open(bytes: Uint8Array, index = 0): MsdfFont {
    const e = this.exports;
    const ptr = e.msdf_alloc(bytes.length);
    if (!ptr) throw new MsdfError("This font is too large to open.");
    new Uint8Array(e.memory.buffer, ptr, bytes.length).set(bytes);
    const handle = e.font_open(ptr, bytes.length, index);
    if (handle < 0) throw new MsdfError("This isn’t a font the engine can read. Use a TTF or OTF file (WOFF and WOFF2 are compressed; convert them first).");
    return new MsdfFont(e, handle);
  }
}

export class MsdfFont {
  private readonly e: Exports;
  private readonly handle: number;
  private readonly scratch: number;
  constructor(exports: Exports, handle: number) {
    this.e = exports; this.handle = handle;
    this.scratch = exports.msdf_alloc(64);
  }

  metrics(): FontMetrics {
    if (this.e.font_metrics(this.handle, this.scratch) !== 0) throw new MsdfError("The font is closed.");
    const v = new Float64Array(this.e.memory.buffer, this.scratch, 8);
    return { unitsPerEm: v[0], ascender: v[1], descender: v[2], lineGap: v[3], capHeight: v[4], xHeight: v[5], glyphs: v[6] };
  }

  name(): string {
    const length = this.e.font_name(this.handle);
    return new TextDecoder().decode(new Uint8Array(this.e.memory.buffer, this.e.output_ptr(), length).slice());
  }

  /** A glyph's distance field at `scale` pixels per font unit; positions in pixels, y up from the baseline. */
  glyph(codepoint: number, scale: number, range: number, type: FieldType): RenderedGlyph {
    const status = this.e.glyph_render(this.handle, codepoint, scale, range, MODE[type], this.scratch);
    if (status === -2) throw new MsdfError("The font is closed.");
    if (status === -1) return { status: "missing" };
    const v = new Float64Array(this.e.memory.buffer, this.scratch, 6);
    const [advance, left, top, width, height] = [v[0], v[1], v[2], v[3], v[4]];
    if (status === 0) return { status: "empty", advance, left: 0, top: 0, width: 0, height: 0, pixels: null };
    const pixels = new Uint8Array(this.e.memory.buffer, this.e.bitmap_ptr(), width * height * 4).slice();
    return { status: "ok", advance, left, top, width, height, pixels };
  }

  /** Kerning pairs among the code points, in font units (GPOS `kern` feature, else the `kern` table). */
  kerning(points: readonly number[]): { first: number; second: number; amount: number }[] {
    const e = this.e;
    const ptr = e.msdf_alloc(points.length * 4);
    try {
      new Uint32Array(e.memory.buffer, ptr, points.length).set(points);
      const count = e.font_kerning(this.handle, ptr, points.length);
      if (count < 0) throw new MsdfError("The font is closed.");
      const triples = new Int32Array(e.memory.buffer.slice(e.output_ptr(), e.output_ptr() + count * 12));
      const out: { first: number; second: number; amount: number }[] = [];
      for (let k = 0; k < count; k++) out.push({ first: points[triples[k * 3]], second: points[triples[k * 3 + 1]], amount: triples[k * 3 + 2] });
      return out;
    } finally { e.msdf_free(ptr, points.length * 4); }
  }

  close(): void {
    this.e.font_close(this.handle);
    this.e.msdf_free(this.scratch, 64);
  }
}

export interface MsdfSettings {
  type: FieldType;
  /** Pixels per em in the atlas. */
  size: number;
  /** Pixels the distance band spans, a whole number (PixiJS reads it as one). */
  range: number;
  spacing: number;
  powerOfTwo: boolean;
  maxSize: number;
}

export const MSDF_DEFAULTS: MsdfSettings = { type: "msdf", size: 42, range: 4, spacing: 1, powerOfTwo: true, maxSize: 2048 };

export interface MsdfAtlas {
  width: number;
  height: number;
  /** RGBA, rows top to bottom. */
  rgba: Uint8Array;
  /** BMFont metrics in atlas pixels. */
  glyphs: Glyph[];
  /** Kerning in atlas pixels, rounded, zeros dropped. */
  kernings: Kerning[];
  /** Kerning in ems, for msdf-atlas-gen JSON. */
  emKernings: { first: number; second: number; advance: number }[];
  /** Glyph advances in ems, by code point, for msdf-atlas-gen JSON. */
  advances: Map<number, number>;
  missing: number[];
  lineHeight: number;
  base: number;
  name: string;
  metrics: FontMetrics;
  settings: MsdfSettings;
}

/** Renders every code point, packs them into one atlas and works out BMFont metrics. */
export function buildMsdfAtlas(font: MsdfFont, points: readonly number[], settings: MsdfSettings, onProgress?: (done: number, total: number) => void): MsdfAtlas {
  const metrics = font.metrics();
  const scale = settings.size / metrics.unitsPerEm;
  const base = Math.round(metrics.ascender * scale);
  const lineHeight = Math.round((metrics.ascender - metrics.descender + metrics.lineGap) * scale);
  const glyphs: Glyph[] = [];
  const bitmaps = new Map<number, { pixels: Uint8Array; width: number; height: number }>();
  const missing: number[] = [];
  const advances = new Map<number, number>();
  points.forEach((point, index) => {
    const glyph = font.glyph(point, scale, settings.range, settings.type);
    if (glyph.status === "missing") { missing.push(point); return; }
    advances.set(point, glyph.advance / settings.size);
    glyphs.push({ id: point, width: glyph.width, height: glyph.height, xoffset: glyph.left, yoffset: base - glyph.top, xadvance: Math.round(glyph.advance), x: 0, y: 0 });
    if (glyph.pixels) bitmaps.set(point, { pixels: glyph.pixels, width: glyph.width, height: glyph.height });
    if (index % 16 === 0) onProgress?.(index, points.length);
  });
  if (!bitmaps.size) throw new MsdfError(missing.length ? "This font has none of these characters." : "No characters could be drawn.");
  const packed = packGlyphs(glyphs, settings.spacing, settings.powerOfTwo, settings.maxSize);
  const rgba = new Uint8Array(packed.width * packed.height * 4);
  // Unused atlas space reads as "outside" (and fully opaque, except for MTSDF's true distance).
  if (settings.type !== "mtsdf") for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;
  for (const glyph of packed.glyphs) {
    const bitmap = bitmaps.get(glyph.id);
    if (!bitmap) continue;
    for (let row = 0; row < bitmap.height; row++) {
      rgba.set(bitmap.pixels.subarray(row * bitmap.width * 4, (row + 1) * bitmap.width * 4), ((glyph.y + row) * packed.width + glyph.x) * 4);
    }
  }
  const kept = glyphs.map((glyph) => glyph.id);
  const raw = kept.length <= 512 ? font.kerning(kept) : [];
  const kernings = raw.map((pair) => ({ first: pair.first, second: pair.second, amount: Math.round(pair.amount * scale) })).filter((pair) => pair.amount !== 0);
  const emKernings = raw.map((pair) => ({ first: pair.first, second: pair.second, advance: pair.amount / metrics.unitsPerEm }));
  return { width: packed.width, height: packed.height, rgba, glyphs: packed.glyphs, kernings, emKernings, advances, missing, lineHeight, base, name: font.name(), metrics, settings };
}

/** BMFont header values for an MSDF atlas, for the text, XML and JSON writers. */
export function msdfFontInfo(atlas: MsdfAtlas, pageFile: string): FontInfo {
  return {
    face: atlas.name || "Font",
    size: atlas.settings.size,
    lineHeight: atlas.lineHeight,
    base: atlas.base,
    padding: Math.ceil(atlas.settings.range / 2),
    spacing: atlas.settings.spacing,
    smooth: true,
    outline: 0,
    pageFile,
    width: atlas.width,
    height: atlas.height,
    distanceField: { fieldType: atlas.settings.type, distanceRange: atlas.settings.range },
  };
}

const em = (value: number) => Math.round(value * 1e6) / 1e6;

/**
 * Chlumský's msdf-atlas-gen JSON: metrics and glyph bounds in ems, atlas
 * bounds in pixels with y measured from the top.
 */
export function atlasGenJson(atlas: MsdfAtlas): string {
  const { settings, metrics } = atlas;
  const size = settings.size, upm = metrics.unitsPerEm;
  return `${JSON.stringify({
    atlas: { type: settings.type, distanceRange: settings.range, distanceRangeMiddle: 0, size, width: atlas.width, height: atlas.height, yOrigin: "top" },
    name: atlas.name,
    metrics: { emSize: 1, lineHeight: em((metrics.ascender - metrics.descender + metrics.lineGap) / upm), ascender: em(metrics.ascender / upm), descender: em(metrics.descender / upm), underlineY: em(-0.1), underlineThickness: em(0.05) },
    glyphs: atlas.glyphs.map((glyph) => ({
      unicode: glyph.id,
      advance: em(atlas.advances.get(glyph.id) ?? glyph.xadvance / size),
      ...(glyph.width && glyph.height ? {
        planeBounds: { left: em(glyph.xoffset / size), bottom: em((atlas.base - glyph.yoffset - glyph.height) / size), right: em((glyph.xoffset + glyph.width) / size), top: em((atlas.base - glyph.yoffset) / size) },
        atlasBounds: { left: glyph.x, bottom: glyph.y + glyph.height, right: glyph.x + glyph.width, top: glyph.y },
      } : {}),
    })),
    kerning: atlas.emKernings.filter((pair) => pair.advance !== 0).map((pair) => ({ unicode1: pair.first, unicode2: pair.second, advance: em(pair.advance) })),
  }, null, 2)}\n`;
}
