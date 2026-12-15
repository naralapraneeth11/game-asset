/**
 * Pixel-art rotation through the Rust engine (`rust/rotsprite-engine`), plus the
 * plain arithmetic for rotation sheets. No DOM, so workers and Node tests share it.
 */

const ABI_VERSION = 1;
export const FLAG_ROTSPRITE = 1;
export const FLAG_BEST_OFFSET = 2;
export const FLAG_RESTORE = 4;
/** The engine's limits, mirrored for messages before a sprite is sent. */
export const MAX_SOURCE_PIXELS = 512 * 512;
export const MAX_SIDE = 2048;
export const MAX_OUTPUT_PIXELS = 4096 * 4096;

interface Exports {
  memory: WebAssembly.Memory;
  abi_version(): number;
  rot_alloc(len: number): number;
  rot_free(ptr: number, len: number): void;
  rot_prepare(ptr: number, width: number, height: number, tolerance: number): number;
  rot_rotate(angle: number, scale: number, flags: number, cellWidth: number, cellHeight: number): number;
  rot_reset(): void;
  output_ptr(): number;
}

export interface Rgba { width: number; height: number; data: Uint8Array }

function message(code: number): string {
  if (code === -2) return `RotSprite works on sprites up to ${Math.sqrt(MAX_SOURCE_PIXELS)} × ${Math.sqrt(MAX_SOURCE_PIXELS)} pixels. Crop the sprite or split the sheet first.`;
  if (code === -3) return "The result would be larger than 4096 × 4096 pixels. Use a smaller scale.";
  if (code === -4) return "The browser ran out of memory. Use a smaller sprite or scale.";
  return "The sprite couldn’t be rotated.";
}

export class RotSpriteEngine {
  private readonly exports: Exports;
  private constructor(exports: Exports) { this.exports = exports; }

  static async fromBytes(bytes: BufferSource): Promise<RotSpriteEngine> {
    const { instance } = await WebAssembly.instantiate(bytes, {});
    const exports = instance.exports as unknown as Exports;
    if (exports.abi_version() !== ABI_VERSION) throw new Error("The rotation engine is out of date. Reload the page.");
    return new RotSpriteEngine(exports);
  }

  /** Copies a sprite in and builds its 8× image; every later `rotate` reuses it. */
  prepare({ width, height, data }: Rgba, tolerance: number): void {
    const e = this.exports;
    const length = width * height * 4;
    const ptr = e.rot_alloc(length);
    if (!ptr) throw new Error(message(-4));
    let code: number;
    try {
      new Uint8Array(e.memory.buffer, ptr, length).set(data.subarray(0, length));
      code = e.rot_prepare(ptr, width, height, Math.max(0, Math.min(255, Math.round(tolerance))));
    } finally { e.rot_free(ptr, length); }
    if (code !== 0) throw new Error(message(code));
  }

  /**
   * The prepared sprite turned `angle` degrees clockwise and enlarged `scale` times.
   * With a cell (in sprite pixels) the sprite is centered in it; otherwise the result fits it.
   */
  rotate(angle: number, scale: number, flags: number, cell?: { width: number; height: number }): Rgba {
    const e = this.exports;
    const code = e.rot_rotate(angle, scale, flags, cell?.width ?? 0, cell?.height ?? 0);
    if (code !== 0) throw new Error(message(code));
    const out = e.output_ptr();
    const header = new DataView(e.memory.buffer, out, 8);
    const width = header.getUint32(0, true), height = header.getUint32(4, true);
    return { width, height, data: new Uint8Array(e.memory.buffer.slice(out + 8, out + 8 + width * height * 4)) };
  }

  reset(): void { this.exports.rot_reset(); }
}

/* ---------------------------------------------------------- Rotation sheets */

export interface SheetPlan {
  /** Cell size in sprite pixels: room for the sprite at any angle. */
  cell: { width: number; height: number };
  columns: number;
  rows: number;
  /** Clockwise angle of each frame, in degrees, as the engine takes it. */
  angles: number[];
}

