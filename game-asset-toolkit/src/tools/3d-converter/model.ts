/**
 * Shared shapes and pure helpers for the 3D model converter: which dropped
 * file is the model, optimization presets, and stats formatting.
 */

export type ModelKind = "glb" | "gltf" | "fbx" | "obj" | "stl" | "ply";

export const MODEL_LIMITS = { bytes: 512 * 1024 * 1024, files: 200 } as const;
export const MODEL_EXTENSIONS: Record<string, ModelKind> = { glb: "glb", gltf: "gltf", fbx: "fbx", obj: "obj", stl: "stl", ply: "ply" };
export const ACCEPT = ".glb,.gltf,.bin,.fbx,.obj,.mtl,.stl,.ply,.png,.jpg,.jpeg,.webp,.ktx2,.tga,model/gltf-binary,model/gltf+json,model/stl,image/png,image/jpeg,image/webp";

export const extension = (name: string) => name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? "";

/**
 * The model among the dropped files. glTF and GLB win over the others, so a
 * folder export with a preview OBJ still opens the glTF.
 */
export function pickModel(files: readonly File[]): { file: File; kind: ModelKind } | null {
  const order: ModelKind[] = ["glb", "gltf", "fbx", "obj", "ply", "stl"];
  for (const kind of order) {
    const file = files.find((item) => MODEL_EXTENSIONS[extension(item.name)] === kind);
    if (file) return { file, kind };
  }
  return null;
}

/** Normalizes a relative resource path ("./textures/Wood%20Floor.png") to a lookup key. */
export function resourceKey(path: string): string {
  let decoded = path;
  try { decoded = decodeURIComponent(path); } catch { /* keep as written */ }
  return decoded.replace(/\\/g, "/").split("/").pop()!.toLowerCase();
}

/** Finds a dropped file for a resource path, matching by file name. */
export function findResource(files: readonly File[], path: string): File | undefined {
  const key = resourceKey(path);
  return files.find((file) => file.name.toLowerCase() === key);
}

export interface ModelStats {
  /** Triangles as drawn, counting each placed copy of a mesh. */
  triangles: number;
  vertices: number;
  meshes: number;
  materials: number;
  textures: number;
  /** Bytes of embedded or linked texture images. */
  textureBytes: number;
  /** Largest texture side in pixels. */
  maxTexture: number;
  animations: number;
  /** Bounding box size in model units, if known. */
  size: [number, number, number] | null;
}

export type OptimizePreset = "lossless" | "balanced" | "smallest";

export interface OptimizeSettings {
  preset: OptimizePreset | "custom";
  /** Share of triangles to keep, 0.05–1. 1 skips simplification. */
  simplify: number;
  /** Largest texture side; 0 keeps the original size. */
  textureSize: 0 | 4096 | 2048 | 1024 | 512 | 256;
  textureFormat: "keep" | "webp";
  /** WebP and JPEG quality, 0.5–1. */
  quality: number;
  /** Store positions and normals in smaller integers (KHR_mesh_quantization). */
  quantize: boolean;
  /** Compress geometry and animation (EXT_meshopt_compression). */
  meshopt: boolean;
  /** Move the origin to the bottom center of the model. */
  pivot: boolean;
  /** Uniform scale applied to the whole model, such as 0.01 for centimeters to meters. */
  scale: number;
}

export const OPTIMIZE_PRESETS: Record<OptimizePreset, Omit<OptimizeSettings, "preset" | "pivot" | "scale">> = {
  lossless: { simplify: 1, textureSize: 0, textureFormat: "keep", quality: 0.85, quantize: false, meshopt: false },
  balanced: { simplify: 0.75, textureSize: 2048, textureFormat: "keep", quality: 0.85, quantize: false, meshopt: false },
  smallest: { simplify: 0.5, textureSize: 1024, textureFormat: "webp", quality: 0.8, quantize: true, meshopt: true },
};

export const OPTIMIZE_DEFAULTS: OptimizeSettings = { preset: "lossless", ...OPTIMIZE_PRESETS.lossless, pivot: false, scale: 1 };

/** Unit conversions to meters, which glTF and USDZ use. */
export const UNIT_SCALES: readonly { value: number; label: string }[] = [
  { value: 1, label: "Keep the size" },
  { value: 0.01, label: "Centimeters to meters (× 0.01)" },
  { value: 0.001, label: "Millimeters to meters (× 0.001)" },
  { value: 0.0254, label: "Inches to meters (× 0.0254)" },
  { value: 100, label: "Meters to centimeters (× 100)" },
];

