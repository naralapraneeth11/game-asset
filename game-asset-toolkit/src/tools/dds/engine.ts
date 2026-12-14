/**
 * Thin wrapper over the Rust DDS engine (rust/dds-engine). The same code runs
 * in workers and in Node tests; only how the bytes are loaded differs.
 */

export const DDS_ABI = 1;
export const DDS_ENGINE_URL = `/tools/dds/dds-engine.wasm?abi=${DDS_ABI}`;

/** The formats the converter writes. */
export type DdsFormat = "bc1" | "bc2" | "bc3" | "bc4" | "bc5" | "bc7" | "rgba8" | "bgra8" | "r8" | "rg8";
export const FORMAT_CODES: Record<DdsFormat, number> = { bc1: 1, bc2: 2, bc3: 3, bc4: 4, bc5: 5, bc7: 7, rgba8: 20, bgra8: 21, r8: 22, rg8: 23 };
export type MipMode = "color" | "data" | "normal";
export type DdsKind = "texture" | "cube" | "volume" | "array" | "cube-array" | "partial-cube";
const KINDS: DdsKind[] = ["texture", "cube", "volume", "array", "cube-array", "partial-cube"];

export interface DdsInfo {
  width: number;
  height: number;
  depth: number;
  mips: number;
  /** 2D surfaces per mip level: array entries, cube faces or depth slices. */
  layers: number;
  kind: DdsKind;
  dx10: boolean;
  srgb: boolean;
  dataStart: number;
  /** The stored format, such as "BC7_UNORM_SRGB" or "DXT5 (BC3_UNORM)". */
  format: string;
  /** Floating-point formats (BC6H, half and full float), clipped to 0–1 when shown. */
  hdr: boolean;
  alpha: boolean;
}

export interface MipOptions { mode: MipMode; straightAlpha: boolean; coverageCutoff: number; wrap: boolean }
export interface HeaderOptions { cube?: boolean; srgb?: boolean; legacy?: boolean }

interface Exports extends WebAssembly.Exports {
  memory: WebAssembly.Memory;
  abi_version: () => number;
  dds_alloc: (length: number) => number;
  dds_free: (pointer: number, length: number) => void;
  dds_surface_size: (code: number, width: number, height: number) => number;
  dds_encode: (rgba: number, width: number, height: number, code: number, quality: number, perceptual: number, out: number, capacity: number) => bigint;
  dds_header: (code: number, width: number, height: number, mips: number, cube: number, srgb: number, legacy: number, out: number, capacity: number) => number;
  dds_mipmaps: (rgba: number, width: number, height: number, mode: number, straight: number, cutoffMilli: number, wrap: number, out: number, capacity: number) => number;
  dds_info: (bytes: number, length: number, out: number, name: number) => number;
  dds_decode: (bytes: number, length: number, layer: number, mip: number, out: number, capacity: number) => number;
}

const ERRORS: Record<number, string> = {
  [-1]: "The DDS engine was given something it can’t use.",
  [-2]: "This isn’t a DDS file.",
  [-3]: "This DDS file uses a format the converter can’t read yet.",
  [-4]: "That surface isn’t in this file.",
  [-5]: "The DDS engine needed more room than it was given.",
  [-6]: "The DDS file couldn’t be read. It may be cut short or damaged.",
  [-7]: "This format needs the DX10 header; legacy headers only cover BC1–BC5 and plain RGBA.",
};

export class DdsError extends Error {
  readonly code: number;
  constructor(code: number) { super(ERRORS[code] ?? "The DDS engine failed."); this.code = code; }
}

/** Fetches and starts the engine (in a worker or page). */
export async function loadDdsEngine(url = DDS_ENGINE_URL): Promise<DdsEngine> {
  if (typeof WebAssembly === "undefined") throw new Error("This browser does not support WebAssembly. Use a current version of Chrome, Edge, Firefox or Safari.");
  const response = await fetch(url, { credentials: "same-origin" });
  if (!response.ok) throw new Error("The DDS engine did not load. Check your connection and try again.");
  return DdsEngine.fromBytes(await response.arrayBuffer());
}

/** Number of mip levels down to 1 × 1. */
export const mipCount = (width: number, height: number) => Math.floor(Math.log2(Math.max(width, height))) + 1;
export const mipSize = (width: number, height: number, level: number) => [Math.max(1, width >> level), Math.max(1, height >> level)] as const;

export class DdsEngine {
  private readonly kernel: Exports;
  private constructor(kernel: Exports) { this.kernel = kernel; }

  static async fromBytes(bytes: BufferSource): Promise<DdsEngine> {
    const { instance } = await WebAssembly.instantiate(bytes, {});
    return DdsEngine.check(instance.exports as Exports);
  }

  static async fromModule(module: WebAssembly.Module): Promise<DdsEngine> {
    return DdsEngine.check((await WebAssembly.instantiate(module, {})).exports as Exports);
  }

  private static check(kernel: Exports): DdsEngine {
    if (typeof kernel.abi_version !== "function" || kernel.abi_version() !== DDS_ABI) throw new Error("The DDS engine is out of date. Refresh the page to load the current version.");
    return new DdsEngine(kernel);
  }

  private alloc(length: number): number {
    const pointer = this.kernel.dds_alloc(length);
    if (!pointer) throw new Error("The DDS engine ran out of memory. Try a smaller texture.");
    return pointer;
  }

