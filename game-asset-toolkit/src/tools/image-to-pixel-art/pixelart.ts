/**
 * Image to pixel art: scale down to a chosen width by averaging, punch up
 * the colors, map them to a palette with the Rust palette engine, add an
 * optional outline, and write the result small (for games) and enlarged
 * with hard edges (for sharing). Pure apart from the engine, so Node tests
 * run the whole pipeline.
 */

import type { DitherMode, PaletteEngine } from "../palette-reducer/engine";
import { encodeIndexedPng, paletteBytes, presetById, scaleIndices, usage, type PresetId } from "../palette-reducer/palette";

export interface PixelArtSettings {
  /** Output width in pixels; height follows the image's shape. */
  width: number;
  source: "auto" | "preset" | "custom";
  /** Auto palette size, 2–64. */
  colors: number;
  preset: PresetId;
  custom: string[];
  dither: DitherMode;
  pattern: 2 | 4 | 8;
  strength: number;
  /** -0.3 to 0.3, added to every channel. */
  brightness: number;
  /** 0.5 to 2, stretches colors away from mid-gray. */
  contrast: number;
  /** 0 to 2, 1 keeps colors as they are. */
  saturation: number;
  /** A 1-pixel outline in the darkest palette color around transparent edges. */
  outline: boolean;
  /** Enlargement for the shareable copy; 0 picks one that lands near 1024 px. */
  scale: number;
}

export type StyleId = "classic" | "pico8" | "gameboy" | "icon" | "detailed";
export interface Style { id: StyleId; name: string; hint: string; patch: Partial<PixelArtSettings> }

/** Starting points; any change afterwards makes the settings custom. */
export const STYLES: readonly Style[] = [
  { id: "classic", name: "Classic", hint: "64 px · best 16 colors", patch: { width: 64, source: "auto", colors: 16, dither: "none", contrast: 1.1, saturation: 1.2, brightness: 0 } },
  { id: "detailed", name: "Detailed", hint: "128 px · 32 colors · smooth", patch: { width: 128, source: "auto", colors: 32, dither: "diffusion", strength: 0.5, contrast: 1.05, saturation: 1.1, brightness: 0 } },
  { id: "pico8", name: "PICO-8", hint: "128 px · 16 fixed colors", patch: { width: 128, source: "preset", preset: "pico-8", dither: "ordered", pattern: 4, strength: 0.6, contrast: 1.1, saturation: 1.3, brightness: 0 } },
  { id: "gameboy", name: "Game Boy", hint: "160 px · 4 greens · pattern", patch: { width: 160, source: "preset", preset: "game-boy", dither: "ordered", pattern: 4, strength: 0.8, contrast: 1.2, saturation: 1, brightness: 0 } },
  { id: "icon", name: "Tiny icon", hint: "32 px · 12 colors", patch: { width: 32, source: "auto", colors: 12, dither: "none", contrast: 1.15, saturation: 1.3, brightness: 0 } },
];

export const PIXEL_DEFAULTS: PixelArtSettings = {
  width: 64, source: "auto", colors: 16, preset: "pico-8", custom: [], dither: "none", pattern: 4, strength: 0.6,
  brightness: 0, contrast: 1.1, saturation: 1.2, outline: false, scale: 0,
};

export const PIXEL_LIMITS = { minWidth: 8, maxWidth: 512, pixels: 16 * 1024 * 1024, share: 1024 } as const;

/** Output size: never wider than the image itself. */
export function targetSize(width: number, height: number, target: number): { width: number; height: number } {
  const w = Math.max(1, Math.min(width, Math.round(target)));
  return { width: w, height: Math.max(1, Math.round((height * w) / width)) };
}

/**
 * Area-average downscale: each output pixel blends the source pixels it
 * covers, by how much of each it covers. Color is weighted by alpha, so
 * transparent pixels do not darken edges.
 */
export function downscale(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number, tw: number, th: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(tw * th * 4);
  const spans = (size: number, target: number) => Array.from({ length: target }, (_, i) => {
    const from = (i * size) / target, to = ((i + 1) * size) / target, cells: [number, number][] = [];
    for (let s = Math.floor(from); s < Math.min(size, Math.ceil(to)); s++) cells.push([s, Math.min(to, s + 1) - Math.max(from, s)]);
    return cells;
  });
  const xs = spans(width, tw), ys = spans(height, th);
  for (let y = 0; y < th; y++) {
    for (let x = 0; x < tw; x++) {
      let r = 0, g = 0, b = 0, a = 0, weight = 0;
      for (const [sy, wy] of ys[y]) for (const [sx, wx] of xs[x]) {
        const at = (sy * width + sx) * 4, w = wx * wy, alpha = rgba[at + 3] * w;
        r += rgba[at] * alpha; g += rgba[at + 1] * alpha; b += rgba[at + 2] * alpha; a += alpha; weight += w;
      }
      const at = (y * tw + x) * 4;
      if (a > 0) { out[at] = r / a; out[at + 1] = g / a; out[at + 2] = b / a; }
      out[at + 3] = weight ? a / weight : 0;
    }
  }
  return out;
}