/** Smallest size at least `min` with the same parity as `like`, so a 0° frame sits on whole pixels. */
const withParity = (min: number, like: number) => (min % 2 === like % 2 ? min : min + 1);

/**
 * Frames for `count` evenly spaced directions starting at `start` degrees. `clockwise`
 * false turns the other way, as math angles and most top-down games count them.
 */
export function planSheet(width: number, height: number, count: number, start: number, clockwise: boolean, columns = Math.min(count, 8)): SheetPlan {
  const diagonal = Math.ceil(Math.hypot(width, height) - 1e-9);
  const cell = { width: withParity(diagonal, width), height: withParity(diagonal, height) };
  const step = 360 / count;
  const angles = Array.from({ length: count }, (_, i) => normalizeAngle((clockwise ? 1 : -1) * (start + i * step)));
  return { cell, columns, rows: Math.ceil(count / columns), angles };
}

/** An angle in (-180, 180], rounded to a thousandth of a degree. */
export function normalizeAngle(angle: number): number {
  let a = ((angle % 360) + 360) % 360;
  if (a > 180) a -= 360;
  return Math.round(a * 1000) / 1000;
}

/** How an angle reads in a file name: 22.5 → "22.5", -45 → "-45". */
export const angleLabel = (angle: number) => String(normalizeAngle(angle));

/** Copies frames into one sheet image, row by row. */
export function composeSheet(frames: readonly Rgba[], columns: number): Rgba {
  const cw = frames[0].width, ch = frames[0].height;
  const rows = Math.ceil(frames.length / columns);
  const width = cw * Math.min(columns, frames.length), height = ch * rows;
  const data = new Uint8Array(width * height * 4);
  frames.forEach((frame, index) => {
    const x0 = (index % columns) * cw, y0 = Math.floor(index / columns) * ch;
    for (let y = 0; y < ch; y++) data.set(frame.data.subarray(y * cw * 4, (y + 1) * cw * 4), ((y0 + y) * width + x0) * 4);
  });
  return { width, height, data };
}

/** Distinct colors, counting every fully transparent pixel as one. */
export function countColors({ data }: Rgba): number {
  const seen = new Set<number>();
  for (let i = 0; i < data.length; i += 4) seen.add(data[i + 3] === 0 ? 0 : (data[i] | (data[i + 1] << 8) | (data[i + 2] << 16) | (data[i + 3] << 24)) >>> 0);
  return seen.size;
}

/** Whether every color of `result` already appears in `source` (transparency aside). */
export function noNewColors(source: Rgba, result: Rgba): boolean {
  const key = (d: Uint8Array, i: number) => (d[i + 3] === 0 ? 0 : (d[i] | (d[i + 1] << 8) | (d[i + 2] << 16) | (d[i + 3] << 24)) >>> 0);
  const palette = new Set<number>([0]);
  for (let i = 0; i < source.data.length; i += 4) palette.add(key(source.data, i));
  for (let i = 0; i < result.data.length; i += 4) if (!palette.has(key(result.data, i))) return false;
  return true;
}

/** Sheet metadata: frame rectangles in output pixels, with each frame's angle. */
export function sheetJson(plan: SheetPlan, scale: number, image: string, clockwise: boolean) {
  const w = plan.cell.width * scale, h = plan.cell.height * scale;
  return {
    image,
    frameWidth: w,
    frameHeight: h,
    columns: plan.columns,
    rows: plan.rows,
    pivot: { x: 0.5, y: 0.5 },
    direction: clockwise ? "clockwise" : "counter-clockwise",
    frames: plan.angles.map((angle, index) => ({ index, angle: clockwise ? angle : normalizeAngle(-angle), x: (index % plan.columns) * w, y: Math.floor(index / plan.columns) * h, w, h })),
  };
}
