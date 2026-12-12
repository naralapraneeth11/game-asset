/**
 * Compresses the textures inside a glTF document to KTX2 and marks the file
 * with KHR_texture_basisu. Each texture's kind comes from the material slots
 * that use it, so normal maps get UASTC and linear data stays linear.
 */

import type { Document } from "@gltf-transform/core";
import { KHRTextureBasisu } from "@gltf-transform/extensions";
import { getTextureColorSpace, listTextureSlots } from "@gltf-transform/functions";
import { codecFor, encodeKtx2, fitSize, hasAlpha, kindFromSlots, psnr, transcodeKtx2, type BasisModule, type Codec, type Fit, type Kind, type Ktx2Settings, type Raster, type TranscoderModule } from "./ktx2";

export interface GlbTexture {
  name: string;
  slots: string[];
  kind: Kind | null;
  codec: Codec | null;
  width: number;
  height: number;
  sourceWidth: number;
  sourceHeight: number;
  before: number;
  after: number;
  psnr: number | null;
  /** Why the texture was left as it was. */
  skipped?: string;
}

/** Decodes an embedded image to RGBA at the size `fit` picks from its own size. */
export type ImageDecoder = (image: Uint8Array, mime: string, fit: (width: number, height: number) => Fit) => Promise<{ raster: Raster; sourceWidth: number; sourceHeight: number }>;

const READABLE = new Set(["image/png", "image/jpeg", "image/webp", "image/avif"]);
const IMAGE_EXTENSIONS: Record<string, string> = { EXT_texture_webp: "image/webp", EXT_texture_avif: "image/avif" };
const SLOT_LABELS: Record<string, string> = { baseColorTexture: "base color", emissiveTexture: "emissive", normalTexture: "normal", occlusionTexture: "occlusion", metallicRoughnessTexture: "metal/rough" };

export const slotLabel = (slot: string) => SLOT_LABELS[slot] ?? slot.replace(/Texture$/, "").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();

export async function compressTextures(doc: Document, encoder: BasisModule, transcoder: TranscoderModule | null, decode: ImageDecoder, settings: Ktx2Settings, progress: (done: number, total: number, name: string) => void = () => {}): Promise<GlbTexture[]> {
  const textures = doc.getRoot().listTextures();
  const report: GlbTexture[] = [];
  let converted = 0;
  for (const [index, texture] of textures.entries()) {
    const name = texture.getName() || texture.getURI().split("/").pop() || `Texture ${index + 1}`;
    const image = texture.getImage();
    const mime = texture.getMimeType();
    const slots = listTextureSlots(texture);
    const entry: GlbTexture = { name, slots, kind: null, codec: null, width: 0, height: 0, sourceWidth: 0, sourceHeight: 0, before: image?.byteLength ?? 0, after: image?.byteLength ?? 0, psnr: null };
    report.push(entry);
    progress(index, textures.length, name);
    if (mime === "image/ktx2") { entry.skipped = "Already KTX2"; continue; }
    if (!image?.byteLength) { entry.skipped = "No image data"; continue; }
    if (!READABLE.has(mime)) { entry.skipped = `${mime || "Unknown"} images aren’t supported`; continue; }
    if (!slots.length) { entry.skipped = "Not used by any material"; continue; }
    const kind = kindFromSlots(slots, getTextureColorSpace(texture) === "srgb");
    const codec = codecFor(kind, settings.preset);
    Object.assign(entry, { kind, codec });
    let decoded: Awaited<ReturnType<ImageDecoder>>;
    try { decoded = await decode(image, mime, (width, height) => fitSize(width, height, settings.maxSize, settings.rounding)); }
    catch { entry.skipped = "The image couldn’t be read"; continue; }
    const { raster } = decoded;
    // glTF puts the first row at the top, as KTX2 does, so never flip here.
    const bytes = encodeKtx2(encoder, raster, { kind, codec, settings, flipY: false });
    if (transcoder) {
      try { entry.psnr = psnr(raster.data, transcodeKtx2(transcoder, bytes).data, hasAlpha(raster.data)); } catch { entry.psnr = null; }
    }
    texture.setImage(bytes).setMimeType("image/ktx2");
    Object.assign(entry, { width: raster.width, height: raster.height, sourceWidth: decoded.sourceWidth, sourceHeight: decoded.sourceHeight, after: bytes.byteLength });
    converted++;
  }
  progress(textures.length, textures.length, "");
  if (converted) {
    doc.createExtension(KHRTextureBasisu).setRequired(true);
    // WebP and AVIF extensions no longer used by any texture would still be listed as required.
    for (const extension of doc.getRoot().listExtensionsUsed()) {
      const mime = IMAGE_EXTENSIONS[extension.extensionName];
      if (mime && !textures.some((texture) => texture.getMimeType() === mime)) extension.dispose();
    }
  }
  return report;
}
