/// <reference lib="webworker" />
/** Decodes texture sets exactly, packs or unpacks their channels, and writes PNGs, off the main thread. */

import { serveJob } from "../game-kit/job";
import { readPixels } from "../game-kit/pixels";
import { decodeTga } from "../dds/dds";
import { encodeRgbaPng } from "../pbr-texture/png";
import { decodePsd, isPsd } from "../unitypackage/psd";
import { TiffEngine } from "../unitypackage/tiff";
import { LAYOUTS, missing, pack, resample, targetSize, unpack, type Input, type InputKind, type LayoutId, type Raster, type Signal } from "./channels";

export interface PackRequest {
  sets: { name: string; inputs: { file: Blob; name: string; kind: InputKind }[] }[];
  layout: LayoutId;
  fallbacks: Partial<Record<Signal, number>>;
}
export interface PackedSet {
  name: string;
  width: number;
  height: number;
  files: { name: string; blob: Blob; channels: string }[];
  missing: Signal[];
  /** Inputs that were resampled to match the largest one. */
  resized: string[];
  /** A small copy of the packed texture's raw RGBA, for channel previews. */
  preview: Raster | null;
  /** Why nothing was written when that isn't a failure, such as no file being marked as a map yet. */
  note: string;
  error: string;
}
export type PackResult = PackedSet[];

const LIMIT = 8192;
let tiff: Promise<TiffEngine> | null = null;

/** A file's exact RGBA: browser formats through WebGL, TGA, PSD and TIFF through their decoders. */
async function decode(file: Blob, name: string): Promise<Raster> {
  const ext = name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? "";
  const bytes = () => file.arrayBuffer().then((buffer) => new Uint8Array(buffer));
  if (ext === "tga") { const image = decodeTga(await bytes()); return { width: image.width, height: image.height, data: new Uint8Array(image.data.buffer, image.data.byteOffset, image.data.byteLength) }; }
  if (ext === "psd" || ext === "psb") { const data = await bytes(); if (!isPsd(data)) throw new Error("not a PSD"); const image = decodePsd(data); return { width: image.width, height: image.height, data: new Uint8Array(image.data.buffer) }; }
  if (ext === "tif" || ext === "tiff") {
    tiff ??= fetch("/tools/unitypackage/tiff-engine.wasm").then((response) => { if (!response.ok) throw new Error("The TIFF decoder couldn’t load."); return response.arrayBuffer(); }).then((buffer) => TiffEngine.fromBytes(buffer));
    const image = (await tiff).decode(await bytes());
    return { width: image.width, height: image.height, data: new Uint8Array(image.rgba.buffer) };
  }
  const bitmap = await createImageBitmap(file, { premultiplyAlpha: "none", colorSpaceConversion: "none" });
  try { return { width: bitmap.width, height: bitmap.height, data: readPixels(bitmap) }; } finally { bitmap.close(); }
}

function grayPng(values: Uint8Array, width: number, height: number): Blob {
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < values.length; i++) { rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = values[i]; rgba[i * 4 + 3] = 255; }
  return new Blob([encodeRgbaPng(rgba, width, height) as BlobPart], { type: "image/png" });
}

function shrink({ width, height, data }: Raster, max: number): Raster {
  const scale = Math.min(1, max / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const sx = Math.min(width - 1, Math.floor((x + 0.5) / scale)), sy = Math.min(height - 1, Math.floor((y + 0.5) / scale));
    out.set(data.subarray((sy * width + sx) * 4, (sy * width + sx) * 4 + 4), (y * w + x) * 4);
  }
  return { width: w, height: h, data: out };
}

const empty = (name: string): PackedSet => ({ name, width: 0, height: 0, files: [], missing: [], resized: [], preview: null, note: "", error: "" });

const CHANNEL_NAMES: Record<string, string> = { ao: "occlusion", roughness: "roughness", smoothness: "smoothness", metallic: "metallic", height: "height", detail: "detail mask", opacity: "opacity", one: "white", zero: "black" };

serveJob<PackRequest, PackResult>(async ({ sets, layout, fallbacks }, progress) => {
  const results: PackedSet[] = [];
  const transfer: Transferable[] = [];
  for (const [index, set] of sets.entries()) {
    progress(index / sets.length, `Packing ${set.name}`);
    try {
      const used = set.inputs.filter((input) => input.kind !== "ignore");
      if (!used.length) { results.push({ ...empty(set.name), note: "None of these files is marked as a map yet. Pick what each one is." }); continue; }
      const decoded: { name: string; kind: InputKind; raster: Raster }[] = [];
      for (const input of used) {
        let raster: Raster;
        try { raster = await decode(input.file, input.name); }
        catch { throw new Error(`${input.name} couldn’t be read. Use PNG, JPEG, TGA, TIFF or PSD.`); }
        if (raster.width > LIMIT || raster.height > LIMIT) throw new Error(`${input.name} is ${raster.width} × ${raster.height}; keep textures within 8192 × 8192.`);
        decoded.push({ name: input.name, kind: input.kind, raster });
      }
      const { width, height } = targetSize(decoded.map((d) => d.raster));
      const resized = decoded.filter((d) => d.raster.width !== width || d.raster.height !== height).map((d) => d.name);
      const inputs: Input[] = [];
      for (const d of decoded) inputs.push({ kind: d.kind, raster: resample(d.raster, width, height) });
      const files: PackedSet["files"] = [];
      let preview: Raster | null = null;
      if (layout === "separate") {
        for (const map of unpack(inputs, width, height)) files.push({ name: `${set.name}${map.suffix}.png`, blob: grayPng(map.values, width, height), channels: CHANNEL_NAMES[map.signal] });
        if (!files.length) throw new Error("Nothing here unpacks into separate maps. Mark which files are packed textures.");
      } else {
        const data = pack(layout, inputs, width, height, fallbacks);
        const spec = LAYOUTS[layout].channels!;
        files.push({ name: `${set.name}${LAYOUTS[layout].suffix}.png`, blob: new Blob([encodeRgbaPng(data, width, height) as BlobPart], { type: "image/png" }), channels: spec.map((c) => CHANNEL_NAMES[c.signal]).join(", ") });
        preview = shrink({ width, height, data }, 192);
        transfer.push(preview.data.buffer);
      }
      results.push({ name: set.name, width, height, files, missing: missing(layout, inputs), resized, preview, note: "", error: "" });
    } catch (error) {
      results.push({ ...empty(set.name), error: error instanceof Error ? error.message : "This set couldn’t be packed." });
    }
  }
  return { result: results, transfer };
}, "The textures couldn’t be packed. Reload the page and retry.");
