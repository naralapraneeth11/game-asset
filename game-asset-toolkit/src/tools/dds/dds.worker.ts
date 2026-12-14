import { serveJob } from "../game-kit/job";
import { decodeExact, rasterToBitmap, type Raster } from "../game-kit/pixels";
import { fitSize, type Kind } from "../ktx2/ktx2";
import { encodeRgbaPng } from "../pbr-texture/png";
import { DDS_LIMITS, channelView, decodeTga, encodeTga, hasAlpha, isGray, isTwoChannel, psnr, rebuildNormalZ, resolve, surfaceName, type Channel, type DdsSettings, type Resolved } from "./dds";
import { loadDdsEngine, mipCount, type DdsEngine, type DdsFormat, type DdsInfo } from "./engine";

export interface Prepared {
  kind: Kind;
  resolved: Resolved;
  width: number;
  height: number;
  sourceWidth: number;
  sourceHeight: number;
  alpha: boolean;
  /** Level 0 first, then each mip level. */
  levels: Uint8Array[];
  header: Uint8Array;
}

export interface Exported { name: string; blob: Blob }

export type DdsRequest =
  | { mode: "prepare"; file: File; kind: Kind; settings: DdsSettings }
  | { mode: "encode"; rgba: Uint8Array; width: number; height: number; format: DdsFormat; quality: number; perceptual: boolean }
  | { mode: "verify"; dds: Uint8Array; source: Uint8Array; channels: number[] }
  | { mode: "preview"; file: File; dds: Uint8Array; settings: DdsSettings; channels: number[] }
  | { mode: "inspect"; file: File; layer: number; mip: number; channel: Channel; rebuildZ: boolean }
  | { mode: "export"; files: File[]; type: "png" | "tga"; mips: boolean; rebuildZ: boolean };

export type DdsResult =
  | { prepared: Prepared }
  | { blocks: Uint8Array }
  | { psnr: number }
  | { preview: { before: ImageBitmap; after: ImageBitmap; width: number; height: number; psnr: number } }
  | { inspected: { info: DdsInfo; bitmap: ImageBitmap; width: number; height: number } }
  | { exported: Exported[]; failed: { name: string; message: string }[] };

let engine: Promise<DdsEngine> | null = null;
const loadEngine = () => (engine ??= loadDdsEngine().catch((error: unknown) => { engine = null; throw error; }));

const isTga = (file: File) => /\.tga$/i.test(file.name) || file.type === "image/x-tga" || file.type === "image/tga";

/** Reads an image file (TGA too) at the size the settings ask for. */
async function readImage(file: File, settings: DdsSettings): Promise<{ raster: Raster; sourceWidth: number; sourceHeight: number }> {
  if (!file.size || file.size > DDS_LIMITS.bytes) throw new Error("Choose an image up to 256 MB.");
  const fit = (width: number, height: number) => {
    if (Math.max(width, height) > DDS_LIMITS.side * 2) throw new Error(`The image is ${width} × ${height}; keep textures under ${DDS_LIMITS.side * 2} pixels a side.`);
    return fitSize(width, height, settings.maxSize, settings.rounding);
  };
  if (isTga(file)) {
    const tga = decodeTga(new Uint8Array(await file.arrayBuffer()));
    const { width, height } = fit(tga.width, tga.height);
    if (width === tga.width && height === tga.height) return { raster: tga, sourceWidth: tga.width, sourceHeight: tga.height };
    const bitmap = await createImageBitmap(new ImageData(new Uint8ClampedArray(tga.data), tga.width, tga.height), { premultiplyAlpha: "none", colorSpaceConversion: "none" });
    return decodeExact(bitmap, () => ({ width, height }));
  }
  try { return await decodeExact(file, fit); }
  catch (error) {
    if (error instanceof Error && /keep textures/.test(error.message)) throw error;
    throw new Error("This image couldn’t be read. Use PNG, JPEG, WebP, BMP or TGA.");
  }
}

async function readDds(file: File, ddsEngine: DdsEngine) {
  if (!file.size || file.size > DDS_LIMITS.bytes) throw new Error("Choose a DDS file up to 256 MB.");
  return ddsEngine.open(new Uint8Array(await file.arrayBuffer()));
}

