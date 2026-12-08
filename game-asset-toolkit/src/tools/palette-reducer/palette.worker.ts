import { serveJob } from "../game-kit/job";
import { makeCanvas, readSheet } from "../sprite-utilities/canvas";
import { baseName } from "../sprite-utilities/geometry";
import { ENGINE_URL, PaletteEngine, type ImageInput } from "./engine";
import { PALETTE_LIMITS, encodeIndexedPng, paletteBytes, pixelate, presetById, scaleIndices, usage, type PaletteOutput, type PaletteRequest, type PaletteResult } from "./palette";

async function loadEngine(): Promise<PaletteEngine> {
  if (typeof WebAssembly === "undefined") throw new Error("This browser does not support WebAssembly. Use a current version of Chrome, Edge, Firefox or Safari.");
  const response = await fetch(ENGINE_URL, { credentials: "same-origin" });
  if (!response.ok) throw new Error("The palette engine did not load. Check your connection and try again.");
  return PaletteEngine.fromBytes(await response.arrayBuffer());
}

interface Decoded extends ImageInput { name: string; originalWidth: number; originalHeight: number; transparent: boolean }

serveJob<PaletteRequest, PaletteResult>(async ({ files, settings, only }, progress) => {
  if (!files.length || files.length > PALETTE_LIMITS.files) throw new Error(`Add between 1 and ${PALETTE_LIMITS.files} images.`);
  if (only !== undefined && !files[only]) throw new Error("That image is no longer in the list.");
  const auto = settings.source === "auto";
  const soft = auto && settings.softAlpha;
  const pixelSize = Math.max(1, Math.min(64, Math.round(settings.pixelSize)));
  progress(0.02, "Loading the palette engine");
  const engine = await loadEngine();

  // A shared palette needs every image; otherwise only the ones being output.
  const needed = only === undefined || (auto && settings.shared) ? files.map((_, index) => index) : [only];
  const decoded = new Map<number, Decoded>();
  for (const [step, index] of needed.entries()) {
    progress(0.05 + 0.35 * (step / needed.length), `Reading image ${step + 1} of ${needed.length}`);
    const file = files[index];
    const bitmap = await readSheet(file);
    try {
      if (bitmap.width * bitmap.height > PALETTE_LIMITS.pixels) throw new Error(`${file.name} is larger than 16 megapixels. Resize it first.`);
      const [canvas, ctx] = makeCanvas(bitmap.width, bitmap.height);
      try {
        ctx.drawImage(bitmap, 0, 0);
        const full = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data;
        const small = pixelate(full, bitmap.width, bitmap.height, pixelSize);
        let transparent = false;
        for (let at = 3; at < small.rgba.length && !transparent; at += 4) if (small.rgba[at] < (soft ? 255 : 128)) transparent = true;
        decoded.set(index, { name: file.name, rgba: small.rgba, width: small.width, height: small.height, originalWidth: bitmap.width, originalHeight: bitmap.height, transparent });
      } finally { canvas.width = canvas.height = 1; }
    } finally { bitmap.close(); }
  }

  const warnings: string[] = [];
  if (pixelSize > 1 && [...decoded.values()].some((image) => image.originalWidth % pixelSize || image.originalHeight % pixelSize)) warnings.push(`Some image sizes are not a multiple of ${pixelSize} px, so the last row or column of pixels is narrower.`);
  let fixed: Uint8Array | null = null;
  if (!auto) {
    const colors = settings.source === "preset" ? presetById(settings.preset).colors : settings.custom;
    if (!colors.length) throw new Error("Add a palette first: paste hex codes or drop a palette file.");
    let palette = paletteBytes(colors);
    if ([...decoded.values()].some((image) => image.transparent)) {
      if (palette.length / 4 >= 256) throw new Error("This palette has 256 colors, which leaves no room for transparency in a PNG. Remove one color.");
      const withClear = new Uint8Array(palette.length + 4);
      withClear.set(palette, 4);
      palette = withClear;
    }
    fixed = palette;
  }
  progress(0.45, "Building the palette");
  const shared = fixed ?? (auto && settings.shared ? engine.buildPalette([...decoded.values()], settings.colors, soft) : null);

  const targets = only === undefined ? files.map((_, index) => index) : [only];
  const outputs: PaletteOutput[] = [];
  const names = new Set<string>();
  for (const [step, index] of targets.entries()) {
    progress(0.5 + 0.48 * (step / targets.length), `Mapping image ${step + 1} of ${targets.length}`);
    const image = decoded.get(index)!;
    const palette = shared ?? engine.buildPalette([image], settings.colors, soft);
    let indices = engine.remap(image, palette, { soft, dither: settings.dither, pattern: settings.pattern, strength: settings.strength });
    let { width, height } = image;
    if (pixelSize > 1 && settings.keepSize) {
      indices = scaleIndices(indices, width, height, pixelSize, image.originalWidth, image.originalHeight);
      width = image.originalWidth;
      height = image.originalHeight;
    }
    const bytes = encodeIndexedPng(indices, width, height, palette);
    let name = baseName(image.name);
    for (let suffix = 2; names.has(name.toLowerCase()); suffix++) name = `${baseName(image.name)}_${suffix}`;
    names.add(name.toLowerCase());
    let visible = 0;
    for (let at = 3; at < palette.length; at += 4) if (palette[at] > 0) visible++;
    outputs.push({ name, png: new Blob([bytes as BlobPart], { type: "image/png" }), width, height, palette, usage: usage(indices, palette.length / 4), visible });
  }
  return { result: { outputs, warnings } };
}, "The colors could not be reduced. Try a smaller image.");
