/**
 * Thin wrapper over the Rust palette engine (rust/palette-engine). The same
 * code runs in the worker and in Node tests; only how the bytes are loaded
 * differs.
 */

export const ENGINE_ABI = 1;
export const ENGINE_URL = `/tools/palette-reducer/palette-engine.wasm?abi=${ENGINE_ABI}`;

interface Exports extends WebAssembly.Exports {
  memory: WebAssembly.Memory;
  abi_version: () => number;
  pal_alloc: (length: number) => number;
  pal_free: (pointer: number, length: number) => void;
  pal_histogram_begin: (soft: number) => void;
  pal_histogram_add: (pointer: number, pixels: number) => number;
  pal_histogram_build: (maxColors: number, out: number) => number;
  pal_histogram_end: () => void;
  pal_remap: (rgba: number, width: number, height: number, palette: number, colors: number, soft: number, dither: number, pattern: number, strengthMilli: number, out: number) => number;
}

export type DitherMode = "none" | "ordered" | "diffusion";
export interface RemapOptions { soft: boolean; dither: DitherMode; pattern: 2 | 4 | 8; strength: number }
export interface ImageInput { rgba: Uint8Array | Uint8ClampedArray; width: number; height: number }

const DITHER: Record<DitherMode, number> = { none: 0, ordered: 1, diffusion: 2 };

/** Fetches and starts the engine (in a worker or page). */
export async function loadEngine(url = ENGINE_URL): Promise<PaletteEngine> {
  if (typeof WebAssembly === "undefined") throw new Error("This browser does not support WebAssembly. Use a current version of Chrome, Edge, Firefox or Safari.");
  const response = await fetch(url, { credentials: "same-origin" });
  if (!response.ok) throw new Error("The palette engine did not load. Check your connection and try again.");
  return PaletteEngine.fromBytes(await response.arrayBuffer());
}

export class PaletteEngine {
  private readonly kernel: Exports;
  private constructor(kernel: Exports) { this.kernel = kernel; }

  static async fromBytes(bytes: BufferSource): Promise<PaletteEngine> {
    const { instance } = await WebAssembly.instantiate(bytes, {});
    return PaletteEngine.check(instance.exports as Exports);
  }

  static async fromModule(module: WebAssembly.Module): Promise<PaletteEngine> {
    return PaletteEngine.check((await WebAssembly.instantiate(module, {})).exports as Exports);
  }

  private static check(kernel: Exports): PaletteEngine {
    if (typeof kernel.abi_version !== "function" || kernel.abi_version() !== ENGINE_ABI) throw new Error("The palette engine is out of date. Refresh the page to load the current version.");
    return new PaletteEngine(kernel);
  }

  /** Copies bytes into engine memory; the caller frees the returned pointer. */
  private put(bytes: Uint8Array | Uint8ClampedArray): number {
    const pointer = this.kernel.pal_alloc(bytes.length);
    if (!pointer) throw new Error("The palette engine ran out of memory. Try a smaller image.");
    new Uint8Array(this.kernel.memory.buffer, pointer, bytes.length).set(bytes);
    return pointer;
  }

  /**
   * One palette for every image. `maxColors` counts visible colors; a fully
   * transparent entry comes first when any pixel is transparent.
   */
  buildPalette(images: readonly ImageInput[], maxColors: number, soft: boolean): Uint8Array {
    const k = this.kernel;
    k.pal_histogram_begin(soft ? 1 : 0);
    try {
      for (const image of images) {
        const pointer = this.put(image.rgba);
        try { if (k.pal_histogram_add(pointer, image.width * image.height) !== 0) throw new Error("The palette engine could not read an image."); }
        finally { k.pal_free(pointer, image.rgba.length); }
      }
      const out = k.pal_alloc(1024);
      if (!out) throw new Error("The palette engine ran out of memory.");
      try {
        const count = k.pal_histogram_build(Math.max(1, Math.min(256, Math.round(maxColors))), out);
        return new Uint8Array(k.memory.buffer, out, count * 4).slice();
      } finally { k.pal_free(out, 1024); }
    } finally { k.pal_histogram_end(); }
  }

  /** Palette index for every pixel. */
  remap(image: ImageInput, palette: Uint8Array, options: RemapOptions): Uint8Array {
    const k = this.kernel, pixels = image.width * image.height, colors = palette.length / 4;
    if (!colors || colors > 256 || !Number.isInteger(colors)) throw new Error("A palette needs between 1 and 256 colors.");
    const rgba = this.put(image.rgba);
    let pal = 0, out = 0;
    try {
      pal = this.put(palette);
      out = k.pal_alloc(pixels);
      if (!out) throw new Error("The palette engine ran out of memory. Try a smaller image.");
      const status = k.pal_remap(rgba, image.width, image.height, pal, colors, options.soft ? 1 : 0, DITHER[options.dither], options.pattern, Math.round(Math.max(0, Math.min(1, options.strength)) * 1000), out);
      if (status !== 0) throw new Error("The palette engine could not map this image.");
      return new Uint8Array(k.memory.buffer, out, pixels).slice();
    } finally {
      k.pal_free(rgba, image.rgba.length);
      if (pal) k.pal_free(pal, palette.length);
      if (out) k.pal_free(out, pixels);
    }
  }
}
