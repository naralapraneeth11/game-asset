import { serveJob } from "@/tools/game-kit/job";
import { makeCanvas, png, readSheet } from "./canvas";
import { detectBackground, findSprites, foregroundMask, guessGrid, uniformPlacement, type Background } from "./detect";
import { atlasJson, safeName, type Rect } from "./frames";
import { splitGrid } from "./geometry";
import { FIND_DEFAULTS, SPRITE_LIMITS, type FindSettings, type OutputFile, type SplitOutput, type SplitReply, type SplitRequest } from "./types";

type Progress = (value: number, label: string) => void;
const pad = (value: number) => String(value).padStart(4, "0");

async function pixelsOf(file: File) {
  const bitmap = await readSheet(file);
  const [canvas, context] = makeCanvas(bitmap.width, bitmap.height);
  context.drawImage(bitmap, 0, 0);
  const data = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
  return { bitmap, canvas, context, data, width: bitmap.width, height: bitmap.height };
}

function find(data: Uint8ClampedArray, width: number, height: number, settings: FindSettings): Rect[] {
  const sprites = findSprites(foregroundMask(data, width, height, settings.background, settings.tolerance), width, height, { gap: Math.max(0, settings.gap), minPixels: Math.max(1, settings.minPixels) });
  if (sprites.length > SPRITE_LIMITS.splitFrames) throw new Error(`This finds ${sprites.length} sprites, more than ${SPRITE_LIMITS.splitFrames}. Join nearby parts or ignore bigger specks.`);
  return sprites;
}

/** Makes background-colored pixels transparent in place. */
function clearBackground(data: Uint8ClampedArray, background: Background, tolerance: number) {
  if (background.kind !== "color") return;
  const [r, g, b] = background.color;
  for (let i = 0; i < data.length; i += 4) if (Math.max(Math.abs(data[i] - r), Math.abs(data[i + 1] - g), Math.abs(data[i + 2] - b)) <= tolerance) data[i + 3] = 0;
}