  /** Runs `run` with `bytes` copied into engine memory, then frees them. */
  private with<T>(bytes: Uint8Array | Uint8ClampedArray, run: (pointer: number) => T): T {
    const pointer = this.alloc(bytes.length);
    try {
      new Uint8Array(this.kernel.memory.buffer, pointer, bytes.length).set(bytes);
      return run(pointer);
    } finally { this.kernel.dds_free(pointer, bytes.length); }
  }

  surfaceSize(format: DdsFormat, width: number, height: number): number {
    const size = this.kernel.dds_surface_size(FORMAT_CODES[format], width, height);
    if (size < 0) throw new DdsError(-1);
    return size;
  }

  /** Block-compresses one surface or strip of rows. */
  encode(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number, format: DdsFormat, quality: number, perceptual: boolean): Uint8Array {
    const capacity = this.surfaceSize(format, width, height);
    return this.with(rgba, (source) => {
      const target = this.alloc(capacity);
      try {
        const written = Number(this.kernel.dds_encode(source, width, height, FORMAT_CODES[format], quality, perceptual ? 1 : 0, target, capacity));
        if (written < 0) throw new DdsError(written);
        return new Uint8Array(this.kernel.memory.buffer, target, written).slice();
      } finally { this.kernel.dds_free(target, capacity); }
    });
  }

  header(format: DdsFormat, width: number, height: number, mips: number, options: HeaderOptions = {}): Uint8Array {
    const capacity = 256;
    const target = this.alloc(capacity);
    try {
      const length = this.kernel.dds_header(FORMAT_CODES[format], width, height, mips, options.cube ? 1 : 0, options.srgb ? 1 : 0, options.legacy ? 1 : 0, target, capacity);
      if (length < 0) throw new DdsError(length);
      return new Uint8Array(this.kernel.memory.buffer, target, length).slice();
    } finally { this.kernel.dds_free(target, capacity); }
  }

  /** Every mip level after the first, as 8-bit RGBA. */
  mipmaps(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number, options: MipOptions): Uint8Array[] {
    const sizes: [number, number][] = [];
    for (let level = 1; level < mipCount(width, height); level++) sizes.push([...mipSize(width, height, level)] as [number, number]);
    const total = sizes.reduce((sum, [w, h]) => sum + w * h * 4, 0);
    if (!total) return [];
    return this.with(rgba, (source) => {
      const target = this.alloc(total);
      try {
        const levels = this.kernel.dds_mipmaps(source, width, height, { color: 0, data: 1, normal: 2 }[options.mode], options.straightAlpha ? 1 : 0, Math.round(options.coverageCutoff * 1000), options.wrap ? 1 : 0, target, total);
        if (levels < 0) throw new DdsError(levels);
        const out: Uint8Array[] = [];
        let at = target;
        for (const [w, h] of sizes.slice(0, levels)) { out.push(new Uint8Array(this.kernel.memory.buffer, at, w * h * 4).slice()); at += w * h * 4; }
        return out;
      } finally { this.kernel.dds_free(target, total); }
    });
  }

  /** Opens a DDS file for reading; call `close` when done. */
  open(bytes: Uint8Array): DdsFile {
    const pointer = this.alloc(bytes.length);
    new Uint8Array(this.kernel.memory.buffer, pointer, bytes.length).set(bytes);
    const numbers = this.alloc(48), name = this.alloc(64);
    try {
      const code = this.kernel.dds_info(pointer, bytes.length, numbers, name);
      if (code < 0) throw new DdsError(code);
      const n = new Uint32Array(this.kernel.memory.buffer, numbers, 12).slice();
      const format = new TextDecoder().decode(new Uint8Array(this.kernel.memory.buffer, name, n[9]));
      const info: DdsInfo = { width: n[0], height: n[1], depth: n[2], mips: n[3], layers: n[4], kind: KINDS[n[5]] ?? "texture", dx10: !!n[6], srgb: !!n[7], dataStart: n[8], format, hdr: !!n[10], alpha: !!n[11] };
      return new DdsFile(this.kernel, pointer, bytes.length, info);
    } catch (error) { this.kernel.dds_free(pointer, bytes.length); throw error; }
    finally { this.kernel.dds_free(numbers, 48); this.kernel.dds_free(name, 64); }
  }
}

export class DdsFile {
  private closed = false;
  private readonly kernel: Exports;
  private readonly pointer: number;
  private readonly length: number;
  readonly info: DdsInfo;
  constructor(kernel: Exports, pointer: number, length: number, info: DdsInfo) {
    this.kernel = kernel;
    this.pointer = pointer;
    this.length = length;
    this.info = info;
  }

  /** Decodes one surface (array entry, cube face or depth slice) of one mip level to 8-bit RGBA. */
  decode(layer: number, mip: number): { width: number; height: number; data: Uint8Array } {
    if (this.closed) throw new Error("The DDS file was closed.");
    const [width, height] = mipSize(this.info.width, this.info.height, mip);
    const capacity = width * height * 4;
    const target = this.kernel.dds_alloc(capacity);
    if (!target) throw new Error("The DDS engine ran out of memory. Try a smaller texture.");
    try {
      const code = this.kernel.dds_decode(this.pointer, this.length, layer, mip, target, capacity);
      if (code < 0) throw new DdsError(code);
      return { width, height, data: new Uint8Array(this.kernel.memory.buffer, target, capacity).slice() };
    } finally { this.kernel.dds_free(target, capacity); }
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.kernel.dds_free(this.pointer, this.length);
  }
}
