import { serveJob } from "../game-kit/job";
import { makeCanvas, png, readSheet } from "../sprite-utilities/canvas";
import { SEAMLESS_LIMITS, evenLighting, mirrorTile, offsetBlend, seamScore, type SeamlessRequest, type SeamlessResult } from "./seamless";

serveJob<SeamlessRequest, SeamlessResult>(async ({ file, settings }, progress) => {
  progress(0.05, "Reading texture");
  const bitmap = await readSheet(file);
  const canvases: OffscreenCanvas[] = [];
  try {
    // Crop to a centered square, then resize, before any processing.
    const side = Math.min(bitmap.width, bitmap.height);
    const crop = settings.square ? { x: Math.floor((bitmap.width - side) / 2), y: Math.floor((bitmap.height - side) / 2), width: side, height: side } : { x: 0, y: 0, width: bitmap.width, height: bitmap.height };
    const width = settings.square && settings.size ? settings.size : crop.width;
    const height = settings.square && settings.size ? settings.size : crop.height;
    const [canvas, ctx] = makeCanvas(width, height);
    canvases.push(canvas);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bitmap, crop.x, crop.y, crop.width, crop.height, 0, 0, width, height);
    let data: Uint8ClampedArray = ctx.getImageData(0, 0, width, height).data;
    const before = seamScore(data, width, height);

    if (settings.evenLighting) { progress(0.25, "Evening out the lighting"); data = evenLighting(data, width, height, settings.lightingStrength); }
    progress(0.55, settings.method === "mirror" ? "Mirroring" : "Blending the edges");
    let output: { data: Uint8ClampedArray; width: number; height: number } = { data, width, height };
    if (settings.method === "mirror") output = mirrorTile(data, width, height);
    else output.data = offsetBlend(data, width, height, settings.blend);
    if (output.width > SEAMLESS_LIMITS.side || output.height > SEAMLESS_LIMITS.side) throw new Error("The mirrored texture would be over 4096 px. Choose a smaller size first.");

    progress(0.8, "Encoding PNG");
    const [outCanvas, outCtx] = makeCanvas(output.width, output.height);
    canvases.push(outCanvas);
    const image = outCtx.createImageData(output.width, output.height);
    image.data.set(output.data);
    outCtx.putImageData(image, 0, 0);
    const warnings: string[] = [];
    if (settings.method === "mirror") warnings.push("Mirroring doubles the size and makes the texture symmetrical. Blend edges keeps it natural.");
    return { result: { png: await png(outCanvas), width: output.width, height: output.height, before, after: seamScore(output.data, output.width, output.height), warnings } };
  } finally {
    bitmap.close();
    for (const canvas of canvases) canvas.width = canvas.height = 1;
  }
}, "The texture could not be processed. Try a smaller image.");
