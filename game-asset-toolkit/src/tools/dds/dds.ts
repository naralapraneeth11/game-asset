/**
 * The DDS Converter's core: which format to write, how to split work across
 * workers, TGA reading and writing, and the viewer's channel views. No DOM,
 * so workers and Node tests share it.
 */

import type { Kind } from "../ktx2/ktx2";
import type { DdsFormat, DdsKind, MipMode } from "./engine";

export interface FormatSpec {
  label: string;
  detail: string;
  /** Bits per pixel on disk and on the GPU. */
  bits: number;
  /** The FourCC a legacy (DX9) header uses, or null when the format needs DX10. */
  legacy: string | null;
  /** Whether a DX10 header can mark it sRGB. */
  srgb: boolean;
  block: boolean;
}

export const FORMATS: Record<DdsFormat, FormatSpec> = {
  bc1: { label: "BC1 (DXT1)", detail: "Color without alpha, or with on/off cutout alpha", bits: 4, legacy: "DXT1", srgb: true, block: true },
  bc2: { label: "BC2 (DXT3)", detail: "Color with stepped alpha, for older games", bits: 8, legacy: "DXT3", srgb: true, block: true },
  bc3: { label: "BC3 (DXT5)", detail: "Color with smooth alpha", bits: 8, legacy: "DXT5", srgb: true, block: true },
  bc4: { label: "BC4 (ATI1)", detail: "One channel: roughness, height, masks", bits: 4, legacy: "ATI1", srgb: false, block: true },
  bc5: { label: "BC5 (ATI2 / 3Dc)", detail: "Two channels: normal maps (X and Y)", bits: 8, legacy: "ATI2", srgb: false, block: true },
  bc7: { label: "BC7", detail: "Best-quality color, with or without alpha", bits: 8, legacy: null, srgb: true, block: true },
  bgra8: { label: "BGRA8 (uncompressed)", detail: "No loss; four times the size of BC7", bits: 32, legacy: "A8R8G8B8", srgb: true, block: false },
  rgba8: { label: "RGBA8 (uncompressed)", detail: "No loss; four times the size of BC7", bits: 32, legacy: "A8B8G8R8", srgb: true, block: false },
  r8: { label: "R8 (uncompressed)", detail: "One channel without loss", bits: 8, legacy: "L8", srgb: false, block: false },
  rg8: { label: "RG8 (uncompressed)", detail: "Two channels without loss", bits: 16, legacy: null, srgb: false, block: false },
};

/** The order formats appear in the picker. */
export const FORMAT_ORDER: DdsFormat[] = ["bc7", "bc1", "bc3", "bc4", "bc5", "bc2", "bgra8", "rgba8"];

export type Quality = 0 | 1 | 2;

export interface DdsSettings {
  /** "auto" picks per texture from its kind, alpha and header style. */
  format: "auto" | DdsFormat;
  quality: Quality;
  mipmaps: boolean;
  /** Write a DX9 header with a FourCC, which older games and tools need. */
  legacy: boolean;
  /** Mark color textures as sRGB (DX10 headers only). */
  srgb: boolean;
  /** Longest side; 0 keeps the size. */
  maxSize: number;
  rounding: "four" | "pow2" | "none";
  /** Keep alpha-tested cutouts (leaves, fences) from thinning out in the distance. */
  cutout: boolean;
  /** Mipmaps wrap around the edges, for textures that repeat. */
  tiling: boolean;
}

export const DDS_DEFAULTS: DdsSettings = { format: "auto", quality: 1, mipmaps: true, legacy: false, srgb: true, maxSize: 0, rounding: "four", cutout: false, tiling: false };

export const DDS_LIMITS = { bytes: 256 * 1024 ** 2, files: 64, side: 8192 };

export interface Resolved {
  format: DdsFormat;
  srgb: boolean;
  /** How mipmaps are filtered. */
  mode: MipMode;
  /** Premultiply straight alpha while filtering mipmaps. */
  straightAlpha: boolean;
  /** Weigh errors the way eyes see them (color) or evenly (data). */
  perceptual: boolean;
}

/**
 * The format and handling for one texture. Auto picks BC7 for color (BC1 or
 * BC3 with a legacy header), BC5 for normal maps and BC4 for grayscale data.
 * An explicit format the header can't hold falls back to the closest one.
 */
export function resolve(kind: Kind, info: { alpha: boolean; gray: boolean }, settings: Pick<DdsSettings, "format" | "legacy" | "srgb">): Resolved {
  let format: DdsFormat;
  if (settings.format !== "auto") format = settings.format;
  else if (kind === "normal") format = "bc5";
  else if (kind === "data" && info.gray) format = "bc4";
  else format = settings.legacy ? (info.alpha ? "bc3" : "bc1") : "bc7";
  if (settings.legacy && !FORMATS[format].legacy) format = format === "rg8" ? "bgra8" : info.alpha ? "bc3" : "bc1";
  const color = kind === "color";
  return {
    format,
    srgb: color && settings.srgb && !settings.legacy && FORMATS[format].srgb,
    mode: kind === "normal" ? "normal" : color ? "color" : "data",
    straightAlpha: color,
    perceptual: color,
  };
}

