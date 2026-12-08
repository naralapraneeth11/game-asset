/**
 * One global palette for the whole GIF. Pixel art rarely uses more than 255
 * colors, so the common case is lossless: every source color gets its own
 * entry. Only larger palettes fall back to a quantizer. Pure and testable.
 */

/** Reduces RGBA pixels to at most `maxColors` RGB entries (gifenc's quantize in the app). */
export type Quantizer = (rgba: Uint8Array, maxColors: number) => number[][];

export interface PalettePlan {
  /** RGB entries. When `transparent`, entry 0 is the transparent slot. */
  palette: number[][];
  transparent: boolean;
  /** True when every source color is kept exactly. */
  exact: boolean;
  /** Distinct opaque colors found, counted up to 257. */
  sourceColors: number;
}

const SAMPLE_PIXELS = 400_000;
const key = (data: ArrayLike<number>, at: number) => (data[at] << 16) | (data[at + 1] << 8) | data[at + 2];

export function planPalette(frames: readonly Uint8ClampedArray[], threshold: number, quantize: Quantizer): { plan: PalettePlan; index: (frame: Uint8ClampedArray) => Uint8Array } {
  const seen = new Map<number, number>();
  let transparent = false, overflow = false, opaque = 0;
  for (const frame of frames) {
    for (let at = 0; at < frame.length; at += 4) {
      if (frame[at + 3] < threshold) { transparent = true; continue; }
      opaque++;
      if (overflow) continue;
      const color = key(frame, at);
      if (!seen.has(color)) {
        if (seen.size === 256) overflow = true;
        else seen.set(color, seen.size);
      }
    }
  }
  if (!opaque) throw new Error("Every selected frame is fully transparent. Check the grid or lower the transparency threshold.");

  const offset = transparent ? 1 : 0;
  const exact = !overflow && seen.size + offset <= 256;
  const lookup = new Map<number, number>();
  let palette: number[][];

  if (exact) {
    palette = transparent ? [[0, 0, 0]] : [];
    for (const [color, order] of seen) {
      palette.push([(color >> 16) & 255, (color >> 8) & 255, color & 255]);
      lookup.set(color, order + offset);
    }
  } else {
    // Sample opaque pixels evenly across all frames so long animations stay fast.
    const stride = Math.max(1, Math.ceil(opaque / SAMPLE_PIXELS));
    const sample = new Uint8Array(Math.ceil(opaque / stride) * 4);
    let taken = 0, counter = 0;
    for (const frame of frames) {
      for (let at = 0; at < frame.length; at += 4) {
        if (frame[at + 3] < threshold) continue;
        if (counter++ % stride) continue;
        sample[taken++] = frame[at]; sample[taken++] = frame[at + 1]; sample[taken++] = frame[at + 2]; sample[taken++] = 255;
      }
    }
    const reduced = quantize(sample.subarray(0, taken), 256 - offset).map((entry) => [entry[0], entry[1], entry[2]]);
    if (!reduced.length) throw new Error("The colors could not be reduced for GIF. Try a different frame range.");
    palette = transparent ? [[0, 0, 0], ...reduced] : reduced;
  }

  const nearest = (color: number) => {
    let found = lookup.get(color);
    if (found !== undefined) return found;
    const r = (color >> 16) & 255, g = (color >> 8) & 255, b = color & 255;
    let best = Infinity;
    found = offset;
    for (let entry = offset; entry < palette.length; entry++) {
      const [pr, pg, pb] = palette[entry];
      const distance = (pr - r) ** 2 + (pg - g) ** 2 + (pb - b) ** 2;
      if (distance < best) { best = distance; found = entry; if (!distance) break; }
    }
    lookup.set(color, found);
    return found;
  };

  const index = (frame: Uint8ClampedArray) => {
    const out = new Uint8Array(frame.length / 4);
    for (let at = 0, pixel = 0; at < frame.length; at += 4, pixel++) {
      out[pixel] = frame[at + 3] < threshold ? 0 : nearest(key(frame, at));
    }
    return out;
  };

  return { plan: { palette, transparent, exact, sourceColors: overflow ? 257 : seen.size }, index };
}

/** The slice of gifenc's encoder this tool uses; injected so tests can run it in Node. */
export interface GifWriter {
  writeFrame(index: Uint8Array, width: number, height: number, options: { palette?: number[][]; delay: number; transparent: boolean; transparentIndex: number; repeat: number }): void;
  finish(): void;
  bytes(): Uint8Array;
}

/**
 * Writes frames in play order with one global palette. Transparent GIFs use
 * "restore to background" disposal (gifenc sets it), so earlier frames never
 * show through transparent pixels.
 */
export function writeGif(writer: GifWriter, frames: readonly Uint8Array[], order: readonly number[], width: number, height: number, plan: PalettePlan, delays: readonly number[], repeat: number): Uint8Array {
  order.forEach((frame, step) => {
    writer.writeFrame(frames[frame], width, height, { palette: step === 0 ? plan.palette : undefined, delay: delays[step], transparent: plan.transparent, transparentIndex: 0, repeat });
  });
  writer.finish();
  return writer.bytes();
}
