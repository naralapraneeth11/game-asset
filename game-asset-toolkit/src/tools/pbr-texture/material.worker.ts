import { baseName } from "../sprite-utilities/geometry";
import { ENGINES, MATERIAL_LIMITS, MaterialBuilder, godotMaterial, grayRgba, packMetallicSmoothness, packOrm, seamRatio, type MaterialSettings } from "./material";
import { encodeGrayPng } from "./png";

export interface PreviewMaps { width: number; height: number; baseColor: Uint8ClampedArray; normal: Uint8ClampedArray; height_: Uint8ClampedArray; roughness: Uint8ClampedArray; occlusion: Uint8ClampedArray; lighterRaised: boolean }
export interface ExportFile { name: string; blob: Blob; label: string }

export type MaterialRequest =
  | { type: "load"; id: number; file: File }
  | { type: "preview"; id: number; settings: MaterialSettings }
  | { type: "export"; id: number; settings: MaterialSettings; height16: boolean };
export type MaterialReply =
  | { type: "loaded"; id: number; name: string; width: number; height: number; original: { width: number; height: number }; seam: number }
  | { type: "preview"; id: number; maps: PreviewMaps }
  | { type: "progress"; id: number; value: number; label: string }
  | { type: "exported"; id: number; files: ExportFile[]; lighterRaised: boolean }
  | { type: "error"; id: number; message: string };

const scope = self as unknown as { postMessage: (message: MaterialReply, transfer?: Transferable[]) => void; onmessage: ((event: MessageEvent<MaterialRequest>) => void) | null };

let full: { rgba: Uint8ClampedArray; width: number; height: number; name: string } | null = null;
let preview: MaterialBuilder | null = null;

function canvas(width: number, height: number) {
  const surface = new OffscreenCanvas(width, height);
  const context = surface.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("The browser couldn't make a canvas. Close some tabs or use a smaller photo.");
  return [surface, context] as const;
}

async function pixels(bitmap: ImageBitmap): Promise<Uint8ClampedArray> {
  const [, context] = canvas(bitmap.width, bitmap.height);
  context.drawImage(bitmap, 0, 0);
  return context.getImageData(0, 0, bitmap.width, bitmap.height).data;
}

async function pngOf(rgba: Uint8ClampedArray, width: number, height: number): Promise<Blob> {
  const [surface, context] = canvas(width, height);
  const image = context.createImageData(width, height);
  image.data.set(rgba);
  context.putImageData(image, 0, 0);
  return surface.convertToBlob({ type: "image/png" });
}

async function load(file: File) {
  if (!file.size || file.size > 64 * 1024 ** 2) throw new Error("Choose a JPEG, PNG or WebP photo up to 64 MiB.");
  let source: ImageBitmap;
  try { source = await createImageBitmap(file); }
  catch { throw new Error("This file couldn't be read as an image. Choose a JPEG, PNG or WebP photo."); }
  const original = { width: source.width, height: source.height };
  if (Math.min(original.width, original.height) < 16) { source.close(); throw new Error("This image is too small. Use a photo at least 16 px on each side."); }
  // Very large photos are scaled to fit the limit, keeping their shape.
  const fit = Math.min(1, MATERIAL_LIMITS.side / Math.max(original.width, original.height), Math.sqrt(MATERIAL_LIMITS.pixels / (original.width * original.height)));
  const width = Math.max(1, Math.round(original.width * fit)), height = Math.max(1, Math.round(original.height * fit));
  const sized = fit < 1 ? await createImageBitmap(source, { resizeWidth: width, resizeHeight: height, resizeQuality: "high" }) : source;
  const rgba = await pixels(sized);
  const shrink = Math.min(1, MATERIAL_LIMITS.preview / Math.max(width, height));
  const pw = Math.max(1, Math.round(width * shrink)), ph = Math.max(1, Math.round(height * shrink));
  const small = shrink < 1 ? await createImageBitmap(sized, { resizeWidth: pw, resizeHeight: ph, resizeQuality: "high" }) : sized;
  const smallRgba = small === sized ? rgba : await pixels(small);
  for (const bitmap of new Set([source, sized, small])) bitmap.close();
  full = { rgba, width, height, name: baseName(file.name) || "material" };
  preview = new MaterialBuilder(smallRgba, pw, ph, pw / width);
  return { name: full.name, width, height, original, seam: seamRatio(rgba, width, height) };
}

