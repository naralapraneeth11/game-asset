/// <reference lib="webworker" />
/** Decodes sprites and traces their collision shapes, off the main thread. */

import { serveJob } from "../game-kit/job";
import { trace, type ShapeKind, type TraceSettings, type Traced } from "./shapes";

export interface TraceRequest { sprites: { id: string; file: Blob; shape: ShapeKind }[]; settings: Omit<TraceSettings, "shape"> }
export type TraceResult = { id: string; traced?: Traced; error?: string }[];

const MAX_PIXELS = 8192 * 8192;

async function pixels(file: Blob): Promise<{ width: number; height: number; data: Uint8ClampedArray }> {
  let bitmap: ImageBitmap;
  try { bitmap = await createImageBitmap(file, { premultiplyAlpha: "none", colorSpaceConversion: "none" }); }
  catch { throw new Error("This image couldn’t be decoded. Use PNG, WebP or GIF."); }
  try {
    if (bitmap.width * bitmap.height > MAX_PIXELS) throw new Error("This image is larger than 8192 × 8192.");
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext("2d", { willReadFrequently: true })!;
    context.drawImage(bitmap, 0, 0);
    return { width: bitmap.width, height: bitmap.height, data: context.getImageData(0, 0, bitmap.width, bitmap.height).data };
  } finally { bitmap.close(); }
}

serveJob<TraceRequest, TraceResult>(async ({ sprites, settings }, progress) => {
  const result: TraceResult = [];
  for (let index = 0; index < sprites.length; index++) {
    const { id, file, shape } = sprites[index];
    progress(index / sprites.length, sprites.length > 1 ? `Tracing ${index + 1} of ${sprites.length}` : "Tracing");
    try {
      const { width, height, data } = await pixels(file);
      result.push({ id, traced: trace(data, width, height, { ...settings, shape }) });
    } catch (error) {
      result.push({ id, error: error instanceof Error ? error.message : "This image couldn’t be traced." });
    }
  }
  return { result };
}, "The shapes couldn’t be traced. Reload the page and retry.");
