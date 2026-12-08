/**
 * Making textures tile. Pure functions on RGBA arrays, so the tests run them
 * in Node.
 *
 * The blend method works in two passes. Horizontally: blend the image with a
 * copy shifted by half its width, using the original in the middle and the
 * shifted copy at the edges. The shifted copy is continuous across the left
 * and right edges, and its own seam sits in the middle where the original
 * covers it. Then the same vertically. Doing one axis at a time avoids the
 * seam fragments a single 2D mask leaves near the edges.
 */

export type SeamlessMethod = "blend" | "mirror";

export interface SeamlessSettings {
  method: SeamlessMethod;
  /** Blend band as a fraction of the size, 0.05–0.45. */
  blend: number;
  /** Flatten large lighting changes (vignetting, a shadow on one side) before tiling. */
  evenLighting: boolean;
  /** 0–1: how strongly to flatten. */
  lightingStrength: number;
  square: boolean;
  /** 0 keeps the size; otherwise a square output side in pixels. */
  size: 0 | 256 | 512 | 1024 | 2048;
}

export const SEAMLESS_DEFAULTS: SeamlessSettings = { method: "blend", blend: 0.25, evenLighting: false, lightingStrength: 0.8, square: true, size: 0 };
export const SEAMLESS_LIMITS = { side: 4096, pixels: 16 * 1024 * 1024 } as const;

const smoothstep = (t: number) => t * t * (3 - 2 * t);

/** Weight of the original at distance `d` from the nearest edge, for a band `band` wide. */
const weight = (d: number, band: number) => smoothstep(Math.max(0, Math.min(1, d / band)));

function blendAxis(source: Uint8ClampedArray, width: number, height: number, band: number, horizontal: boolean): Uint8ClampedArray {
  const out = new Uint8ClampedArray(source.length);
  const half = horizontal ? Math.floor(width / 2) : Math.floor(height / 2);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const along = horizontal ? x : y, size = horizontal ? width : height;
      const m = weight(Math.min(along, size - 1 - along), band);
      const sx = horizontal ? (x + half) % width : x;
      const sy = horizontal ? y : (y + half) % height;
      const at = (y * width + x) * 4, shifted = (sy * width + sx) * 4;
      for (let channel = 0; channel < 4; channel++) out[at + channel] = source[at + channel] * m + source[shifted + channel] * (1 - m);
    }
  }
  return out;
}

export function offsetBlend(source: Uint8ClampedArray, width: number, height: number, blend: number): Uint8ClampedArray {
  if (!(blend >= 0.05 && blend <= 0.45)) throw new Error("The blend width must be between 5% and 45%.");
  const horizontal = blendAxis(source, width, height, Math.max(1, blend * width), true);
  return blendAxis(horizontal, width, height, Math.max(1, blend * height), false);
}

/** 2 × 2 mirrored copies: always seamless, but visibly symmetrical. */
export function mirrorTile(source: Uint8ClampedArray, width: number, height: number): { data: Uint8ClampedArray; width: number; height: number } {
  const outWidth = width * 2, outHeight = height * 2;
  const out = new Uint8ClampedArray(outWidth * outHeight * 4);
  for (let y = 0; y < outHeight; y++) {
    const sy = y < height ? y : outHeight - 1 - y;
    for (let x = 0; x < outWidth; x++) {
      const sx = x < width ? x : outWidth - 1 - x;
      out.set(source.subarray((sy * width + sx) * 4, (sy * width + sx) * 4 + 4), (y * outWidth + x) * 4);
    }
  }
  return { data: out, width: outWidth, height: outHeight };
}

/**
 * Large box blur that repeats edge pixels. The source does not tile yet, so
 * wrapping would mix the far side into each edge and misjudge its lighting.
 */
function edgeBlur(values: Float32Array, width: number, height: number, radius: number): Float32Array {
  let current = values.slice(), next = new Float32Array(values.length);
  const span = radius * 2 + 1;
  const cx = (x: number) => Math.max(0, Math.min(width - 1, x)), cy = (y: number) => Math.max(0, Math.min(height - 1, y));
  for (let pass = 0; pass < 3; pass++) {
    for (let y = 0; y < height; y++) {
      let sum = 0;
      for (let k = -radius; k <= radius; k++) sum += current[y * width + cx(k)];
      for (let x = 0; x < width; x++) {
        next[y * width + x] = sum / span;
        sum += current[y * width + cx(x + radius + 1)] - current[y * width + cx(x - radius)];
      }
    }
    [current, next] = [next, current];
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let k = -radius; k <= radius; k++) sum += current[cy(k) * width + x];
      for (let y = 0; y < height; y++) {
        next[y * width + x] = sum / span;
        sum += current[cy(y + radius + 1) * width + x] - current[cy(y - radius) * width + x];
      }
    }
    [current, next] = [next, current];
  }
  return current;
}

/**
 * Divides out the large-scale brightness of each channel (a heavily blurred
 * copy) so one side is no longer darker than the other. Fine detail stays.
 */
export function evenLighting(source: Uint8ClampedArray, width: number, height: number, strength: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(source);
  const radius = Math.max(2, Math.round(Math.min(width, height) / 8));
  for (let channel = 0; channel < 3; channel++) {
    const values = new Float32Array(width * height);
    let mean = 0;
    for (let pixel = 0; pixel < values.length; pixel++) { values[pixel] = source[pixel * 4 + channel]; mean += values[pixel]; }
    mean /= values.length;
    const blurred = edgeBlur(values, width, height, radius);
    for (let pixel = 0; pixel < values.length; pixel++) {
      const ratio = mean / Math.max(1, blurred[pixel]);
      out[pixel * 4 + channel] = values[pixel] * (1 + (ratio - 1) * strength);
    }
  }
  return out;
}

/**
 * How visible the wrap-around seam is: the mean color jump across the left/right
 * and top/bottom edges divided by the mean jump between neighboring pixels
 * inside. About 1 means seamless; much more than 1 means a visible seam.
 */
export function seamScore(data: Uint8ClampedArray, width: number, height: number): number {
  const diff = (a: number, b: number) => Math.abs(data[a] - data[b]) + Math.abs(data[a + 1] - data[b + 1]) + Math.abs(data[a + 2] - data[b + 2]);
  let edge = 0, edges = 0, inner = 0, inners = 0;
  for (let y = 0; y < height; y++) {
    edge += diff((y * width + width - 1) * 4, y * width * 4); edges++;
    for (let x = 1; x < width; x++) { inner += diff((y * width + x - 1) * 4, (y * width + x) * 4); inners++; }
  }
  for (let x = 0; x < width; x++) {
    edge += diff(((height - 1) * width + x) * 4, x * 4); edges++;
    for (let y = 1; y < height; y++) { inner += diff(((y - 1) * width + x) * 4, (y * width + x) * 4); inners++; }
  }
  return edge / edges / Math.max(1e-6, inner / inners);
}

export interface SeamlessRequest { file: File; settings: SeamlessSettings }
export interface SeamlessResult { png: Blob; width: number; height: number; before: number; after: number; warnings: string[] }
