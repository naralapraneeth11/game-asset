/**
 * Convex collision hulls: the Rust engine's wrapper and its output format.
 * No DOM, so the worker and Node tests share it.
 */

export type HullMode = "decompose" | "single";

export interface HullSettings {
  /** Several hulls from an approximate convex decomposition (V-HACD), or one hull of everything. */
  mode: HullMode;
  maxHulls: number;
  /** Voxels along the longest side for the decomposition. */
  resolution: number;
  /** The dent depth the decomposition stops splitting at, as a share of the longest side. */
  concavity: number;
  /** Points per hull at most. Unity's convex Mesh Collider allows 255 triangles, so 128 points. */
  maxPoints: number;
}

export const HULL_DEFAULTS: HullSettings = { mode: "decompose", maxHulls: 16, resolution: 64, concavity: 0.01, maxPoints: 32 };
export const MAX_POINTS_LIMIT = 128;

export interface Hull {
  /** x, y, z per point, in the model's coordinates. */
  points: Float32Array;
  /** Index triples, wound counterclockwise seen from outside. */
  triangles: Uint32Array;
  volume: number;
  /** How far the point cap moved this hull's surface inward, in model units. */
  cut: number;
}

export interface HullSet {
  hulls: Hull[];
  /** Share of the model's surface inside a hull or within 1 % of its size from one. */
  fit: number;
  /** Hull volume outside the model as a share of the model's volume; null when the mesh is open. */
  excess: number | null;
  /** The deepest cut the point cap made, in model units. */
  cut: number;
  /** Parts the decomposition found before merging down to the hull limit. */
  parts: number;
}

const ABI_VERSION = 1;

interface Exports {
  memory: WebAssembly.Memory;
  abi_version(): number;
  hull_alloc(words: number): number;
  hull_free(ptr: number, words: number): void;
  hulls_compute(positions: number, vertexCount: number, indices: number, triangleCount: number, decompose: number, resolution: number, maxHulls: number, concavity: number, maxPoints: number): number;
  output_ptr(): number;
  output_len(): number;
}

export class HullError extends Error {}

/** Reads the engine's output words (see `hulls_compute` in lib.rs). */
export function decodeHulls(words: Uint32Array): HullSet {
  const floats = new Float32Array(words.buffer, words.byteOffset, words.length);
  const count = words[0];
  const hulls: Hull[] = [];
  let at = 5;
  for (let index = 0; index < count; index++) {
    const points = words[at], triangles = words[at + 1], volume = floats[at + 2], cut = floats[at + 3];
    at += 4;
    hulls.push({ points: floats.slice(at, at + points * 3), triangles: words.slice(at + points * 3, at + points * 3 + triangles * 3), volume, cut });
    at += points * 3 + triangles * 3;
  }
  const excess = floats[2];
  return { hulls, fit: floats[1], excess: Number.isNaN(excess) ? null : excess, cut: floats[3], parts: words[4] };
}

export class HullEngine {
  private readonly exports: Exports;
  private constructor(exports: Exports) { this.exports = exports; }

  static async fromBytes(bytes: BufferSource): Promise<HullEngine> {
    const { instance } = await WebAssembly.instantiate(bytes, {});
    const exports = instance.exports as unknown as Exports;
    if (exports.abi_version() !== ABI_VERSION) throw new HullError("The hull engine is out of date. Reload the page.");
    return new HullEngine(exports);
  }

  /** Hulls for a triangle mesh: `positions` holds x, y, z per vertex and `indices` three per triangle. */
  compute(positions: Float32Array, indices: Uint32Array, settings: HullSettings): HullSet {
    const e = this.exports;
    const words = positions.length + indices.length;
    const ptr = e.hull_alloc(words);
    if (!ptr) throw new HullError("This model is too large to process in the browser.");
    try {
      new Float32Array(e.memory.buffer, ptr, positions.length).set(positions);
      new Uint32Array(e.memory.buffer, ptr + positions.length * 4, indices.length).set(indices);
      const count = e.hulls_compute(
        ptr, positions.length / 3, ptr + positions.length * 4, Math.floor(indices.length / 3),
        settings.mode === "decompose" ? 1 : 0, settings.resolution, settings.maxHulls, settings.concavity, Math.min(settings.maxPoints, MAX_POINTS_LIMIT),
      );
      if (count === -1) throw new HullError("This model has no triangles to wrap. Lines and point clouds can’t become collision hulls.");
      if (count === -2) throw new HullError("This model is flat, so a convex hull would have no volume. Give it some thickness, or use a box collider.");
      if (count < 0) throw new HullError("The hulls couldn’t be computed.");
    } finally { e.hull_free(ptr, words); }
    return decodeHulls(new Uint32Array(e.memory.buffer, e.output_ptr(), e.output_len()));
  }
}

/** Points and triangles across all hulls. */
export function hullTotals(set: HullSet): { points: number; triangles: number } {
  return set.hulls.reduce((sum, hull) => ({ points: sum.points + hull.points.length / 3, triangles: sum.triangles + hull.triangles.length / 3 }), { points: 0, triangles: 0 });
}
