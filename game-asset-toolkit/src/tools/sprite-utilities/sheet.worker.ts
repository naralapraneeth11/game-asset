import { serveJob } from "@/tools/game-kit/job";
import { makeCanvas, png } from "./canvas";
import { atlasJson, contentBounds, godotSpriteFrames, keptDurations, safeName, sheetLayout, type Rect, type SheetFrame } from "./frames";
import { openSource, type FrameSource } from "./sources";
import { SPRITE_LIMITS, type OutputFile, type SheetReply, type SheetRequest } from "./types";

type Progress = (value: number, label: string) => void;
const pad = (value: number) => String(value).padStart(4, "0");

/** Reads every frame once: timing, content boxes and small copies for the strip and preview. */
async function inspect(source: FrameSource, progress: Progress) {
  const durations: number[] = [], bounds: (Rect | null)[] = [], previews: ImageBitmap[] = [], previewFrames: number[] = [];
  const scale = Math.min(1, 320 / Math.max(source.width, source.height));
  const width = Math.max(1, Math.round(source.width * scale)), height = Math.max(1, Math.round(source.height * scale));
  const room = Math.max(1, Math.min(600, Math.floor(SPRITE_LIMITS.previewPixels / (width * height))));
  const step = Math.max(1, Math.ceil(source.count / room));
  await source.frames(async (index, canvas, duration) => {
    durations.push(duration);
    const context = canvas.getContext("2d") as OffscreenCanvasRenderingContext2D;
    bounds.push(contentBounds(context.getImageData(0, 0, source.width, source.height).data, source.width, source.height));
    if (index % step === 0) {
      previews.push(await createImageBitmap(canvas, { resizeWidth: width, resizeHeight: height, resizeQuality: scale < 1 ? "medium" : "pixelated" }));
      previewFrames.push(index);
    }
    if (index % 4 === 0) progress(0.05 + (0.9 * (index + 1)) / source.count, `Reading frame ${index + 1} of ${source.count}`);
  });
  const reply: SheetReply = {
    kind: "info",
    info: { kind: source.kind, width: source.width, height: source.height, durations, loop: source.loop, hasBackground: !!source.background, videoDuration: source.videoDuration, bounds, previews, previewFrames, warnings: source.warnings },
  };
  return { result: reply, transfer: previews };
}

async function exportSheet(source: FrameSource, request: Extract<SheetRequest, { action: "export" }>, progress: Progress) {
  const options = request.options;
  const kept = [...new Set(options.kept)].filter((index) => index >= 0 && index < source.count).sort((a, b) => a - b);
  if (!kept.length) throw new Error("Keep at least one frame.");
  if (kept.length > SPRITE_LIMITS.gifFrames) throw new Error(`A sheet holds up to ${SPRITE_LIMITS.gifFrames} frames. Keep fewer, such as every 2nd frame.`);
  if (!(options.scale >= 0.1 && options.scale <= 8)) throw new Error("Choose a scale between 10% and 800%.");
  const region = options.crop ?? { x: 0, y: 0, w: source.width, h: source.height };
  const cell = { w: Math.max(1, Math.round(region.w * options.scale)), h: Math.max(1, Math.round(region.h * options.scale)) };
  const padding = Math.max(0, Math.min(64, Math.round(options.padding)));
  const layout = sheetLayout(kept.length, cell, Math.max(0, Math.round(options.columns)), padding);
  if (layout.width > SPRITE_LIMITS.canvasSide || layout.height > SPRITE_LIMITS.canvasSide || layout.width * layout.height > SPRITE_LIMITS.atlasPixels) {
    throw new Error(`The sheet would be ${layout.width} × ${layout.height} pixels, more than browsers can make (8192 per side, 16 megapixels). Lower the scale, keep fewer frames or change the columns.`);
  }
  const [atlas, atlasContext] = makeCanvas(layout.width, layout.height);
  // Nearest-neighbor keeps pixel art crisp when enlarging; smoothing reads better when shrinking.
  atlasContext.imageSmoothingEnabled = options.scale < 1;
  const single = options.frames ? makeCanvas(cell.w, cell.h) : null;
  if (single) single[1].imageSmoothingEnabled = options.scale < 1;
  const name = safeName(options.name), slots = new Map(kept.map((frame, slot) => [frame, slot]));
  const durations: number[] = [], files: OutputFile[] = [];
  let bytes = 0;
  await source.frames(async (index, canvas, duration) => {
    durations[index] = duration;
    const slot = slots.get(index);
    if (slot !== undefined) {
      const rect = layout.cells[slot];
      atlasContext.drawImage(canvas, region.x, region.y, region.w, region.h, rect.x, rect.y, rect.w, rect.h);
      if (single) {
        single[1].clearRect(0, 0, cell.w, cell.h);
        single[1].drawImage(canvas, region.x, region.y, region.w, region.h, 0, 0, cell.w, cell.h);
        const blob = await png(single[0]);
        bytes += blob.size;
        if (bytes > SPRITE_LIMITS.outputBytes) throw new Error("The frame PNGs pass 64 MB. Turn off separate frames or lower the scale.");
        files.push({ name: `frames/${name}_${pad(slot + 1)}.png`, blob });
      }
    }
    if (index % 4 === 0) progress((0.85 * (index + 1)) / source.count, `Placing frame ${index + 1} of ${source.count}`);
  }, { gifBackground: options.gifBackground });
  progress(0.9, "Saving the sheet");
  const holds = keptDurations(durations, kept);
  const frames: SheetFrame[] = kept.map((_, slot) => ({ name: `${name}_${pad(slot + 1)}`, rect: layout.cells[slot], duration: holds[slot] }));
  const sheet = await png(atlas);
  const image = `${name}.png`;
  files.unshift(
    { name: image, blob: sheet },
    { name: `${name}.json`, blob: new Blob([atlasJson(frames, image, { w: layout.width, h: layout.height }, name, options.loop)], { type: "application/json" }) },
    { name: `${name}.tres`, blob: new Blob([godotSpriteFrames(frames, image, name, options.loop)], { type: "text/plain" }) },
  );
  const reply: SheetReply = { kind: "sheet", result: { files, sheet, width: layout.width, height: layout.height, cell, frames: kept.length, duration: holds.reduce((sum, value) => sum + value, 0), warnings: [] } };
  return { result: reply };
}

serveJob<SheetRequest, SheetReply>(async (request, progress) => {
  progress(0.02, "Opening the file");
  const source = await openSource(request.file, request.video);
  try {
    return request.action === "inspect" ? await inspect(source, progress) : await exportSheet(source, request, progress);
  } finally { source.close(); }
}, "This animation could not be read. Try a smaller or standard GIF.");
