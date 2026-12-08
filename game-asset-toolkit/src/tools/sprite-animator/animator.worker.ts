import { GIFEncoder, quantize } from "gifenc";
import { serveJob } from "../game-kit/job";
import { makeCanvas, readSheet } from "../sprite-utilities/canvas";
import { baseName, splitGrid } from "../sprite-utilities/geometry";
import { checkSettings, frameDelays, hexToRgb, playOrder, repeatField, type AnimatorRequest, type AnimatorResult } from "./animation";
import { planPalette, writeGif } from "./palette";

serveJob<AnimatorRequest, AnimatorResult>(async ({ file, settings }, progress) => {
  progress(0, "Reading sprite sheet");
  const bitmap = await readSheet(file);
  let canvas: OffscreenCanvas | null = null;
  try {
    const grid = splitGrid(bitmap.width, bitmap.height, { ...settings.grid, padding: 0 });
    const order = playOrder(grid.cells.length, settings.reverse, settings.pingPong);
    const warnings = checkSettings(settings, grid.cellWidth, grid.cellHeight, order.length);
    const width = grid.cellWidth * settings.scale, height = grid.cellHeight * settings.scale;

    // Draw each selected cell once; ping-pong reuses frames instead of drawing them twice.
    const [frameCanvas, ctx] = makeCanvas(width, height);
    canvas = frameCanvas;
    const rgba: Uint8ClampedArray[] = [];
    const [r, g, b] = hexToRgb(settings.backgroundColor);
    for (const [index, cell] of grid.cells.entries()) {
      ctx.clearRect(0, 0, width, height);
      if (settings.background === "solid") { ctx.fillStyle = `rgb(${r} ${g} ${b})`; ctx.fillRect(0, 0, width, height); }
      ctx.drawImage(bitmap, cell.x, cell.y, cell.width, cell.height, 0, 0, width, height);
      rgba.push(ctx.getImageData(0, 0, width, height).data);
      progress(0.4 * (index + 1) / grid.cells.length, `Drawing frame ${index + 1} of ${grid.cells.length}`);
    }

    progress(0.45, "Building the color palette");
    const { plan, index } = planPalette(rgba, settings.alphaThreshold, (pixels, maxColors) => quantize(pixels, maxColors, { format: "rgb565" }));
    if (!plan.exact) warnings.push(`The sheet uses more than 255 colors, so the GIF palette was reduced to ${plan.palette.length - (plan.transparent ? 1 : 0)}. Pixel art usually stays exact.`);
    if (plan.transparent && settings.background === "transparent") warnings.push(`GIF transparency is on or off per pixel: pixels below ${Math.round(settings.alphaThreshold / 2.55)}% opacity became transparent and the rest fully opaque.`);
    const indexed = rgba.map((frame, at) => {
      const out = index(frame);
      rgba[at] = new Uint8ClampedArray(0); // release memory as we go
      return out;
    });

    progress(0.7, "Encoding GIF");
    const delays = frameDelays(order.length, settings.fps);
    const bytes = writeGif(GIFEncoder(), indexed, order, width, height, plan, delays, repeatField(settings.loop, settings.plays));
    const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "image/gif" });
    progress(1, "GIF ready");
    return {
      result: {
        blob, name: `${baseName(file.name)}.gif`, width, height, frames: order.length,
        durationMs: delays.reduce((sum, delay) => sum + delay, 0),
        colors: plan.palette.length - (plan.transparent ? 1 : 0), exact: plan.exact, warnings,
      },
    };
  } finally {
    bitmap.close();
    if (canvas) canvas.width = canvas.height = 1;
  }
}, "The GIF could not be created. Try fewer frames or a smaller scale.");