/** Whether every pixel is gray (R = G = B). */
export function isGray(data: Uint8Array | Uint8ClampedArray): boolean {
  for (let i = 0; i < data.length; i += 4) if (data[i] !== data[i + 1] || data[i] !== data[i + 2]) return false;
  return true;
}

export function hasAlpha(data: Uint8Array | Uint8ClampedArray): boolean {
  for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) return true;
  return false;
}

export interface Strip { level: number; y: number; height: number }

/**
 * Splits mip levels into strips of whole block rows, about `pixels` each, so
 * several workers can compress one texture. Block rows are independent, so
 * the strips' output joins into exactly what one pass would write.
 */
export function planStrips(width: number, height: number, levels: number, pixels = 1 << 18): Strip[] {
  const strips: Strip[] = [];
  for (let level = 0; level < levels; level++) {
    const w = Math.max(1, width >> level), h = Math.max(1, height >> level);
    const rows = Math.max(4, Math.floor(pixels / w / 4) * 4);
    for (let y = 0; y < h; y += rows) strips.push({ level, y, height: Math.min(rows, h - y) });
  }
  return strips;
}

export function ddsName(name: string): string {
  return `${name.replace(/\.[^.]+$/, "").replace(/[^A-Za-z0-9._-]+/g, "_") || "texture"}.dds`;
}

// ---------------------------------------------------------------------------
// Reading DDS files: what each surface is called and how it's shown.

const FACES = ["px", "nx", "py", "ny", "pz", "nz"];

/** A file name for one exported surface, such as "sky_px.png" or "rock_mip2.png". */
export function surfaceName(base: string, kind: DdsKind, layer: number, layers: number, mip: number, extension: string): string {
  const stem = base.replace(/\.[^.]+$/, "");
  let part = "";
  if (kind === "cube" || kind === "partial-cube") part = `_${FACES[layer] ?? layer}`;
  else if (kind === "cube-array") part = `_${Math.floor(layer / 6)}_${FACES[layer % 6]}`;
  else if (kind === "volume") part = `_z${String(layer).padStart(String(layers - 1).length, "0")}`;
  else if (layers > 1) part = `_${String(layer).padStart(String(layers - 1).length, "0")}`;
  return `${stem}${part}${mip ? `_mip${mip}` : ""}.${extension}`;
}

export type Channel = "rgba" | "rgb" | "r" | "g" | "b" | "a";

/** One view of decoded pixels: all channels, color without alpha, or one channel as gray. */
export function channelView(data: Uint8Array, channel: Channel): Uint8Array {
  if (channel === "rgba") return data;
  const out = new Uint8Array(data.length);
  const pick = { r: 0, g: 1, b: 2, a: 3 }[channel as "r" | "g" | "b" | "a"];
  for (let i = 0; i < data.length; i += 4) {
    if (channel === "rgb") { out[i] = data[i]; out[i + 1] = data[i + 1]; out[i + 2] = data[i + 2]; }
    else out[i] = out[i + 1] = out[i + 2] = data[i + pick];
    out[i + 3] = 255;
  }
  return out;
}

/** Rebuilds a normal map's blue channel from red and green (BC5 and ATI2 store only X and Y). */
export function rebuildNormalZ(data: Uint8Array): Uint8Array {
  const out = data.slice();
  for (let i = 0; i < out.length; i += 4) {
    const x = out[i] / 127.5 - 1, y = out[i + 1] / 127.5 - 1;
    out[i + 2] = Math.round((Math.sqrt(Math.max(0, 1 - x * x - y * y)) * 0.5 + 0.5) * 255);
    out[i + 3] = 255;
  }
  return out;
}

/** Whether a stored format is a two-channel one whose blue a normal map needs rebuilt. */
export const isTwoChannel = (format: string) => /BC5|ATI2|R8G8_|BC5U|BC5S/i.test(format);
/** Whether a stored format has one channel, which reads back as gray. */
export const isOneChannel = (format: string) => /BC4|ATI1|^R8_|R8_UNORM|BC4U|BC4S|^L8/i.test(format);

export function psnr(a: Uint8Array | Uint8ClampedArray, b: Uint8Array | Uint8ClampedArray, channels: readonly number[] = [0, 1, 2]): number {
  let sum = 0, count = 0;
  for (let i = 0; i < a.length; i += 4) for (const c of channels) { const d = a[i + c] - b[i + c]; sum += d * d; count++; }
  return sum === 0 ? Infinity : 10 * Math.log10((255 * 255) / (sum / count));
}

/** The channels a format keeps, for measuring its quality. */
export function measuredChannels(format: DdsFormat, alpha: boolean): number[] {
  if (format === "bc4" || format === "r8") return [0];
  if (format === "bc5" || format === "rg8") return [0, 1];
  return alpha && format !== "bc1" ? [0, 1, 2, 3] : [0, 1, 2];
}

// ---------------------------------------------------------------------------
// TGA, which modders often keep their textures in.