scope.onmessage = async ({ data }) => {
  try {
    if (data.type === "load") { scope.postMessage({ type: "loaded", id: data.id, ...(await load(data.file)) }); return; }
    if (!full || !preview) throw new Error("Add a photo first.");
    if (data.type === "preview") {
      const maps = preview.build(data.settings);
      const out: PreviewMaps = { width: maps.width, height: maps.height, baseColor: maps.baseColor.slice(), normal: maps.normal.slice(), height_: grayRgba(maps.heightField), roughness: grayRgba(maps.roughness), occlusion: grayRgba(maps.occlusion), lighterRaised: maps.lighterRaised };
      scope.postMessage({ type: "preview", id: data.id, maps: out }, [out.baseColor.buffer, out.normal.buffer, out.height_.buffer, out.roughness.buffer, out.occlusion.buffer]);
      return;
    }
    const { settings } = data;
    const engine = ENGINES[settings.engine];
    const progress = (label: string, value: number) => scope.postMessage({ type: "progress", id: data.id, value, label });
    const maps = new MaterialBuilder(full.rgba, full.width, full.height, 1).build(settings, (label, share) => progress(label, share * 0.8));
    const { width, height, name } = { ...full };
    progress("Saving PNG files", 0.82);
    const files: ExportFile[] = [
      { name: `${name}_basecolor.png`, label: "Base color", blob: await pngOf(maps.baseColor, width, height) },
      { name: `${name}_normal.png`, label: `Normal (${engine.convention === "opengl" ? "OpenGL" : "DirectX"})`, blob: await pngOf(maps.normal, width, height) },
      { name: `${name}_height.png`, label: data.height16 ? "Height (16-bit)" : "Height", blob: new Blob([encodeGrayPng(maps.heightField, width, height, data.height16 ? 16 : 8) as Uint8Array<ArrayBuffer>], { type: "image/png" }) },
      { name: `${name}_roughness.png`, label: "Roughness", blob: new Blob([encodeGrayPng(maps.roughness, width, height, 8) as Uint8Array<ArrayBuffer>], { type: "image/png" }) },
      { name: `${name}_ao.png`, label: "Ambient occlusion", blob: new Blob([encodeGrayPng(maps.occlusion, width, height, 8) as Uint8Array<ArrayBuffer>], { type: "image/png" }) },
    ];
    progress("Packing for your engine", 0.92);
    if (engine.packed === "orm") files.push({ name: `${name}_orm.png`, label: "ORM (occlusion, roughness, metallic)", blob: await pngOf(packOrm(maps.occlusion, maps.roughness), width, height) });
    else files.push({ name: `${name}_metallic_smoothness.png`, label: "Metallic + smoothness", blob: await pngOf(packMetallicSmoothness(maps.roughness), width, height) });
    if (settings.engine === "godot") files.push({ name: `${name}.tres`, label: "Godot material", blob: new Blob([godotMaterial(name, { baseColor: `${name}_basecolor.png`, orm: `${name}_orm.png`, normal: `${name}_normal.png` })], { type: "text/plain" }) });
    scope.postMessage({ type: "exported", id: data.id, files, lighterRaised: maps.lighterRaised });
  } catch (error) {
    scope.postMessage({ type: "error", id: data.id, message: error instanceof Error && error.message ? error.message : "The material couldn't be made. Try a smaller photo." });
  }
};