serveJob<DdsRequest, DdsResult>(async (request, progress) => {
  const ddsEngine = await loadEngine();

  if (request.mode === "encode") {
    const blocks = ddsEngine.encode(request.rgba, request.width, request.height, request.format, request.quality, request.perceptual);
    return { result: { blocks }, transfer: [blocks.buffer] };
  }

  if (request.mode === "prepare") {
    const { file, kind, settings } = request;
    progress(0.1, `Reading ${file.name}`);
    const { raster, sourceWidth, sourceHeight } = await readImage(file, settings);
    const alpha = hasAlpha(raster.data);
    const resolved = resolve(kind, { alpha, gray: isGray(raster.data) }, settings);
    progress(0.4, "Making mipmaps");
    const levels = [raster.data];
    if (settings.mipmaps) levels.push(...ddsEngine.mipmaps(raster.data, raster.width, raster.height, { mode: resolved.mode, straightAlpha: resolved.straightAlpha && alpha, coverageCutoff: settings.cutout && alpha ? 0.5 : 0, wrap: settings.tiling }));
    const header = ddsEngine.header(resolved.format, raster.width, raster.height, settings.mipmaps ? mipCount(raster.width, raster.height) : 1, { srgb: resolved.srgb, legacy: settings.legacy });
    return { result: { prepared: { kind, resolved, width: raster.width, height: raster.height, sourceWidth, sourceHeight, alpha, levels, header } }, transfer: [...levels.map((level) => level.buffer), header.buffer] };
  }

  if (request.mode === "verify") {
    const file = ddsEngine.open(request.dds);
    try { return { result: { psnr: psnr(request.source, file.decode(0, 0).data, request.channels) } }; }
    finally { file.close(); }
  }

  if (request.mode === "preview") {
    const [{ raster }, decoded] = await Promise.all([readImage(request.file, request.settings), (async () => {
      const file = ddsEngine.open(request.dds);
      try { return file.decode(0, 0); } finally { file.close(); }
    })()]);
    const [before, after] = await Promise.all([rasterToBitmap(raster), rasterToBitmap(decoded)]);
    return { result: { preview: { before, after, width: raster.width, height: raster.height, psnr: psnr(raster.data, decoded.data, request.channels) } }, transfer: [before, after] };
  }

  if (request.mode === "inspect") {
    const file = await readDds(request.file, ddsEngine);
    try {
      const { width, height, data } = file.decode(request.layer, request.mip);
      // Only two-channel formats (BC5, ATI2) lack blue; everything else is shown as stored.
      const shown = channelView(request.rebuildZ && isTwoChannel(file.info.format) ? rebuildNormalZ(data) : data, request.channel);
      const bitmap = await rasterToBitmap({ width, height, data: shown });
      return { result: { inspected: { info: file.info, bitmap, width, height } }, transfer: [bitmap] };
    } finally { file.close(); }
  }

  const { files, type, mips, rebuildZ } = request;
  const exported: Exported[] = [], failed: { name: string; message: string }[] = [];
  for (const [index, source] of files.entries()) {
    progress(index / files.length, `Converting ${source.name}`);
    let file;
    try { file = await readDds(source, ddsEngine); }
    catch (error) { failed.push({ name: source.name, message: error instanceof Error ? error.message : "This file couldn’t be read." }); continue; }
    try {
      const { info } = file;
      for (let layer = 0; layer < info.layers; layer++) {
        for (let mip = 0; mip < (mips ? info.mips : 1); mip++) {
          const { width, height, data } = file.decode(layer, mip);
          const pixels = rebuildZ && isTwoChannel(info.format) ? rebuildNormalZ(data) : data;
          const bytes = type === "png" ? encodeRgbaPng(pixels, width, height) : encodeTga({ width, height, data: pixels });
          exported.push({ name: surfaceName(source.name, info.kind, layer, info.layers, mip, type), blob: new Blob([bytes as BlobPart], { type: type === "png" ? "image/png" : "image/x-tga" }) });
        }
      }
    } catch (error) {
      failed.push({ name: source.name, message: error instanceof Error ? error.message : "This file couldn’t be converted." });
    } finally { file.close(); }
  }
  if (!exported.length) throw new Error(failed.length === 1 ? `${failed[0].name}: ${failed[0].message}` : "None of the files could be converted.");
  return { result: { exported, failed } };
}, "The texture couldn’t be converted. Try a smaller one.");
