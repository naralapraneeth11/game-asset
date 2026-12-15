/// <reference lib="webworker" />
/** Rotates one sprite, or a sheet of directions, with the Rust RotSprite engine, off the main thread. */

import { serveJob } from "../game-kit/job";
import { encodeRgbaPng } from "../pbr-texture/png";
import { FLAG_BEST_OFFSET, FLAG_RESTORE, FLAG_ROTSPRITE, MAX_OUTPUT_PIXELS, RotSpriteEngine, angleLabel, composeSheet, countColors, noNewColors, normalizeAngle, planSheet, sheetJson, type Rgba } from "./rotsprite";

export interface RotateSettings {
  make: "single" | "sheet";
  /** Degrees, clockwise, for a single rotation. */
  angle: number;
  /** Directions in a sheet, its first angle and which way it turns. */
  count: number;
  start: number;
  clockwise: boolean;
  algorithm: "rotsprite" | "nearest";
  scale: number;
  tolerance: number;
  bestOffset: boolean;
  restore: boolean;
}
export interface RotateRequest { sprite: Rgba; stem: string; settings: RotateSettings }
export interface OutputFile { name: string; blob: Blob }
export interface RotateResult {
  width: number;
  height: number;
  /** The rotation or the sheet. */
  image: OutputFile;
  /** Sheets only: every frame, and the frame layout. */
  frames: (OutputFile & { angle: number })[];
  json: OutputFile | null;
  cell: { width: number; height: number } | null;
  colorsIn: number;
  colorsOut: number;
  newColors: boolean;
}

let engine: Promise<RotSpriteEngine> | null = null;
const png = (image: Rgba, name: string): OutputFile => ({ name, blob: new Blob([encodeRgbaPng(image.data, image.width, image.height) as BlobPart], { type: "image/png" }) });

serveJob<RotateRequest, RotateResult>(async ({ sprite, stem, settings }, progress) => {
  progress(0.02, "Loading the rotation engine");
  engine ??= fetch("/tools/pixel-rotator/rotsprite-engine.wasm").then((response) => {
    if (!response.ok) throw new Error("The rotation engine couldn’t load. Check your connection and reload the page.");
    return response.arrayBuffer();
  }).then((bytes) => RotSpriteEngine.fromBytes(bytes));
  const rot = await engine;
  progress(0.08, settings.algorithm === "rotsprite" ? "Enlarging 8× with Scale2x" : "Reading the sprite");
  rot.prepare(sprite, settings.tolerance);
  const flags = settings.algorithm === "rotsprite" ? FLAG_ROTSPRITE | (settings.bestOffset ? FLAG_BEST_OFFSET : 0) | (settings.restore ? FLAG_RESTORE : 0) : 0;
  const scaleTag = settings.scale > 1 ? `@${settings.scale}x` : "";
  const colorsIn = countColors(sprite);
  try {
    if (settings.make === "single") {
      const angle = normalizeAngle(settings.angle);
      const image = rot.rotate(angle, settings.scale, flags);
      return {
        result: { width: image.width, height: image.height, image: png(image, `${stem}_${angleLabel(angle)}deg${scaleTag}.png`), frames: [], json: null, cell: null, colorsIn, colorsOut: countColors(image), newColors: !noNewColors(sprite, image) },
      };
    }
    const plan = planSheet(sprite.width, sprite.height, settings.count, settings.start, settings.clockwise);
    const sheetPixels = plan.cell.width * settings.scale * plan.columns * plan.cell.height * settings.scale * plan.rows;
    if (sheetPixels > MAX_OUTPUT_PIXELS) throw new Error("This sheet would be larger than 4096 × 4096 pixels. Use fewer directions or a smaller scale.");
    const images: Rgba[] = [];
    const frames: RotateResult["frames"] = [];
    let newColors = false;
    for (const [index, angle] of plan.angles.entries()) {
      progress(0.1 + (0.8 * index) / plan.angles.length, `Rotating frame ${index + 1} of ${plan.angles.length}`);
      const image = rot.rotate(angle, settings.scale, flags, plan.cell);
      newColors ||= !noNewColors(sprite, image);
      images.push(image);
      const shown = settings.clockwise ? angle : normalizeAngle(-angle);
      frames.push({ ...png(image, `${stem}_${String(index).padStart(2, "0")}_${angleLabel(shown)}deg${scaleTag}.png`), angle: shown });
    }
    progress(0.92, "Writing the sheet");
    const sheet = composeSheet(images, plan.columns);
    const name = `${stem}_${settings.count}dir${scaleTag}`;
    const json = JSON.stringify(sheetJson(plan, settings.scale, `${name}.png`, settings.clockwise), null, 2);
    return {
      result: {
        width: sheet.width, height: sheet.height, image: png(sheet, `${name}.png`), frames,
        json: { name: `${name}.json`, blob: new Blob([json], { type: "application/json" }) },
        cell: { width: plan.cell.width * settings.scale, height: plan.cell.height * settings.scale },
        colorsIn, colorsOut: countColors(sheet), newColors,
      },
    };
  } finally { rot.reset(); }
}, "The sprite couldn’t be rotated. Reload the page and retry.");
