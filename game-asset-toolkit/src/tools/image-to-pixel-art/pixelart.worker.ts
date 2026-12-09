import { serveJob } from "../game-kit/job";
import { makeCanvas, readSheet } from "../sprite-utilities/canvas";
import { loadEngine } from "../palette-reducer/engine";
import { PIXEL_LIMITS, pixelArt, type PixelArtRequest, type PixelArtResult } from "./pixelart";

serveJob<PixelArtRequest, PixelArtResult>(async ({ file, settings }, progress) => {
  progress(0.05, "Loading the palette engine");
  const engine = await loadEngine();
  progress(0.2, "Reading the image");
  const bitmap = await readSheet(file).catch((error: unknown) => {
    throw new Error(error instanceof Error && /animated/i.test(error.message) ? error.message : "This image could not be read. Use a PNG, JPEG or WebP up to 64 MB.");
  });
  let source: { rgba: Uint8ClampedArray; width: number; height: number };
  try {
    if (bitmap.width * bitmap.height > PIXEL_LIMITS.pixels) throw new Error("This image is larger than 16 megapixels. Resize it first.");
    const [canvas, ctx] = makeCanvas(bitmap.width, bitmap.height);
    try {
      ctx.drawImage(bitmap, 0, 0);
      source = { rgba: ctx.getImageData(0, 0, bitmap.width, bitmap.height).data, width: bitmap.width, height: bitmap.height };
    } finally { canvas.width = canvas.height = 1; }
  } finally { bitmap.close(); }
  progress(0.5, "Making pixel art");
  const out = pixelArt(engine, source, settings);
  return {
    result: {
      small: new Blob([out.small as BlobPart], { type: "image/png" }),
      large: new Blob([out.large as BlobPart], { type: "image/png" }),
      width: out.width, height: out.height, scale: out.scale, palette: out.palette, usage: out.usage, visible: out.visible, warnings: out.warnings,
    },
  };
}, "The pixel art could not be made. Try a smaller image.");
