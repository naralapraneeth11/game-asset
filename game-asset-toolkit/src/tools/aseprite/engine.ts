/**
 * Thin wrapper over the Rust Aseprite engine (rust/ase-engine). The same code
 * runs in workers and in Node tests; only how the bytes are loaded differs.
 */

import type { AseInfo } from "./aseprite";

export const ASE_ABI = 1;
export const ASE_ENGINE_URL = `/tools/aseprite/ase-engine.wasm?abi=${ASE_ABI}`;

interface Exports extends WebAssembly.Exports {
  memory: WebAssembly.Memory;
  abi_version: () => number;
  ase_alloc: (length: number) => number;
  ase_free: (pointer: number, length: number) => void;
  ase_open: (bytes: number, length: number) => number;
  ase_set_visible: (mask: number, count: number) => number;
  ase_render: (frame: number, out: number, capacity: number) => number;
  ase_render_layer: (frame: number, layer: number, out: number, capacity: number) => number;
  ase_info: (out: number, capacity: number) => number;
  ase_error: (out: number, capacity: number) => number;
  ase_close: () => void;
}

/** Fetches and starts the engine (in a worker or page). */
export async function loadAseEngine(url = ASE_ENGINE_URL): Promise<AseEngine> {
  if (typeof WebAssembly === "undefined") throw new Error("This browser does not support WebAssembly. Use a current version of Chrome, Edge, Firefox or Safari.");
  const response = await fetch(url, { credentials: "same-origin" });
  if (!response.ok) throw new Error("The Aseprite reader did not load. Check your connection and try again.");
  return AseEngine.fromBytes(await response.arrayBuffer());
}

export class AseEngine {
  private readonly kernel: Exports;
  private info: AseInfo | null = null;
  private constructor(kernel: Exports) { this.kernel = kernel; }

  static async fromBytes(bytes: BufferSource): Promise<AseEngine> {
    const { instance } = await WebAssembly.instantiate(bytes, {});
    const kernel = instance.exports as Exports;
    if (typeof kernel.abi_version !== "function" || kernel.abi_version() !== ASE_ABI) throw new Error("The Aseprite reader is out of date. Refresh the page to load the current version.");
    return new AseEngine(kernel);
  }

  private alloc(length: number): number {
    const pointer = this.kernel.ase_alloc(length);
    if (!pointer) throw new Error("The Aseprite reader ran out of memory. Try a smaller file.");
    return pointer;
  }

  /** Runs a call, turning engine errors (and traps on damaged files) into readable ones. */
  private call(run: () => number): number {
    let code: number;
    try { code = run(); }
    catch (error) {
      if (error instanceof WebAssembly.RuntimeError) throw new Error("This file uses something the reader can’t handle, or it’s damaged.");
      throw error;
    }
    if (code === -1) {
      const out = this.alloc(512);
      try {
        const length = this.kernel.ase_error(out, 512);
        throw new Error(new TextDecoder().decode(new Uint8Array(this.kernel.memory.buffer, out, length)) || "The Aseprite reader failed.");
      } finally { this.kernel.ase_free(out, 512); }
    }
    return code;
  }

  /** Opens a file and returns what's in it. */
  open(bytes: Uint8Array): AseInfo {
    const pointer = this.alloc(bytes.length);
    try {
      new Uint8Array(this.kernel.memory.buffer, pointer, bytes.length).set(bytes);
      this.call(() => this.kernel.ase_open(pointer, bytes.length));
    } finally { this.kernel.ase_free(pointer, bytes.length); }
    this.info = this.describe();
    return this.info;
  }

  private describe(): AseInfo {
    let capacity = 1 << 16;
    for (;;) {
      const out = this.alloc(capacity);
      try {
        const length = this.call(() => this.kernel.ase_info(out, capacity));
        if (length >= 0) return JSON.parse(new TextDecoder().decode(new Uint8Array(this.kernel.memory.buffer, out, length))) as AseInfo;
        capacity = -length;
      } finally { this.kernel.ase_free(out, capacity); }
    }
  }

  /** Shows or hides layers (in file order) for the frames rendered after this. */
  setVisible(visible: readonly boolean[]) {
    const pointer = this.alloc(visible.length);
    try {
      new Uint8Array(this.kernel.memory.buffer, pointer, visible.length).set(visible.map((value) => (value ? 1 : 0)));
      this.call(() => this.kernel.ase_set_visible(pointer, visible.length));
    } finally { this.kernel.ase_free(pointer, visible.length); }
  }

  private image(run: (out: number, capacity: number) => number): Uint8Array {
    if (!this.info) throw new Error("No file is open.");
    const capacity = this.info.width * this.info.height * 4;
    const out = this.alloc(capacity);
    try {
      this.call(() => run(out, capacity));
      return new Uint8Array(this.kernel.memory.buffer, out, capacity).slice();
    } finally { this.kernel.ase_free(out, capacity); }
  }

  /** One frame with every visible layer blended, as RGBA. */
  render(frame: number): Uint8Array { return this.image((out, capacity) => this.kernel.ase_render(frame, out, capacity)); }

  /** One layer of one frame on its own, as RGBA. */
  renderLayer(frame: number, layer: number): Uint8Array { return this.image((out, capacity) => this.kernel.ase_render_layer(frame, layer, out, capacity)); }

  close() { this.kernel.ase_close(); this.info = null; }
}
