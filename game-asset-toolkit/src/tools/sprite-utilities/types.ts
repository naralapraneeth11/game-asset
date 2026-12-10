import type { Rect } from "./frames";
import type { Background } from "./detect";

export type SourceKind = "gif" | "webp" | "apng" | "video";

/** How a video is sampled into frames. */
export interface VideoOptions { fps: number; start: number; end: number; size: number }
export const VIDEO_DEFAULTS: VideoOptions = { fps: 12, start: 0, end: 0, size: 256 };

export interface SheetOptions {
  /** Source frames to keep, in order. */
  kept: number[];
  columns: number;
  padding: number;
  scale: number;
  /** The box every frame is cropped to (around the content of all kept frames), or null for whole frames. */
  crop: Rect | null;
  /** Fill with the GIF's background color instead of transparency. */
  gifBackground: boolean;
  /** Also save each frame as its own PNG. */
  frames: boolean;
  loop: boolean;
  /** Animation name in the engine files. */
  name: string;
}
export const SHEET_DEFAULTS: Omit<SheetOptions, "kept" | "name" | "crop"> = { columns: 0, padding: 1, scale: 1, gifBackground: false, frames: false, loop: true };

export interface OutputFile { name: string; blob: Blob }

export type SheetRequest =
  | { action: "inspect"; file: File; video: VideoOptions }
  | { action: "export"; file: File; video: VideoOptions; options: SheetOptions };

export interface SheetInfo {
  kind: SourceKind;
  width: number;
  height: number;
  durations: number[];
  loop: number | null;
  hasBackground: boolean;
  videoDuration: number | null;
  /** Each frame's content box, for cropping. */
  bounds: (Rect | null)[];
  /** Small copies of frames for the strip and the preview, and which frame each one is. */
  previews: ImageBitmap[];
  previewFrames: number[];
  warnings: string[];
}

export interface SheetResult {
  files: OutputFile[];
  sheet: Blob;
  width: number;
  height: number;
  cell: { w: number; h: number };
  frames: number;
  duration: number;
  warnings: string[];
}

export type SheetReply = { kind: "info"; info: SheetInfo } | { kind: "sheet"; result: SheetResult };

// ------------------------------------------------------------- splitter

export interface GridOptions {
  sizing: "grid" | "cell";
  columns: number;
  rows: number;
  cellWidth: number;
  cellHeight: number;
  margin: number;
  gutter: number;
  offsetX: number;
  offsetY: number;
  start: number;
  count: number;
  order: "row" | "column";
  padding: number;
  skipTransparent: boolean;
}
/** The grid settings under their older name, which Sprite Sheet to GIF shares. */
export type SplitOptions = GridOptions;
export const GRID_DEFAULTS: GridOptions = {
  sizing: "grid", columns: 4, rows: 4, cellWidth: 32, cellHeight: 32,
  margin: 0, gutter: 0, offsetX: 0, offsetY: 0,
  start: 1, count: 0, order: "row", padding: 0, skipTransparent: true,
};

export interface FindSettings { background: Background; tolerance: number; gap: number; minPixels: number }
/** Joins parts up to 2 px apart (a sword, a shadow) and drops specks under 4 pixels. */
export const FIND_DEFAULTS = { tolerance: 24, gap: 2, minPixels: 4 };

export interface SplitOutput {
  mode: "auto" | "grid";
  /** Sprite boxes on the sheet, for auto mode. */
  boxes: Rect[];
  grid: GridOptions;
  padding: number;
  /** Put every sprite on a canvas of the same size. */
  uniform: boolean;
  anchor: "center" | "bottom";
  /** Make a solid background color transparent. */
  removeBackground: boolean;
  background: Background;
  tolerance: number;
}

export type SplitRequest =
  | { action: "inspect"; file: File }
  | { action: "find"; file: File; settings: FindSettings }
  | { action: "split"; file: File; output: SplitOutput };

export interface SplitInfo {
  width: number;
  height: number;
  preview: ImageBitmap;
  background: Background;
  guess: { columns: number; rows: number } | null;
  sprites: Rect[];
}

export type SplitReply =
  | { kind: "info"; info: SplitInfo }
  | { kind: "sprites"; sprites: Rect[] }
  | { kind: "split"; result: { files: OutputFile[]; count: number; size: string; warnings: string[] } };

export const SPRITE_LIMITS = {
  gifBytes: 32 * 1024 * 1024,
  imageBytes: 64 * 1024 * 1024,
  gifPixels: 4 * 1024 * 1024,
  imagePixels: 16 * 1024 * 1024,
  atlasPixels: 16 * 1024 * 1024,
  canvasSide: 8192,
  inputFrames: 5000,
  gifFrames: 512,
  splitFrames: 1024,
  decodePixels: 300 * 1024 * 1024,
  outputBytes: 64 * 1024 * 1024,
  /** Pixels of preview frames kept for the strip and the preview. */
  previewPixels: 24 * 1024 * 1024,
} as const;