/** The scale that turns a file's units into meters, when it says what they are. */
export function scaleToMeters(metersPerUnit: number | null): number {
  if (!metersPerUnit || !Number.isFinite(metersPerUnit)) return 1;
  const match = UNIT_SCALES.find((unit) => Math.abs(unit.value - metersPerUnit) < 1e-9);
  return match ? match.value : 1;
}

export type ModelTaskId = "fbx-to-glb" | "obj-to-glb" | "gltf-to-glb" | "glb-to-usdz";

/** The single-purpose pages built on the converter: what they ask for and what they make. */
export const MODEL_TASKS: Record<ModelTaskId, { from: string; to: "glb" | "usdz"; title: string; hint: string; footer: string }> = {
  "fbx-to-glb": { from: "FBX", to: "glb", title: "Drop an FBX file to convert it to GLB", hint: "Add its textures too (PNG, JPG or TGA), or drop the whole folder", footer: "Skeletons and animations come along, so Mixamo characters work." },
  "obj-to-glb": { from: "OBJ", to: "glb", title: "Drop an OBJ file to convert it to GLB", hint: "Add the .mtl file and its textures, or drop the whole folder", footer: "Colors and textures from the MTL become PBR materials." },
  "gltf-to-glb": { from: "glTF", to: "glb", title: "Drop a glTF with its .bin and textures", hint: "Or drop the whole export folder; everything is packed into one GLB", footer: "One self-contained file that is easy to share and import." },
  "glb-to-usdz": { from: "GLB", to: "usdz", title: "Drop a GLB to convert it to USDZ", hint: "glTF, FBX and OBJ work too · for AR Quick Look on iPhone and iPad", footer: "The USDZ opens in AR straight from Safari, Files or Messages." },
};

export interface UsdzSettings { alignment: "horizontal" | "vertical"; textureSize: 1024 | 2048 | 4096; animation: boolean }
export const USDZ_DEFAULTS: UsdzSettings = { alignment: "horizontal", textureSize: 2048, animation: true };

/** Settings that only web engines read; engine importers may reject them. */
export function webOnly(settings: OptimizeSettings): string[] {
  const features: string[] = [];
  if (settings.textureFormat === "webp") features.push("WebP textures");
  if (settings.meshopt) features.push("meshopt compression");
  return features;
}

/** What a GLB source can be handed to the optimizer as. */
export type OptimizeSource =
  | { kind: "glb"; bytes: Uint8Array }
  | { kind: "gltf"; json: string; resources: Record<string, Uint8Array> };

export interface OptimizeRequest { source: OptimizeSource; settings: OptimizeSettings; name: string }
export interface OptimizeResult { glb: Blob; before: ModelStats; after: ModelStats; warnings: string[] }

export function formatCount(value: number): string {
  if (value >= 1e6) return `${(value / 1e6).toFixed(value >= 1e7 ? 0 : 1)}M`;
  if (value >= 1e4) return `${Math.round(value / 1e3)}k`;
  return value.toLocaleString("en-US");
}

export function formatSize(size: [number, number, number] | null, kind: ModelKind | null): string {
  if (!size) return "—";
  const unit = kind === "glb" || kind === "gltf" ? " m" : "";
  const value = (v: number) => (v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2));
  return `${value(size[0])} × ${value(size[1])} × ${value(size[2])}${unit}`;
}

/** Extensions a glTF declares, read straight from GLB or glTF JSON. */
export function usedExtensions(source: OptimizeSource): string[] {
  try {
    let json: string;
    if (source.kind === "gltf") json = source.json;
    else {
      const view = new DataView(source.bytes.buffer, source.bytes.byteOffset, source.bytes.byteLength);
      if (view.getUint32(0, true) !== 0x46546c67) return [];
      const length = view.getUint32(12, true);
      json = new TextDecoder().decode(source.bytes.subarray(20, 20 + length));
    }
    const parsed = JSON.parse(json) as { extensionsUsed?: unknown };
    return Array.isArray(parsed.extensionsUsed) ? parsed.extensionsUsed.filter((item): item is string => typeof item === "string") : [];
  } catch { return []; }
}