/** Brightness, contrast and saturation in place; pixel art usually wants punchier color than photos have. */
export function adjust(rgba: Uint8ClampedArray, brightness: number, contrast: number, saturation: number): void {
  if (brightness === 0 && contrast === 1 && saturation === 1) return;
  for (let at = 0; at < rgba.length; at += 4) {
    const r = rgba[at] / 255, g = rgba[at + 1] / 255, b = rgba[at + 2] / 255;
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const tune = (c: number) => ((luma + (c - luma) * saturation) - 0.5) * contrast + 0.5 + brightness;
    rgba[at] = tune(r) * 255; rgba[at + 1] = tune(g) * 255; rgba[at + 2] = tune(b) * 255;
  }
}

/** The palette entry to outline with: the darkest visible color. */
export function darkest(palette: Uint8Array): number {
  let best = -1, value = Infinity;
  for (let i = 0; i < palette.length / 4; i++) {
    if (!palette[i * 4 + 3]) continue;
    const luma = 0.2126 * palette[i * 4] + 0.7152 * palette[i * 4 + 1] + 0.0722 * palette[i * 4 + 2];
    if (luma < value) { value = luma; best = i; }
  }
  return best;
}

/**
 * Adds a 1-pixel outline around the art: every transparent pixel that
 * touches a visible one on a side becomes the outline color. The image
 * grows by a pixel on each side so edges that touch the border are
 * outlined too.
 */
export function outline(indices: Uint8Array, width: number, height: number, palette: Uint8Array, color: number): { indices: Uint8Array; width: number; height: number } {
  const clear = palette.findIndex((_, i) => i % 4 === 3 && palette[i] === 0);
  const empty = clear < 0 ? -1 : (clear - 3) / 4;
  const w = width + 2, h = height + 2, out = new Uint8Array(w * h).fill(Math.max(0, empty));
  for (let y = 0; y < height; y++) out.set(indices.subarray(y * width, (y + 1) * width), (y + 1) * w + 1);
  const visible = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && out[y * w + x] !== empty;
  const marks: number[] = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (out[y * w + x] !== empty) continue;
    if (visible(x - 1, y) || visible(x + 1, y) || visible(x, y - 1) || visible(x, y + 1)) marks.push(y * w + x);
  }
  for (const at of marks) out[at] = color;
  return { indices: out, width: w, height: h };
}

/** A whole-number enlargement that brings the longest side near 1024 px. */
export function autoScale(width: number, height: number): number {
  return Math.max(2, Math.min(32, Math.floor(PIXEL_LIMITS.share / Math.max(width, height))));
}

export interface PixelArtOutput {
  small: Uint8Array;
  large: Uint8Array;
  width: number;
  height: number;
  scale: number;
  palette: Uint8Array;
  usage: number[];
  visible: number;
  warnings: string[];
}

export function pixelArt(engine: PaletteEngine, source: { rgba: Uint8Array | Uint8ClampedArray; width: number; height: number }, settings: PixelArtSettings): PixelArtOutput {
  const warnings: string[] = [];
  const target = targetSize(source.width, source.height, Math.max(PIXEL_LIMITS.minWidth, Math.min(PIXEL_LIMITS.maxWidth, settings.width)));
  if (target.width < settings.width) warnings.push(`The image is only ${source.width} px wide, so it was not enlarged.`);
  const rgba = downscale(source.rgba, source.width, source.height, target.width, target.height);
  adjust(rgba, settings.brightness, settings.contrast, settings.saturation);
  let transparent = false;
  for (let at = 3; at < rgba.length && !transparent; at += 4) if (rgba[at] < 128) transparent = true;
  const image = { rgba, width: target.width, height: target.height };
  let palette: Uint8Array;
  if (settings.source === "auto") palette = engine.buildPalette([image], Math.max(2, Math.min(64, Math.round(settings.colors))), false);
  else {
    const colors = settings.source === "preset" ? presetById(settings.preset).colors : settings.custom;
    if (!colors.length) throw new Error("Add a palette first: paste hex codes or load a palette file.");
    palette = paletteBytes(colors);
    if (transparent) {
      if (palette.length / 4 >= 256) throw new Error("This palette has 256 colors, which leaves no room for transparency.");
      const withClear = new Uint8Array(palette.length + 4);
      withClear.set(palette, 4);
      palette = withClear;
    }
  }
  let indices = engine.remap(image, palette, { soft: false, dither: settings.dither, pattern: settings.pattern, strength: settings.strength });
  let { width, height } = target;
  if (settings.outline) {
    const color = darkest(palette);
    if (!transparent) warnings.push("The outline goes around transparent areas, and this image has none.");
    else if (color >= 0) ({ indices, width, height } = outline(indices, width, height, palette, color));
  }
  const scale = settings.scale > 0 ? Math.round(settings.scale) : autoScale(width, height);
  let visible = 0;
  for (let at = 3; at < palette.length; at += 4) if (palette[at]) visible++;
  return {
    small: encodeIndexedPng(indices, width, height, palette),
    large: encodeIndexedPng(scaleIndices(indices, width, height, scale, width * scale, height * scale), width * scale, height * scale, palette),
    width, height, scale, palette, usage: usage(indices, palette.length / 4), visible, warnings,
  };
}

export interface PixelArtRequest { file: File; settings: PixelArtSettings }
export interface PixelArtResult { small: Blob; large: Blob; width: number; height: number; scale: number; palette: Uint8Array; usage: number[]; visible: number; warnings: string[] }
