/**
 * Pure animation rules for Sprite Sheet to GIF: frame order, GIF timing and
 * loop counts. No browser APIs, so the tests run them in Node.
 */
import type { SplitOptions } from "../sprite-utilities/types";

export type LoopMode = "forever" | "once" | "count";

export interface AnimatorSettings {
  /** Where the frames are on the sheet; reuses the Sprite Sheet Splitter's grid rules. */
  grid: SplitOptions;
  fps: number;
  loop: LoopMode;
  /** Total plays when `loop` is "count". */
  plays: number;
  pingPong: boolean;
  reverse: boolean;
  /** Whole-number pixel scale with nearest-neighbor sampling. */
  scale: number;
  background: "transparent" | "solid";
  backgroundColor: string;
  /** GIF transparency is on or off per pixel: alpha below this becomes transparent. */
  alphaThreshold: number;
}

export const ANIMATOR_LIMITS = {
  /** Browsers stretch GIF delays under 20 ms to 100 ms, so 50 fps is the real ceiling. */
  fps: 50,
  frames: 300,
  side: 2048,
  /** Pixels across all exported frames, which bounds worker memory. */
  totalPixels: 48 * 1024 * 1024,
} as const;

export const ANIMATOR_DEFAULTS: AnimatorSettings = {
  grid: { sizing: "grid", columns: 4, rows: 1, cellWidth: 32, cellHeight: 32, margin: 0, gutter: 0, offsetX: 0, offsetY: 0, start: 1, count: 0, order: "row", padding: 0, skipTransparent: false },
  fps: 12,
  loop: "forever",
  plays: 3,
  pingPong: false,
  reverse: false,
  scale: 1,
  background: "transparent",
  backgroundColor: "#ffffff",
  alphaThreshold: 128,
};

/**
 * Positions into the selected cells, in play order. Ping-pong plays forward
 * then back without repeating the end frames (1 2 3 4 3 2).
 */
export function playOrder(count: number, reverse: boolean, pingPong: boolean): number[] {
  if (!Number.isInteger(count) || count < 1) return [];
  const forward = Array.from({ length: count }, (_, index) => index);
  const order = reverse ? forward.reverse() : forward;
  if (!pingPong || count < 3) return order;
  return [...order, ...order.slice(1, -1).reverse()];
}

/**
 * Per-frame delays in milliseconds for a GIF, which stores time in 10 ms
 * steps. Rounding each frame alone drifts (12 fps would play at 11.1 fps),
 * so this rounds the running total instead and the average stays exact.
 */
export function frameDelays(count: number, fps: number): number[] {
  if (!Number.isFinite(fps) || fps <= 0) throw new Error("Choose a frame rate above 0.");
  const step = 1000 / Math.min(fps, ANIMATOR_LIMITS.fps);
  const delays: number[] = [];
  let previous = 0;
  for (let index = 1; index <= count; index++) {
    const boundary = Math.round((index * step) / 10) * 10;
    delays.push(Math.max(20, boundary - previous));
    previous = boundary;
  }
  return delays;
}

/** gifenc's repeat field: -1 plays once, 0 loops forever, n adds n extra plays. */
export function repeatField(loop: LoopMode, plays: number): number {
  if (loop === "forever") return 0;
  if (loop === "once") return -1;
  if (!Number.isInteger(plays) || plays < 2 || plays > 100) throw new Error("Choose between 2 and 100 plays.");
  return plays - 1;
}

/** Validates everything except the grid, which `splitGrid` checks against the sheet. */
export function checkSettings(settings: AnimatorSettings, cellWidth: number, cellHeight: number, frames: number): string[] {
  const warnings: string[] = [];
  if (!Number.isFinite(settings.fps) || settings.fps < 1 || settings.fps > 60) throw new Error("Choose a frame rate between 1 and 60 fps.");
  if (settings.fps > ANIMATOR_LIMITS.fps) warnings.push(`GIFs play at most ${ANIMATOR_LIMITS.fps} fps in browsers, so the export uses ${ANIMATOR_LIMITS.fps} fps.`);
  if (!Number.isInteger(settings.scale) || settings.scale < 1 || settings.scale > 8) throw new Error("Choose a scale from 1× to 8×.");
  if (!Number.isInteger(settings.alphaThreshold) || settings.alphaThreshold < 1 || settings.alphaThreshold > 255) throw new Error("The transparency threshold must be between 1 and 255.");
  if (settings.background === "solid" && !/^#[0-9a-f]{6}$/i.test(settings.backgroundColor)) throw new Error("Choose a background color as a six-digit hex code.");
  const width = cellWidth * settings.scale, height = cellHeight * settings.scale;
  if (width > ANIMATOR_LIMITS.side || height > ANIMATOR_LIMITS.side) throw new Error(`Each GIF frame can be at most ${ANIMATOR_LIMITS.side} px per side. Lower the scale.`);
  if (frames > ANIMATOR_LIMITS.frames) throw new Error(`A GIF can have at most ${ANIMATOR_LIMITS.frames} frames here. Select a shorter range.`);
  if (width * height * frames > ANIMATOR_LIMITS.totalPixels) throw new Error("This animation is too large to encode in the browser. Lower the scale or select fewer frames.");
  return warnings;
}

export function hexToRgb(hex: string): [number, number, number] {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

export interface AnimatorRequest { file: File; settings: AnimatorSettings }
export interface AnimatorResult {
  blob: Blob;
  name: string;
  width: number;
  height: number;
  /** Frames written, including ping-pong repeats. */
  frames: number;
  durationMs: number;
  colors: number;
  exact: boolean;
  warnings: string[];
}