export interface Raster { width: number; height: number; data: Uint8Array }

/** Reads a Truevision TGA: true-color, grayscale or color-mapped, plain or run-length encoded. */
export function decodeTga(bytes: Uint8Array): Raster {
  if (bytes.length < 18) throw new Error("This TGA file is too short.");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const idLength = bytes[0], mapType = bytes[1], type = bytes[2];
  const mapFirst = view.getUint16(3, true), mapLength = view.getUint16(5, true), mapDepth = bytes[7];
  const width = view.getUint16(12, true), height = view.getUint16(14, true), depth = bytes[16], descriptor = bytes[17];
  const base = type & ~8, rle = (type & 8) !== 0;
  if (![1, 2, 3].includes(base) || !width || !height) throw new Error("This TGA type isn’t supported. Use true-color, grayscale or color-mapped TGA.");
  if (base === 1 && (mapType !== 1 || ![15, 16, 24, 32].includes(mapDepth) || depth !== 8)) throw new Error("This color-mapped TGA isn’t supported.");
  if (base === 2 && ![15, 16, 24, 32].includes(depth)) throw new Error(`${depth}-bit TGA isn’t supported.`);
  if (base === 3 && depth !== 8 && depth !== 16) throw new Error(`${depth}-bit grayscale TGA isn’t supported.`);
  const alphaBits = descriptor & 15;
  let at = 18 + idLength;
  const pixel = (source: Uint8Array, offset: number, bits: number, out: Uint8Array, o: number, gray: boolean) => {
    if (gray) { out[o] = out[o + 1] = out[o + 2] = source[offset]; out[o + 3] = bits === 16 ? source[offset + 1] : 255; return; }
    if (bits === 15 || bits === 16) {
      const v = source[offset] | (source[offset + 1] << 8);
      out[o] = ((v >> 10) & 31) * 255 / 31; out[o + 1] = ((v >> 5) & 31) * 255 / 31; out[o + 2] = (v & 31) * 255 / 31;
      out[o + 3] = bits === 16 && alphaBits ? (v & 0x8000 ? 255 : 0) : 255;
      return;
    }
    out[o] = source[offset + 2]; out[o + 1] = source[offset + 1]; out[o + 2] = source[offset];
    out[o + 3] = bits === 32 && alphaBits ? source[offset + 3] : 255;
  };
  let palette: Uint8Array | null = null;
  if (mapType === 1) {
    const entry = Math.ceil(mapDepth / 8);
    if (base === 1) {
      palette = new Uint8Array((mapFirst + mapLength) * 4);
      for (let i = 0; i < mapLength; i++) pixel(bytes, at + i * entry, mapDepth, palette, (mapFirst + i) * 4, false);
    }
    at += mapLength * entry;
  }
  const size = Math.ceil(depth / 8), count = width * height;
  const raw = new Uint8Array(count * size);
  if (!rle) {
    if (at + raw.length > bytes.length) throw new Error("This TGA file is cut short.");
    raw.set(bytes.subarray(at, at + raw.length));
  } else {
    let filled = 0;
    while (filled < count) {
      if (at >= bytes.length) throw new Error("This TGA file is cut short.");
      const header = bytes[at++], run = (header & 127) + 1;
      if (filled + run > count) throw new Error("This TGA file is damaged.");
      if (header & 128) {
        const value = bytes.subarray(at, at + size);
        for (let i = 0; i < run; i++) raw.set(value, (filled + i) * size);
        at += size;
      } else {
        raw.set(bytes.subarray(at, at + run * size), filled * size);
        at += run * size;
      }
      filled += run;
    }
  }
  const data = new Uint8Array(count * 4);
  const right = (descriptor & 16) !== 0, top = (descriptor & 32) !== 0;
  for (let y = 0; y < height; y++) {
    const row = top ? y : height - 1 - y;
    for (let x = 0; x < width; x++) {
      const column = right ? width - 1 - x : x;
      const source = (y * width + x) * size, o = (row * width + column) * 4;
      if (base === 1) {
        const index = depth === 8 ? raw[source] : raw[source] | (raw[source + 1] << 8);
        if (!palette || index * 4 + 3 >= palette.length) throw new Error("This TGA uses colors outside its palette.");
        data.set(palette.subarray(index * 4, index * 4 + 4), o);
      } else pixel(raw, source, depth, data, o, base === 3);
    }
  }
  return { width, height, data };
}

/** Writes an uncompressed 32-bit TGA, top row first, with 8 alpha bits. */
export function encodeTga({ width, height, data }: Raster): Uint8Array {
  const out = new Uint8Array(18 + width * height * 4);
  out[2] = 2;
  out[12] = width & 255; out[13] = width >> 8;
  out[14] = height & 255; out[15] = height >> 8;
  out[16] = 32;
  out[17] = 8 | 32;
  for (let i = 0, o = 18; i < data.length; i += 4, o += 4) {
    out[o] = data[i + 2]; out[o + 1] = data[i + 1]; out[o + 2] = data[i]; out[o + 3] = data[i + 3];
  }
  return out;
}
