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
}

export const OPTIMIZE_PRESETS: Record<OptimizePreset, Omit<OptimizeSettings, "preset" | "pivot">> = {
  lossless: { simplify: 1, textureSize: 0, textureFormat: "keep", quality: 0.85, quantize: false, meshopt: false },
  balanced: { simplify: 0.75, textureSize: 2048, textureFormat: "keep", quality: 0.85, quantize: false, meshopt: false },
  smallest: { simplify: 0.5, textureSize: 1024, textureFormat: "webp", quality: 0.8, quantize: true, meshopt: true },
};

export const OPTIMIZE_DEFAULTS: OptimizeSettings = { preset: "lossless", ...OPTIMIZE_PRESETS.lossless, pivot: false };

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
