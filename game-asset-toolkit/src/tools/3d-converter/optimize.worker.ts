import { serveJob } from "../game-kit/job";
import type { OptimizeRequest, OptimizeResult } from "./model";
import { createIO, optimize, type TextureResizer } from "./optimize";

/** Halves in steps before the final resize, which keeps large downscales sharp instead of aliased. */
const resize: TextureResizer = async (image, mime, maxSize, targetMime, quality) => {
  if (typeof OffscreenCanvas === "undefined") return null;
  const bitmap = await createImageBitmap(new Blob([image as BlobPart], { type: mime }), { premultiplyAlpha: "none", colorSpaceConversion: "none" });
  try {
    const scale = Math.min(1, maxSize / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale)), height = Math.max(1, Math.round(bitmap.height * scale));
    let source: CanvasImageSource = bitmap, currentWidth = bitmap.width, currentHeight = bitmap.height;
    while (currentWidth / 2 >= width && currentHeight / 2 >= height && currentWidth / 2 > width) {
      const step = new OffscreenCanvas(Math.round(currentWidth / 2), Math.round(currentHeight / 2));
      const ctx = step.getContext("2d")!;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(source, 0, 0, step.width, step.height);
      source = step; currentWidth = step.width; currentHeight = step.height;
    }
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(source, 0, 0, width, height);
    const blob = await canvas.convertToBlob(targetMime === "image/png" ? { type: targetMime } : { type: targetMime, quality });
    return { image: new Uint8Array(await blob.arrayBuffer()), mime: blob.type || "image/png" };
  } finally { bitmap.close(); }
};

serveJob<OptimizeRequest, OptimizeResult>(async ({ source, settings }, progress) => {
  progress(0.05, "Loading the optimizer");
  const io = await createIO();
  progress(0.2, "Optimizing the model");
  const { glb, before, after, warnings } = await optimize(io, source, settings, resize);
  progress(0.95, "Writing the GLB");
  return { result: { glb: new Blob([glb as BlobPart], { type: "model/gltf-binary" }), before, after, warnings } };
}, "The model could not be optimized. It may be too large or use an unsupported feature.");
