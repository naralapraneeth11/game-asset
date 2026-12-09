/**
 * GLB optimization with glTF-Transform and meshoptimizer. Runs in the worker
 * and in Node tests; texture resizing is passed in because it needs a canvas.
 *
 * Lossless steps always run: merge duplicate data, drop unused data (empty
 * nodes and extra UV sets stay, since engines use them for sockets and
 * lightmaps), weld identical vertices, thin out redundant animation keys and
 * reorder vertices for the GPU cache.
 */

import { getBounds, ImageUtils, WebIO, type Document, type Mesh, type Primitive, type Transform } from "@gltf-transform/core";
import { ALL_EXTENSIONS, EXTTextureWebP } from "@gltf-transform/extensions";
import { center, dedup, meshopt, prune, quantize, reorder, resample, simplify, weld } from "@gltf-transform/functions";
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from "meshoptimizer";
import type { ModelStats, OptimizeSettings, OptimizeSource } from "./model";

/** Resizes and/or re-encodes one image; returns null to leave it alone. */
export type TextureResizer = (image: Uint8Array, mime: string, maxSize: number, targetMime: string, quality: number) => Promise<{ image: Uint8Array; mime: string } | null>;

/** Simplification stops once the shape would move by more than this share of the model's size. */
export const SIMPLIFY_ERROR = 0.01;

export async function createIO(): Promise<WebIO> {
  await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);
  return new WebIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.decoder": MeshoptDecoder, "meshopt.encoder": MeshoptEncoder });
}

/** Linked files a glTF names that were not dropped with it. */
export function missingResources(json: string, resources: Record<string, Uint8Array>): string[] {
  let parsed: { buffers?: { uri?: string }[]; images?: { uri?: string }[] };
  try { parsed = JSON.parse(json); } catch { return []; }
  const uris = [...(parsed.buffers ?? []), ...(parsed.images ?? [])].map((item) => item.uri).filter((uri): uri is string => typeof uri === "string" && !uri.startsWith("data:"));
  return uris.filter((uri) => !resources[uri]).map((uri) => { try { return decodeURIComponent(uri).split("/").pop()!; } catch { return uri; } });
}

export async function readSource(io: WebIO, source: OptimizeSource): Promise<Document> {
  if (source.kind === "gltf") {
    const missing = missingResources(source.json, source.resources);
    if (missing.length) throw new Error(`Missing files: ${missing.slice(0, 6).join(", ")}${missing.length > 6 ? ` and ${missing.length - 6} more` : ""}. Drop the .gltf together with them.`);
  }
  try {
    if (source.kind === "glb") return await io.readBinary(source.bytes);
    return await io.readJSON({ json: JSON.parse(source.json), resources: source.resources as Record<string, Uint8Array<ArrayBuffer>> });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (/draco/i.test(message)) throw new Error("This model uses Draco compression, which the optimizer cannot read directly.");
    if (/resource|uri|buffer/i.test(message)) throw new Error("A file this model needs is missing. Drop the .gltf together with its .bin and texture files.");
    throw new Error("This glTF file could not be read. It may be damaged or use an unsupported feature.");
  }
}

const TRIANGLES = 4, STRIP = 5, FAN = 6;

function primitiveTriangles(primitive: Primitive): number {
  const mode = primitive.getMode();
  const count = primitive.getIndices()?.getCount() ?? primitive.getAttribute("POSITION")?.getCount() ?? 0;
  if (mode === TRIANGLES) return Math.floor(count / 3);
  if (mode === STRIP || mode === FAN) return Math.max(0, count - 2);
  return 0;
}

export function documentStats(doc: Document): ModelStats {
  const root = doc.getRoot();
  const meshTriangles = new Map<Mesh, number>();
  let vertices = 0;
  for (const mesh of root.listMeshes()) {
    let triangles = 0;
    for (const primitive of mesh.listPrimitives()) {
      triangles += primitiveTriangles(primitive);
      vertices += primitive.getAttribute("POSITION")?.getCount() ?? 0;
    }
    meshTriangles.set(mesh, triangles);
  }
  let triangles = 0;
  for (const node of root.listNodes()) { const mesh = node.getMesh(); if (mesh) triangles += meshTriangles.get(mesh) ?? 0; }
  let textureBytes = 0, maxTexture = 0;
  for (const texture of root.listTextures()) {
    const image = texture.getImage();
    if (!image) continue;
    textureBytes += image.byteLength;
    const size = ImageUtils.getSize(image, texture.getMimeType());
    if (size) maxTexture = Math.max(maxTexture, size[0], size[1]);
  }
  let size: ModelStats["size"] = null;
  const scene = root.getDefaultScene() ?? root.listScenes()[0];
  if (scene && scene.listChildren().length) {
    const { min, max } = getBounds(scene);
    if (min.every(Number.isFinite) && max.every(Number.isFinite)) size = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
  }
  return { triangles, vertices, meshes: root.listMeshes().length, materials: root.listMaterials().length, textures: root.listTextures().length, textureBytes, maxTexture, animations: root.listAnimations().length, size };
}

