/**
 * Sprite clean-up: trim empty space, add an outline, pad to an engine-friendly
 * size, and record where each result sits relative to the original so
 * engines can keep sprites anchored. Pure functions on RGBA arrays, so the
 * tests run them in Node.
 */

export type CanvasRule = "fit" | "square" | "pot" | "multiple4";
export type TrimMode = "each" | "shared";

export interface TrimSettings {
  trim: boolean;
  /** "shared" trims every frame to the same box, so animations stay aligned. */
  mode: TrimMode;
  /** Pixels with alpha above this count as content (0 means any visible pixel). */
  alphaThreshold: number;
  padding: number;
  outline: boolean;
  outlineWidth: number;
  outlineColor: string;
  /** Include diagonal neighbors: rounder outlines. Off gives the classic pixel-art outline without corners. */
  outlineCorners: boolean;
  canvas: CanvasRule;
}

export interface Rect { x: number; y: number; width: number; height: number }

export interface SpritePlan {
  /** The part of the source that is kept. */
  crop: Rect;
  width: number;
  height: number;
  /** Where the crop's top-left lands in the output. */
  drawX: number;
  drawY: number;
}

export const TRIM_LIMITS = { files: 500, side: 8192, pixels: 16 * 1024 * 1024, padding: 256, outline: 8 } as const;

export const TRIM_DEFAULTS: TrimSettings = {
  trim: true, mode: "each", alphaThreshold: 0, padding: 0,
  outline: false, outlineWidth: 1, outlineColor: "#000000", outlineCorners: false,
  canvas: "fit",
};

export function checkTrimSettings(settings: TrimSettings): void {
  const whole = (value: number, name: string, min: number, max: number) => {
    if (!Number.isInteger(value) || value < min || value > max) throw new Error(`${name} must be a whole number from ${min} to ${max}.`);
  };
  whole(settings.alphaThreshold, "Transparency threshold", 0, 254);
  whole(settings.padding, "Padding", 0, TRIM_LIMITS.padding);
  whole(settings.outlineWidth, "Outline width", 1, TRIM_LIMITS.outline);
  if (!/^#[0-9a-f]{6}$/i.test(settings.outlineColor)) throw new Error("Choose the outline color as a six-digit hex code.");
}

/** The smallest rectangle containing every pixel whose alpha is above `threshold`, or null when there is none. */
export function alphaBounds(data: Uint8ClampedArray, width: number, height: number, threshold: number): Rect | null {
  let top = -1, bottom = -1, left = width, right = -1;
  for (let y = 0; y < height; y++) {
    let rowLeft = -1, rowRight = -1;
    for (let x = 0, at = y * width * 4 + 3; x < width; x++, at += 4) {
      if (data[at] > threshold) { if (rowLeft < 0) rowLeft = x; rowRight = x; }
    }
    if (rowLeft < 0) continue;
    if (top < 0) top = y;
    bottom = y;
    if (rowLeft < left) left = rowLeft;
    if (rowRight > right) right = rowRight;
  }
  return top < 0 ? null : { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

export function unionBounds(rects: readonly (Rect | null)[]): Rect | null {
  let found: Rect | null = null;
  for (const rect of rects) {
    if (!rect) continue;
    if (!found) { found = { ...rect }; continue; }
    const right = Math.max(found.x + found.width, rect.x + rect.width), bottom = Math.max(found.y + found.height, rect.y + rect.height);
    found.x = Math.min(found.x, rect.x); found.y = Math.min(found.y, rect.y);
    found.width = right - found.x; found.height = bottom - found.y;
  }
  return found;
}

const nextPowerOfTwo = (value: number) => 2 ** Math.ceil(Math.log2(Math.max(1, value)));

export function canvasSize(width: number, height: number, rule: CanvasRule): { width: number; height: number } {
  if (rule === "square") { const side = Math.max(width, height); return { width: side, height: side }; }
  if (rule === "pot") return { width: nextPowerOfTwo(width), height: nextPowerOfTwo(height) };
  if (rule === "multiple4") return { width: Math.ceil(width / 4) * 4, height: Math.ceil(height / 4) * 4 };
  return { width, height };
}

/** Lays out one sprite: crop, then room for the outline and padding, then the canvas rule, centered. */
export function planSprite(crop: Rect, settings: TrimSettings): SpritePlan {
  const ring = (settings.outline ? settings.outlineWidth : 0) + settings.padding;
  const content = { width: crop.width + ring * 2, height: crop.height + ring * 2 };
  const size = canvasSize(content.width, content.height, settings.canvas);
  if (size.width > TRIM_LIMITS.side || size.height > TRIM_LIMITS.side || size.width * size.height > TRIM_LIMITS.pixels) {
    throw new Error(`An output sprite would be ${size.width} × ${size.height} px, over the size limit. Reduce padding or use a different canvas size.`);
  }
  return {
    crop,
    width: size.width,
    height: size.height,
    drawX: Math.floor((size.width - content.width) / 2) + ring,
    drawY: Math.floor((size.height - content.height) / 2) + ring,
  };
}

/**
 * Paints an outline `size` pixels thick around everything with alpha above
 * `threshold`, growing one pixel per pass. Soft edge pixels are composited
 * over the outline, so anti-aliased sprites keep their smooth edges.
 */
export function addOutline(data: Uint8ClampedArray, width: number, height: number, size: number, color: [number, number, number], corners: boolean, threshold: number): void {
  const total = width * height;
  let filled = new Uint8Array(total);
  for (let pixel = 0; pixel < total; pixel++) filled[pixel] = data[pixel * 4 + 3] > threshold ? 1 : 0;
  const content = filled.slice();
  for (let pass = 0; pass < size; pass++) {
    const next = filled.slice();
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const pixel = y * width + x;
        if (filled[pixel]) continue;
        const up = y > 0 && filled[pixel - width], down = y < height - 1 && filled[pixel + width];
        const left = x > 0 && filled[pixel - 1], right = x < width - 1 && filled[pixel + 1];
        let touch = up || down || left || right;
        if (!touch && corners) {
          touch = (y > 0 && x > 0 && filled[pixel - width - 1]) || (y > 0 && x < width - 1 && filled[pixel - width + 1])
            || (y < height - 1 && x > 0 && filled[pixel + width - 1]) || (y < height - 1 && x < width - 1 && filled[pixel + width + 1]);
        }
        if (touch) next[pixel] = 1;
      }
    }
    filled = next;
  }
  for (let pixel = 0; pixel < total; pixel++) {
    if (!filled[pixel] || content[pixel]) continue;
    const at = pixel * 4, alpha = data[at + 3] / 255;
    data[at] = Math.round(data[at] * alpha + color[0] * (1 - alpha));
    data[at + 1] = Math.round(data[at + 1] * alpha + color[1] * (1 - alpha));
    data[at + 2] = Math.round(data[at + 2] * alpha + color[2] * (1 - alpha));
    data[at + 3] = 255;
  }
}

export interface TrimRequest { files: File[]; settings: TrimSettings }
export interface TrimmedSprite { name: string; blob: Blob; width: number; height: number; sourceWidth: number; sourceHeight: number }
export interface TrimResult { sprites: TrimmedSprite[]; manifest: Blob; skipped: string[]; warnings: string[]; bytesBefore: number }
