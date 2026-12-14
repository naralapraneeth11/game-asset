import { GIFEncoder, quantize } from "gifenc";
import { serveJob } from "../game-kit/job";
import { rasterToBitmap } from "../game-kit/pixels";
import { encodeRgbaPng } from "../pbr-texture/png";
import { planPalette, writeGif } from "../sprite-animator/palette";
import { ASE_LIMITS, animations, asepriteJson, drawSheet, godotSpriteFrames, planSheet, scaleImage, type AseInfo, type SheetOptions } from "./aseprite";
import { loadAseEngine, type AseEngine } from "./engine";

export interface ExportOptions {
  name: string;
  sheet: boolean;
  godot: boolean;
  gif: boolean;
  frames: boolean;
  layout: SheetOptions;
  json: "hash" | "array";
  gifScale: number;
}

export interface Exported { name: string; blob: Blob; label: string }

export type AseRequest =
  | { mode: "open"; file: File; visible?: boolean[] }
  | { mode: "export"; file: File; visible: boolean[]; options: ExportOptions };

export type AseResult =
  | { opened: { info: AseInfo; frames: ImageBitmap[] } }
  | { exported: { files: Exported[]; sheet: ImageBitmap | null; sheetSize: [number, number] | null } };

let engine: Promise<AseEngine> | null = null;
const loadEngine = () => (engine ??= loadAseEngine().catch((error: unknown) => { engine = null; throw error; }));

async function open(file: File, visible?: boolean[]) {
  if (!file.size || file.size > ASE_LIMITS.bytes) throw new Error("Choose an Aseprite file up to 64 MB.");
  const aseEngine = await loadEngine();
  let info: AseInfo;
  try { info = aseEngine.open(new Uint8Array(await file.arrayBuffer())); }
  catch (error) { engine = null; throw error; }
  if (info.width * info.height * info.frames.length > ASE_LIMITS.pixels) throw new Error(`This sprite has ${info.frames.length} frames of ${info.width} × ${info.height}, more than the converter can hold at once.`);
  if (visible && visible.length === info.layers.length) aseEngine.setVisible(visible);
  const frames = info.frames.map((_, index) => aseEngine.render(index));
  return { info, frames };
}

/** GIF stores delays in hundredths of a second, and browsers slow anything under 20 ms down. */
const gifDelay = (ms: number) => Math.max(20, Math.round(ms / 10) * 10);

serveJob<AseRequest, AseResult>(async (request, progress) => {
  if (request.mode === "open") {
    progress(0.2, "Reading the sprite");
    const { info, frames } = await open(request.file, request.visible);
    progress(0.7, "Drawing frames");
    const bitmaps = await Promise.all(frames.map((data) => rasterToBitmap({ width: info.width, height: info.height, data })));
    return { result: { opened: { info, frames: bitmaps } }, transfer: bitmaps };
  }

  const { file, visible, options } = request;
  progress(0.05, "Reading the sprite");
  const { info, frames } = await open(file, visible);
  const files: Exported[] = [];
  const name = options.name || "sprite";
  const scale = Math.max(1, Math.round(options.layout.scale));
  let sheetBitmap: ImageBitmap | null = null, sheetSize: [number, number] | null = null;

  if (options.sheet || options.godot) {
    progress(0.2, "Laying out the sheet");
    const plan = planSheet(frames, info.width, info.height, info, options.layout);
    if (Math.max(plan.width, plan.height) > ASE_LIMITS.sheetSide) throw new Error(`The sheet would be ${plan.width} × ${plan.height}, larger than most GPUs load. Use a smaller scale, or the packed layout.`);
    const pixels = drawSheet(frames, info.width, plan, scale);
    const image = `${name}.png`;
    files.push({ name: image, blob: new Blob([encodeRgbaPng(pixels, plan.width, plan.height) as BlobPart], { type: "image/png" }), label: `Sprite sheet · ${plan.width} × ${plan.height}` });
    if (options.sheet) files.push({ name: `${name}.json`, blob: new Blob([asepriteJson(name, image, plan, info, visible, options.json, scale)], { type: "application/json" }), label: `Aseprite JSON (${options.json}) for Phaser, PixiJS and importers` });
    if (options.godot) files.push({ name: `${name}.tres`, blob: new Blob([godotSpriteFrames(image, plan, info, name)], { type: "text/plain" }), label: "Godot 4 SpriteFrames for AnimatedSprite2D" });
    sheetBitmap = await rasterToBitmap({ width: plan.width, height: plan.height, data: pixels });
    sheetSize = [plan.width, plan.height];
  }

  if (options.frames) {
    const digits = String(frames.length - 1).length;
    frames.forEach((data, index) => {
      progress(0.4 + (0.3 * index) / frames.length, "Saving frames");
      const pixels = scaleImage(data, info.width, info.height, scale);
      files.push({ name: `${name}-${String(index).padStart(digits, "0")}.png`, blob: new Blob([encodeRgbaPng(pixels, info.width * scale, info.height * scale) as BlobPart], { type: "image/png" }), label: `Frame ${index} · ${info.frames[index]} ms` });
    });
  }

  if (options.gif) {
    const gifScale = Math.max(1, Math.round(options.gifScale));
    const width = info.width * gifScale, height = info.height * gifScale;
    const scaled = frames.map((data) => new Uint8ClampedArray(scaleImage(data, info.width, info.height, gifScale)));
    const list = animations(info, name);
    list.forEach((animation, index) => {
      progress(0.7 + (0.28 * index) / list.length, `Making ${animation.name}.gif`);
      const used = [...new Set(animation.order)];
      const { plan, index: toIndexed } = planPalette(used.map((frame) => scaled[frame]), 128, (pixels, maxColors) => quantize(pixels, maxColors, { format: "rgb565" }));
      const indexed = new Map(used.map((frame) => [frame, toIndexed(scaled[frame])]));
      // gifenc: 0 loops forever, -1 plays once, n plays n extra times.
      const repeat = animation.repeat === 0 ? 0 : animation.repeat === 1 ? -1 : animation.repeat - 1;
      const bytes = writeGif(GIFEncoder(), animation.order.map((frame) => indexed.get(frame)!), animation.order.map((_, step) => step), width, height, plan, animation.order.map((frame) => gifDelay(info.frames[frame])), repeat);
      const fileName = list.length === 1 && !info.tags.length ? `${name}.gif` : `${name}_${animation.name.replace(/[^A-Za-z0-9._-]+/g, "_")}.gif`;
      files.push({ name: fileName, blob: new Blob([bytes as BlobPart], { type: "image/gif" }), label: `${animation.order.length} frame${animation.order.length === 1 ? "" : "s"} · ${width} × ${height}${plan.exact ? "" : " · colors reduced to 256"}${repeat === 0 ? " · loops" : ""}` });
    });
  }

  if (!files.length) throw new Error("Pick at least one thing to export.");
  return { result: { exported: { files, sheet: sheetBitmap, sheetSize } }, transfer: sheetBitmap ? [sheetBitmap] : [] };
}, "The sprite couldn’t be converted. Try a smaller file.");
