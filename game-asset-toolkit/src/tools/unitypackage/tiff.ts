/**
 * TIFF textures through the Rust engine (`rust/tiff-engine`), decoded to
 * 8-bit RGBA. No DOM, so workers and Node tests share it.
 */

const ABI_VERSION = 1;

interface Exports {
  memory: WebAssembly.Memory;
  abi_version(): number;
  tiff_alloc(len: number): number;
  tiff_free(ptr: number, len: number): void;
  tiff_decode(ptr: number, len: number): number;
  output_ptr(): number;
}

export class TiffEngine {
  private readonly exports: Exports;
  private constructor(exports: Exports) { this.exports = exports; }

  static async fromBytes(bytes: BufferSource): Promise<TiffEngine> {
    const { instance } = await WebAssembly.instantiate(bytes, {});
    const exports = instance.exports as unknown as Exports;
    if (exports.abi_version() !== ABI_VERSION) throw new Error("The TIFF decoder is out of date. Reload the page.");
    return new TiffEngine(exports);
  }

  decode(bytes: Uint8Array): { width: number; height: number; rgba: Uint8ClampedArray } {
    const e = this.exports;
    const ptr = e.tiff_alloc(bytes.length);
    if (!ptr) throw new Error("This TIFF is too large to open.");
    let code: number;
    try {
      new Uint8Array(e.memory.buffer, ptr, bytes.length).set(bytes);
      code = e.tiff_decode(ptr, bytes.length);
    } finally { e.tiff_free(ptr, bytes.length); }
    if (code === -2) throw new Error("This TIFF uses a color format the decoder can’t convert (such as YCbCr).");
    if (code === -3) throw new Error("This TIFF is larger than 16384 pixels on a side.");
    if (code !== 0) throw new Error("This TIFF couldn’t be read. It may be damaged.");
    const out = e.output_ptr();
    const header = new DataView(e.memory.buffer, out, 8);
    const width = header.getUint32(0, true), height = header.getUint32(4, true);
    return { width, height, rgba: new Uint8ClampedArray(e.memory.buffer.slice(out + 8, out + 8 + width * height * 4)) };
  }
}
