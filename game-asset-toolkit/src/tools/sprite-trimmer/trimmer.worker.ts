import { serveJob } from "../game-kit/job";
import { makeCanvas, png, readSheet } from "../sprite-utilities/canvas";
import { baseName } from "../sprite-utilities/geometry";
import { hexToRgb } from "../sprite-animator/animation";
import { addOutline, alphaBounds, checkTrimSettings, planSprite, TRIM_LIMITS, unionBounds, type Rect, type TrimRequest, type TrimResult, type TrimmedSprite } from "./trim";

async function pixels(file: File): Promise<{ data: Uint8ClampedArray; width: number; height: number }> {
  const bitmap = await readSheet(file);
  const [canvas, ctx] = makeCanvas(bitmap.width, bitmap.height);
  try {
    ctx.drawImage(bitmap, 0, 0);
    return { data: ctx.getImageData(0, 0, bitmap.width, bitmap.height).data, width: bitmap.width, height: bitmap.height };
  } finally { bitmap.close(); canvas.width = canvas.height = 1; }
}

serveJob<TrimRequest, TrimResult>(async ({ files, settings }, progress) => {
  checkTrimSettings(settings);
  if (!files.length) throw new Error("Add at least one sprite.");
  if (files.length > TRIM_LIMITS.files) throw new Error(`Add up to ${TRIM_LIMITS.files} sprites at a time.`);
  const warnings: string[] = [];
  const skipped: string[] = [];

  // Pass 1, shared mode only: one box that fits every frame keeps animations aligned.
  let shared: Rect | null = null;
  if (settings.trim && settings.mode === "shared") {
    let size: { width: number; height: number } | null = null;
    const boxes: (Rect | null)[] = [];
    for (const [index, file] of files.entries()) {
      const image = await pixels(file);
      if (size && (size.width !== image.width || size.height !== image.height)) {
        throw new Error(`“${file.name}” is ${image.width} × ${image.height} px but the first sprite is ${size.width} × ${size.height} px. “Same box for all” needs frames of one size; choose “Each sprite” instead.`);
      }
      size = { width: image.width, height: image.height };
      boxes.push(alphaBounds(image.data, image.width, image.height, settings.alphaThreshold));
      progress(0.3 * (index + 1) / files.length, `Measuring frame ${index + 1} of ${files.length}`);
    }
    shared = unionBounds(boxes);
    if (!shared) throw new Error("Every sprite is fully transparent, so there is nothing to keep.");
  }

  const start = shared ? 0.3 : 0;
  const color = hexToRgb(settings.outlineColor);
  const names = new Set<string>();
  const sprites: TrimmedSprite[] = [];
  const manifest: unknown[] = [];
  let bytesBefore = 0;

  for (const [index, file] of files.entries()) {
    bytesBefore += file.size;
    const image = await pixels(file);
    const full: Rect = { x: 0, y: 0, width: image.width, height: image.height };
    const crop = !settings.trim ? full : shared ?? alphaBounds(image.data, image.width, image.height, settings.alphaThreshold);
    if (!crop) { skipped.push(file.name); continue; }

    const plan = planSprite(crop, settings);
    const [canvas, ctx] = makeCanvas(plan.width, plan.height);
    try {
      const out = ctx.createImageData(plan.width, plan.height);
      // Copy the kept rows straight across; pixels stay exact.
      for (let y = 0; y < crop.height; y++) {
        const from = ((crop.y + y) * image.width + crop.x) * 4;
        out.data.set(image.data.subarray(from, from + crop.width * 4), ((plan.drawY + y) * plan.width + plan.drawX) * 4);
      }
      if (settings.outline) addOutline(out.data, plan.width, plan.height, settings.outlineWidth, color, settings.outlineCorners, settings.alphaThreshold);
      ctx.putImageData(out, 0, 0);

      let name = `${baseName(file.name)}.png`;
      for (let suffix = 2; names.has(name.toLowerCase()); suffix++) name = `${baseName(file.name)}_${suffix}.png`;
      names.add(name.toLowerCase());
      sprites.push({ name, blob: await png(canvas), width: plan.width, height: plan.height, sourceWidth: image.width, sourceHeight: image.height });
      manifest.push({
        name,
        source: file.name,
        sourceSize: { width: image.width, height: image.height },
        size: { width: plan.width, height: plan.height },
        crop,
        // Draw the output at this position in the original image's coordinates to keep the sprite where it was.
        placement: { x: crop.x - plan.drawX, y: crop.y - plan.drawY },
        trimmed: crop.width !== image.width || crop.height !== image.height,
      });
    } finally { canvas.width = canvas.height = 1; }
    progress(start + (1 - start) * (index + 1) / files.length, `Cleaning sprite ${index + 1} of ${files.length}`);
  }

  if (!sprites.length) throw new Error("Every sprite is fully transparent, so there is nothing to keep.");
  if (skipped.length) warnings.push(`${skipped.length} fully transparent ${skipped.length === 1 ? "sprite was" : "sprites were"} skipped: ${skipped.slice(0, 5).join(", ")}${skipped.length > 5 ? "…" : ""}.`);
  const body = {
    schemaVersion: 1,
    app: "Rabbit Sprite Trimmer",
    settings,
    note: "placement is where each output's top-left corner sits in the original image. Draw the trimmed sprite at original position + placement to keep it in place.",
    sprites: manifest,
  };
  return { result: { sprites, manifest: new Blob([JSON.stringify(body, null, 2)], { type: "application/json" }), skipped, warnings, bytesBefore } };
}, "The sprites could not be processed. Try fewer or smaller images.");