async function split(file: File, output: SplitOutput, progress: Progress) {
  const sheet = await pixelsOf(file);
  try {
    const base = safeName(file.name);
    // Which pixels are sprite, worked out before any background is cleared.
    const mask = foregroundMask(sheet.data, sheet.width, sheet.height, output.background, output.tolerance);
    const keyed = output.removeBackground && output.background.kind === "color";
    if (keyed) { clearBackground(sheet.data, output.background, output.tolerance); sheet.context.putImageData(new ImageData(sheet.data, sheet.width, sheet.height), 0, 0); }
    // Boxes to cut, and for grid mode which cells they were.
    let boxes: Rect[], labels: string[];
    const warnings: string[] = [];
    if (output.mode === "auto") {
      boxes = output.boxes.filter((box) => box.w > 0 && box.h > 0 && box.x >= 0 && box.y >= 0 && box.x + box.w <= sheet.width && box.y + box.h <= sheet.height);
      labels = boxes.map((_, i) => `${base}_${pad(i + 1)}`);
    } else {
      const grid = splitGrid(sheet.width, sheet.height, output.grid);
      const cells = grid.cells.filter((cell) => {
        if (!output.grid.skipTransparent) return true;
        for (let y = cell.y; y < cell.y + cell.height; y++) for (let x = cell.x; x < cell.x + cell.width; x++) if (mask[y * sheet.width + x]) return true;
        return false;
      });
      if (grid.cells.length > cells.length) warnings.push(`${grid.cells.length - cells.length} empty ${grid.cells.length - cells.length === 1 ? "cell was" : "cells were"} skipped; file names keep the cell numbers.`);
      if (grid.unusedRight || grid.unusedBottom) warnings.push(`${grid.unusedRight} px on the right and ${grid.unusedBottom} px at the bottom fall outside whole cells and were left out.`);
      boxes = cells.map((cell) => ({ x: cell.x, y: cell.y, w: cell.width, h: cell.height }));
      labels = cells.map((cell) => `${base}_${pad(cell.index + 1)}`);
    }
    if (!boxes.length) throw new Error(output.mode === "auto" ? "No sprites were found. Check the background setting." : "Every cell is empty. Turn off skipping empty cells or check the grid.");
    const padding = Math.max(0, Math.min(128, Math.round(output.padding)));
    const placement = output.uniform ? uniformPlacement(boxes, output.anchor) : null;
    const files: OutputFile[] = [];
    let bytes = 0;
    const sizes = new Set<string>();
    for (let i = 0; i < boxes.length; i++) {
      const box = boxes[i];
      const w = (placement ? placement.size.w : box.w) + padding * 2, h = (placement ? placement.size.h : box.h) + padding * 2;
      sizes.add(`${w} × ${h}`);
      const [canvas, context] = makeCanvas(w, h);
      const offset = placement ? placement.offsets[i] : { x: 0, y: 0 };
      context.drawImage(sheet.canvas, box.x, box.y, box.w, box.h, padding + offset.x, padding + offset.y, box.w, box.h);
      const blob = await png(canvas);
      bytes += blob.size;
      if (bytes > SPRITE_LIMITS.outputBytes) throw new Error("The sprite PNGs pass 64 MB. Split a smaller part of the sheet.");
      files.push({ name: `${labels[i]}.png`, blob });
      if (i % 8 === 0) progress(0.1 + (0.8 * (i + 1)) / boxes.length, `Cutting sprite ${i + 1} of ${boxes.length}`);
    }
    // The original sheet can be used as it is with an atlas that says where each sprite is.
    const image = keyed ? `${base}-transparent.png` : file.name;
    if (keyed) files.push({ name: image, blob: await png(sheet.canvas) });
    const frames = boxes.map((rect, i) => ({ name: labels[i], rect, duration: 100 }));
    files.push({ name: `${base}-atlas.json`, blob: new Blob([atlasJson(frames, image, { w: sheet.width, h: sheet.height }, base, true)], { type: "application/json" }) });
    files.push({ name: `${base}-sprites.json`, blob: new Blob([JSON.stringify({ source: file.name, size: { w: sheet.width, h: sheet.height }, padding, uniform: placement ? { ...placement.size, anchor: output.anchor } : null, sprites: boxes.map((rect, i) => ({ file: `${labels[i]}.png`, ...rect, ...(placement ? { offset: placement.offsets[i] } : {}) })) }, null, 2)], { type: "application/json" }) });
    const result: SplitReply = { kind: "split", result: { files, count: boxes.length, size: sizes.size === 1 ? [...sizes][0] : "various sizes", warnings } };
    return { result };
  } finally { sheet.bitmap.close(); }
}

serveJob<SplitRequest, SplitReply>(async (request, progress) => {
  progress(0.05, "Reading the sheet");
  if (request.action === "split") return split(request.file, request.output, progress);
  const sheet = await pixelsOf(request.file);
  try {
    if (request.action === "find") return { result: { kind: "sprites", sprites: find(sheet.data, sheet.width, sheet.height, request.settings) } };
    const background = detectBackground(sheet.data, sheet.width, sheet.height);
    const mask = foregroundMask(sheet.data, sheet.width, sheet.height, background, FIND_DEFAULTS.tolerance);
    let sprites: Rect[] = [];
    try { sprites = find(sheet.data, sheet.width, sheet.height, { background, ...FIND_DEFAULTS }); } catch { sprites = []; }
    const scale = Math.min(1, 2048 / Math.max(sheet.width, sheet.height));
    const preview = await createImageBitmap(sheet.canvas, { resizeWidth: Math.max(1, Math.round(sheet.width * scale)), resizeHeight: Math.max(1, Math.round(sheet.height * scale)), resizeQuality: scale < 1 ? "medium" : "pixelated" });
    const reply: SplitReply = { kind: "info", info: { width: sheet.width, height: sheet.height, preview, background, guess: guessGrid(mask, sheet.width, sheet.height), sprites } };
    return { result: reply, transfer: [preview] };
  } finally { sheet.bitmap.close(); }
}, "This sheet could not be read. Try a standard PNG.");
