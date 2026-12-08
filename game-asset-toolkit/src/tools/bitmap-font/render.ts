"use client";

import { alphaBounds } from "@/tools/sprite-trimmer/trim";
import { FONT_LIMITS, packGlyphs, type Glyph, type Kerning } from "./font";

export interface RenderOptions {
  family: string;
  size: number;
  /** Hard pixel edges: every pixel fully on or off. */
  pixel: boolean;
  color: string;
  outline: { width: number; color: string } | null;
  shadow: { x: number; y: number; color: string } | null;
  /** Extra pixels added to every character's advance. */
  tracking: number;
  padding: number;
  spacing: number;
  powerOfTwo: boolean;
  maxSize: number;
}

export interface RenderedFont {
  atlas: HTMLCanvasElement;
  glyphs: Glyph[];
  kernings: Kerning[];
  lineHeight: number;
  base: number;
  missing: number[];
}

let counter = 0;

/** Registers an uploaded TTF, OTF, WOFF or WOFF2 file under a private family name. */
export async function loadFontFile(file: File): Promise<string> {
  if (file.size > FONT_LIMITS.fontBytes) throw new Error("Choose a font file up to 20 MB.");
  const family = `RabbitUserFont${++counter}`;
  const face = new FontFace(family, await file.arrayBuffer());
  try { await face.load(); }
  catch { throw new Error("This font could not be read. Use a TTF, OTF, WOFF or WOFF2 file."); }
  document.fonts.add(face);
  return family;
}

const GENERIC = /^(serif|sans-serif|monospace|cursive|fantasy|system-ui)$/;
const fontString = (family: string, size: number, fallback = "") => `${size}px ${GENERIC.test(family) ? family : `"${family.replace(/"/g, "")}"`}${fallback ? `, ${fallback}` : ""}`;

/**
 * Draws each character on its own canvas, measures its real ink from the
 * pixels (browsers disagree on text metrics), crops it with padding and
 * packs everything into one atlas.
 */