const EXTENSION_FOR: Record<string, string> = { "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp" };

async function processTextures(doc: Document, settings: OptimizeSettings, resize: TextureResizer, warnings: string[]): Promise<void> {
  let skipped = 0, webpRefused = false, webp = false;
  for (const texture of doc.getRoot().listTextures()) {
    const image = texture.getImage(), mime = texture.getMimeType();
    if (!image) continue;
    if (!EXTENSION_FOR[mime]) { skipped++; continue; }
    const target = settings.textureFormat === "webp" ? "image/webp" : mime;
    const size = ImageUtils.getSize(image, mime);
    const shrink = !!settings.textureSize && !!size && Math.max(size[0], size[1]) > settings.textureSize;
    if (!shrink && target === mime) { if (mime === "image/webp") webp = true; continue; }
    const result = await resize(image, mime, settings.textureSize || Number.POSITIVE_INFINITY, target, settings.quality);
    if (!result) continue;
    if (result.mime !== target) webpRefused = true;
    // A format change alone must make the file smaller to be worth it.
    if (!shrink && result.image.byteLength >= image.byteLength) { if (mime === "image/webp") webp = true; continue; }
    texture.setImage(result.image).setMimeType(result.mime);
    const uri = texture.getURI();
    if (uri) texture.setURI(uri.replace(/\.(png|jpe?g|webp)$/i, "") + EXTENSION_FOR[result.mime]);
    if (result.mime === "image/webp") webp = true;
  }
  if (webp) doc.createExtension(EXTTextureWebP).setRequired(true);
  if (skipped) warnings.push(`${skipped} ${skipped === 1 ? "texture is" : "textures are"} in a GPU format such as KTX2 and ${skipped === 1 ? "was" : "were"} left unchanged.`);
  if (webpRefused) warnings.push("This browser cannot write WebP images, so textures kept their original format.");
}

/**
 * Scales every scene uniformly by scaling its root nodes. A uniform scale
 * commutes with rotation, so only translation and scale change, and
 * skeletons and animations under those nodes scale with them.
 */
export function scaleScenes(doc: Document, factor: number): void {
  if (!(factor > 0) || !Number.isFinite(factor)) throw new Error("The scale must be a positive number.");
  for (const scene of doc.getRoot().listScenes()) {
    for (const node of scene.listChildren()) {
      const [tx, ty, tz] = node.getTranslation(), [sx, sy, sz] = node.getScale();
      node.setTranslation([tx * factor, ty * factor, tz * factor]).setScale([sx * factor, sy * factor, sz * factor]);
    }
  }
  // Animated translation and scale of root nodes would undo the new scale, so scale those keys too
  // (once each, since channels can share keyframe data).
  const done = new Set<unknown>();
  for (const animation of doc.getRoot().listAnimations()) {
    for (const channel of animation.listChannels()) {
      const node = channel.getTargetNode(), path = channel.getTargetPath(), output = channel.getSampler()?.getOutput();
      if (!node || !output || done.has(output) || (path !== "translation" && path !== "scale")) continue;
      if (!doc.getRoot().listScenes().some((scene) => scene.listChildren().includes(node))) continue;
      const values = output.getArray();
      if (!values) continue;
      const scaled = values.slice();
      for (let i = 0; i < scaled.length; i++) scaled[i] *= factor;
      output.setArray(scaled);
      done.add(output);
    }
  }
}

export async function optimize(io: WebIO, source: OptimizeSource, settings: OptimizeSettings, resize: TextureResizer | null): Promise<{ glb: Uint8Array; before: ModelStats; after: ModelStats; warnings: string[] }> {
  const doc = await readSource(io, source);
  const before = documentStats(doc);
  const warnings: string[] = [];
  if (settings.scale !== 1) scaleScenes(doc, settings.scale);
  const steps: Transform[] = [dedup(), prune({ keepLeaves: true, keepAttributes: true, keepSolidTextures: true }), weld(), resample()];
  const simplifying = settings.simplify < 1 && before.triangles > 0;
  if (simplifying) steps.push(simplify({ simplifier: MeshoptSimplifier, ratio: Math.max(0.05, settings.simplify), error: SIMPLIFY_ERROR }));
  if (settings.pivot) steps.push(center({ pivot: "below" }));
  steps.push(reorder({ encoder: MeshoptEncoder }));
  await doc.transform(...steps);
  if (resize && (settings.textureSize || settings.textureFormat === "webp")) await processTextures(doc, settings, resize, warnings);
  if (settings.meshopt) await doc.transform(meshopt({ encoder: MeshoptEncoder, level: "medium" }));
  else if (settings.quantize) await doc.transform(quantize());
  const glb = await io.writeBinary(doc);
  const after = documentStats(doc);
  if (simplifying && after.triangles > before.triangles * settings.simplify * 1.15) {
    warnings.push(`Simplifying stopped at ${after.triangles.toLocaleString("en-US")} triangles, because going further would change the shape by more than ${SIMPLIFY_ERROR * 100} % of its size.`);
  }
  return { glb, before, after, warnings };
}