export async function renderFont(points: readonly number[], options: RenderOptions, onProgress?: (done: number, total: number) => void): Promise<RenderedFont> {
  const font = fontString(options.family, options.size);
  await document.fonts.load(font, String.fromCodePoint(...points.slice(0, 200)));
  const scratch = document.createElement("canvas");
  const ctx = scratch.getContext("2d", { willReadFrequently: true })!;
  ctx.font = font;
  const probe = ctx.measureText("Hgjy|");
  const ascent = Math.ceil(probe.fontBoundingBoxAscent || probe.actualBoundingBoxAscent * 1.1);
  const descent = Math.ceil(probe.fontBoundingBoxDescent || probe.actualBoundingBoxDescent * 1.2);
  const lineHeight = ascent + descent;
  const extra = (options.outline?.width ?? 0) + Math.max(Math.abs(options.shadow?.x ?? 0), Math.abs(options.shadow?.y ?? 0));
  const originX = Math.ceil(options.size + extra + 2);
  const baseline = Math.ceil(ascent + options.size * 0.5 + extra + 2);
  scratch.width = Math.ceil(options.size * 3 + extra * 2 + 8);
  scratch.height = Math.ceil(lineHeight + options.size + extra * 2 + 8);
  const lineTop = baseline - ascent;

  // Glyph bitmaps keyed by code point; laid out into the atlas afterwards.
  const bitmaps = new Map<number, ImageData>();
  const glyphs: Glyph[] = [];
  const missing: number[] = [];
  // A character the font lacks falls back to another font. Measuring with two
  // different fallbacks reveals it: the widths only match when the font has it.
  const detect = !GENERIC.test(options.family);
  const isMissing = (char: string) => {
    if (!detect) return false;
    ctx.font = fontString(options.family, options.size, "monospace");
    const mono = ctx.measureText(char.repeat(4)).width;
    ctx.font = fontString(options.family, options.size, "serif");
    const serif = ctx.measureText(char.repeat(4)).width;
    ctx.font = font;
    return Math.abs(mono - serif) > 0.01;
  };

  for (const [index, point] of points.entries()) {
    const char = String.fromCodePoint(point);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, scratch.width, scratch.height);
    ctx.font = font;
    ctx.textBaseline = "alphabetic";
    ctx.lineJoin = "round";
    if (point !== 32 && isMissing(char)) { missing.push(point); continue; }
    const advance = ctx.measureText(char).width;
    if (options.shadow) { ctx.fillStyle = options.shadow.color; ctx.fillText(char, originX + options.shadow.x, baseline + options.shadow.y); }
    if (options.outline) { ctx.strokeStyle = options.outline.color; ctx.lineWidth = options.outline.width * 2; ctx.strokeText(char, originX, baseline); }
    ctx.fillStyle = options.color;
    ctx.fillText(char, originX, baseline);

    const image = ctx.getImageData(0, 0, scratch.width, scratch.height);
    if (options.pixel) for (let at = 3; at < image.data.length; at += 4) image.data[at] = image.data[at] >= 128 ? 255 : 0;
    const ink = alphaBounds(image.data, scratch.width, scratch.height, 0);
    const xadvance = Math.round(advance) + options.tracking;
    if (!ink) {
      glyphs.push({ id: point, width: 0, height: 0, xoffset: 0, yoffset: 0, xadvance, x: 0, y: 0 });
    } else {
      const pad = options.padding;
      const x = Math.max(0, ink.x - pad), y = Math.max(0, ink.y - pad);
      const width = Math.min(scratch.width, ink.x + ink.width + pad) - x;
      const height = Math.min(scratch.height, ink.y + ink.height + pad) - y;
      const cropped = new ImageData(width, height);
      for (let row = 0; row < height; row++) {
        const from = ((y + row) * scratch.width + x) * 4;
        cropped.data.set(image.data.subarray(from, from + width * 4), row * width * 4);
      }
      bitmaps.set(point, cropped);
      glyphs.push({ id: point, width, height, xoffset: x - originX, yoffset: y - lineTop, xadvance, x: 0, y: 0 });
    }
    if (index % 32 === 0) { onProgress?.(index, points.length); await new Promise((resolve) => setTimeout(resolve)); }
  }

  if (glyphs.every((glyph) => glyph.id === 32)) throw new Error(detect ? `None of these characters are in “${options.family}”. Check the font name is installed, or upload the font file.` : "No characters could be drawn.");
  const packed = packGlyphs(glyphs, options.spacing, options.powerOfTwo, options.maxSize);
  const atlas = document.createElement("canvas");
  atlas.width = packed.width; atlas.height = packed.height;
  const atlasCtx = atlas.getContext("2d")!;
  for (const glyph of packed.glyphs) {
    const bitmap = bitmaps.get(glyph.id);
    if (bitmap) atlasCtx.putImageData(bitmap, glyph.x, glyph.y);
  }

  // Kerning: how much a pair's measured width differs from its two characters measured alone.
  const kernings: Kerning[] = [];
  const kept = glyphs.map((glyph) => glyph.id);
  if (kept.length <= FONT_LIMITS.kerningGlyphs) {
    ctx.font = font;
    const widths = new Map(kept.map((point) => [point, ctx.measureText(String.fromCodePoint(point)).width]));
    for (const first of kept) {
      if (first === 32) continue;
      for (const second of kept) {
        if (second === 32) continue;
        const amount = Math.round(ctx.measureText(String.fromCodePoint(first, second)).width - widths.get(first)! - widths.get(second)!);
        if (amount) kernings.push({ first, second, amount });
      }
    }
  }
  scratch.width = scratch.height = 1;
  return { atlas, glyphs: packed.glyphs, kernings, lineHeight, base: ascent, missing };
}

/**
 * Draws text from the atlas the way a game engine would: pen position plus
 * each glyph's offset, advance and kerning. The preview proves the exported
 * metrics line up.
 */
export function drawAtlasText(ctx: CanvasRenderingContext2D, font: RenderedFont, text: string, x: number, y: number): void {
  const byId = new Map(font.glyphs.map((glyph) => [glyph.id, glyph]));
  const kern = new Map(font.kernings.map((pair) => [`${pair.first},${pair.second}`, pair.amount]));
  let penX = x, penY = y, previous = 0;
  for (const char of text) {
    const id = char.codePointAt(0)!;
    if (char === "\n") { penX = x; penY += font.lineHeight; previous = 0; continue; }
    const glyph = byId.get(id);
    if (!glyph) { previous = 0; continue; }
    penX += kern.get(`${previous},${id}`) ?? 0;
    if (glyph.width && glyph.height) ctx.drawImage(font.atlas, glyph.x, glyph.y, glyph.width, glyph.height, penX + glyph.xoffset, penY + glyph.yoffset, glyph.width, glyph.height);
    penX += glyph.xadvance;
    previous = id;
  }
}
