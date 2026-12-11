/**
 * The KTX2 converter's core: what kind of texture an image is, how big to
 * make it, driving the Basis Universal encoder, reading KTX2 headers back
 * and decoding them with the Basis transcoder. No DOM, so the worker and the
 * Node tests share it.
 */

/** Color textures are stored as sRGB; normal maps and data maps (roughness, AO, masks) as linear. */
export type Kind = "color" | "normal" | "data";
export type Codec = "etc1s" | "uastc";
/** Balanced: ETC1S, except UASTC for normal maps. Smallest: ETC1S. Best quality: UASTC. */
export type Preset = "balanced" | "smallest" | "quality";
export type Rounding = "four" | "pow2" | "none";

export interface Ktx2Settings {
  preset: Preset;
  /** ETC1S quality, 1–255. */
  etc1sQuality: number;
  /** 0 fast, 1 normal, 2 thorough. */
  effort: number;
  /** UASTC rate–distortion strength (lambda); 0 is off. */
  rdo: number;
  mipmaps: boolean;
  /** Mipmaps wrap around the edges, for textures that tile. */
  tiling: boolean;
  /** Longest side; 0 keeps the size. */
  maxSize: number;
  rounding: Rounding;
  flipY: boolean;
}

export const KTX2_DEFAULTS: Ktx2Settings = { preset: "balanced", etc1sQuality: 128, effort: 1, rdo: 0, mipmaps: true, tiling: false, maxSize: 0, rounding: "four", flipY: false };

export const KTX2_LIMITS = {
  /** Basis Universal 2.x refuses more source texels than this per file. */
  pixels: 12 * 1024 * 1024,
  bytes: 256 * 1024 ** 2,
  files: 64,
};

const ETC1S_LEVELS = [1, 2, 4];
const UASTC_LEVELS = [1, 2, 3];

export const KIND_LABELS: Record<Kind, string> = { color: "Color (sRGB)", normal: "Normal map", data: "Data map (linear)" };
export const CODEC_LABELS: Record<Codec, string> = { etc1s: "ETC1S", uastc: "UASTC" };

const NORMAL = /(^|[^a-z])(normal|normals|nrm|nor|norm|nml|normalgl|normaldx)([^a-z]|$)|[_-]n$/i;
const DATA = /(^|[^a-z])(rough|roughness|metal|metallic|metalness|ao|occlusion|ambientocclusion|orm|arm|rma|mra|mask|masks|height|heightmap|disp|displacement|depth|gloss|glossiness|opacity|alpha|bump|cavity|curvature|thickness|transmission|sss|id)([^a-z]|$)|[_-](r|m|h|ao|mr|rm)$/i;

/** Guesses the kind from a file name such as "brick_Normal.png" or "rock-roughness.jpg". */
export function kindFromName(name: string): Kind {
  const stem = name.replace(/\.[^.]+$/, "").replace(/([a-z])([A-Z])/g, "$1_$2");
  if (NORMAL.test(stem)) return "normal";
  if (DATA.test(stem)) return "data";
  return "color";
}

/** The kind for a glTF texture, from the material slots that use it and its color space. */
export function kindFromSlots(slots: readonly string[], srgb: boolean): Kind {
  if (slots.some((slot) => /normal/i.test(slot))) return "normal";
  return srgb ? "color" : "data";
}

export function codecFor(kind: Kind, preset: Preset): Codec {
  if (preset === "quality") return "uastc";
  if (preset === "smallest") return "etc1s";
  return kind === "normal" ? "uastc" : "etc1s";
}

export interface Fit { width: number; height: number; reasons: ("max" | "limit" | "round")[] }

const roundSide = (value: number, rounding: Rounding) => rounding === "four" ? Math.max(4, Math.round(value / 4) * 4) : rounding === "pow2" ? 2 ** Math.max(0, Math.round(Math.log2(value))) : value;

/** The size to encode at: within the longest side asked for and the encoder's limit, rounded as asked. */
export function fitSize(width: number, height: number, maxSize: number, rounding: Rounding): Fit {
  const reasons: Fit["reasons"] = [];
  let w = width, h = height;
  if (maxSize > 0 && Math.max(w, h) > maxSize) {
    const scale = maxSize / Math.max(w, h);
    w = Math.max(1, Math.round(w * scale));
    h = Math.max(1, Math.round(h * scale));
    reasons.push("max");
  }
  for (let guard = 0; guard < 32; guard++) {
    const rw = roundSide(w, rounding), rh = roundSide(h, rounding);
    if (rw * rh <= KTX2_LIMITS.pixels) {
      if (rw !== w || rh !== h) reasons.push("round");
      w = rw; h = rh;
      break;
    }
    if (!reasons.includes("limit")) reasons.push("limit");
    w = Math.max(1, Math.round(w / 2));
    h = Math.max(1, Math.round(h / 2));
  }
  return { width: w, height: h, reasons };
}

export const mipCount = (width: number, height: number) => Math.floor(Math.log2(Math.max(width, height))) + 1;

/**
 * Bytes a texture takes on the GPU. `bits` is per pixel: 32 for plain RGBA,
 * 8 for the block formats Basis turns into (BC7, ASTC 4×4, ETC2 with alpha)
 * and 4 for BC1 or ETC1. Block formats round each level up to whole 4 × 4 blocks.
 */
export function gpuBytes(width: number, height: number, bits: number, mipmaps: boolean): number {
  let total = 0, w = width, h = height;
  for (;;) {
    total += bits >= 32 ? w * h * (bits / 8) : Math.ceil(w / 4) * Math.ceil(h / 4) * bits * 2;
    if (!mipmaps || (w === 1 && h === 1)) return total;
    w = Math.max(1, w >> 1);
    h = Math.max(1, h >> 1);
  }
}

export function hasAlpha(data: Uint8Array | Uint8ClampedArray): boolean {
  for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) return true;
  return false;
}

/** Peak signal-to-noise ratio in dB over RGB, and alpha too when asked; Infinity when identical. */
export function psnr(a: Uint8Array | Uint8ClampedArray, b: Uint8Array | Uint8ClampedArray, alpha = false): number {
  let sum = 0, count = 0;
  for (let i = 0; i < a.length; i += 4) {
    for (let c = 0; c < (alpha ? 4 : 3); c++) { const d = a[i + c] - b[i + c]; sum += d * d; }
    count += alpha ? 4 : 3;
  }
  return sum === 0 ? Infinity : 10 * Math.log10((255 * 255) / (sum / count));
}

export function ktx2Name(name: string): string {
  return `${name.replace(/\.[^.]+$/, "").replace(/[^A-Za-z0-9._-]+/g, "_") || "texture"}.ktx2`;
}

/** Makes names unique by adding -2, -3 … before the extension. */
export function uniqueNames(names: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return names.map((name) => {
    const key = name.toLowerCase();
    const count = (seen.get(key) ?? 0) + 1;
    seen.set(key, count);
    return count === 1 ? name : name.replace(/(\.[^.]+)?$/, `-${count}$1`);
  });
}

// ---------------------------------------------------------------------------
// Encoding

export interface Raster { width: number; height: number; data: Uint8Array }

/** The parts of the Basis encoder this uses. Newer setters are optional so an older build still works. */
export interface BasisEncoder {
  setCreateKTX2File(on: boolean): void;
  setTexType(type: number): void;
  setUASTC(on: boolean): void;
  setMipGen(on: boolean): void;
  setYFlip(on: boolean): void;
  setPerceptual(on: boolean): void;
  setQualityLevel(level: number): void;
  setKTX2UASTCSupercompression(on: boolean): void;
  setRDOUASTC(on: boolean): void;
  setRDOUASTCQualityScalar(lambda: number): void;
  setPackUASTCFlags(level: number): void;
  setSliceSourceImage(slice: number, data: Uint8Array, width: number, height: number, type: number): boolean | void;
  encode(output: Uint8Array): number;
  delete(): void;
  setDebug?(on: boolean): void;
  setKTX2AndBasisSRGBTransferFunc?(on: boolean): void;
  setKTX2SRGBTransferFunc?(on: boolean): void;
  setETC1SCompressionLevel?(level: number): void;
  setCompressionLevel?(level: number): void;
  setNormalMapPreset?(): void;
  setNormalMap?(): void;
  setMipSRGB?(on: boolean): void;
  setMipRenormalize?(on: boolean): void;
  setMipWrapping?(on: boolean): void;
}
export interface BasisModule { BasisEncoder: new () => BasisEncoder }

export interface EncodeJob { kind: Kind; codec: Codec; settings: Ktx2Settings; flipY?: boolean }

/** Encodes one RGBA image to a KTX2 file. */
export function encodeKtx2(module: BasisModule, image: Raster, { kind, codec, settings, flipY = settings.flipY }: EncodeJob): Uint8Array {
  if (image.width * image.height > KTX2_LIMITS.pixels) throw new Error(`${image.width} × ${image.height} is over the encoder’s 12-megapixel limit.`);
  const encoder = new module.BasisEncoder();
  try {
    encoder.setDebug?.(false);
    encoder.setCreateKTX2File(true);
    encoder.setTexType(0);
    encoder.setUASTC(codec === "uastc");
    encoder.setMipGen(settings.mipmaps);
    encoder.setYFlip(flipY);
    const srgb = kind === "color";
    if (encoder.setKTX2AndBasisSRGBTransferFunc) encoder.setKTX2AndBasisSRGBTransferFunc(srgb);
    else encoder.setKTX2SRGBTransferFunc?.(srgb);
    if (kind === "normal") {
      if (encoder.setNormalMapPreset) encoder.setNormalMapPreset();
      else encoder.setNormalMap?.();
      encoder.setMipRenormalize?.(true);
    }
    // Set after the preset, which may change them.
    encoder.setPerceptual(srgb);
    encoder.setMipSRGB?.(srgb);
    encoder.setMipWrapping?.(settings.tiling);
    const effort = Math.max(0, Math.min(2, Math.round(settings.effort)));
    if (codec === "etc1s") {
      encoder.setQualityLevel(Math.max(1, Math.min(255, Math.round(settings.etc1sQuality))));
      if (encoder.setETC1SCompressionLevel) encoder.setETC1SCompressionLevel(ETC1S_LEVELS[effort]);
      else encoder.setCompressionLevel?.(ETC1S_LEVELS[effort]);
    } else {
      encoder.setPackUASTCFlags(UASTC_LEVELS[effort]);
      encoder.setKTX2UASTCSupercompression(true);
      if (settings.rdo > 0) { encoder.setRDOUASTC(true); encoder.setRDOUASTCQualityScalar(settings.rdo); }
    }
    if (encoder.setSliceSourceImage(0, image.data, image.width, image.height, 0) === false) throw new Error("The encoder didn’t accept this image.");
    let capacity = Math.ceil(image.width * image.height * 4 * (settings.mipmaps ? 4 / 3 : 1)) + 65536;
    for (let attempt = 0; attempt < 2; attempt++, capacity *= 2) {
      const output = new Uint8Array(capacity);
      const length = encoder.encode(output);
      if (length > 0) return output.slice(0, length);
    }
    throw new Error("The encoder couldn’t compress this image.");
  } finally { encoder.delete(); }
}

// ---------------------------------------------------------------------------
// Reading KTX2 files back

export interface Ktx2Header {
  width: number;
  height: number;
  levels: number;
  layers: number;
  faces: number;
  /** 0 none, 1 BasisLZ (ETC1S), 2 Zstandard, 3 zlib. */
  supercompression: number;
  codec: Codec | null;
  srgb: boolean;
  keyValue: Record<string, string>;
}

const MAGIC = [0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a];

export function readKtx2Header(bytes: Uint8Array): Ktx2Header {
  if (bytes.length < 80 || MAGIC.some((value, index) => bytes[index] !== value)) throw new Error("This isn’t a KTX2 file.");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u32 = (offset: number) => view.getUint32(offset, true);
  const dfd = u32(48), kvdOffset = u32(56), kvdLength = u32(60);
  const model = bytes[dfd + 12], transfer = bytes[dfd + 14];
  const keyValue: Record<string, string> = {};
  const text = new TextDecoder();
  for (let at = kvdOffset; at + 4 <= kvdOffset + kvdLength;) {
    const length = u32(at);
    const entry = bytes.subarray(at + 4, at + 4 + length);
    const split = entry.indexOf(0);
    if (split > 0) keyValue[text.decode(entry.subarray(0, split))] = text.decode(entry.subarray(split + 1)).replace(/\0+$/, "");
    at += 4 + length + ((4 - (length % 4)) % 4);
  }
  return {
    width: u32(20), height: u32(24), layers: u32(32), faces: u32(36), levels: Math.max(1, u32(40)), supercompression: u32(44),
    codec: model === 163 ? "etc1s" : model === 166 ? "uastc" : null,
    srgb: transfer === 2,
    keyValue,
  };
}

/** The parts of the Basis transcoder (three.js ships it) this uses. */
export interface TranscoderModule {
  KTX2File: new (data: Uint8Array) => {
    isValid(): boolean;
    getWidth(): number;
    getHeight(): number;
    startTranscoding(): boolean;
    getImageTranscodedSizeInBytes(level: number, layer: number, face: number, format: number): number;
    transcodeImage(output: Uint8Array, level: number, layer: number, face: number, format: number, unused: number, channel0: number, channel1: number): number | boolean;
    close(): void;
    delete(): void;
  };
}

const RGBA32 = 13;

/** Decodes a KTX2 file's top level to plain RGBA, to compare with the source. */
export function transcodeKtx2(module: TranscoderModule, bytes: Uint8Array): Raster {
  const file = new module.KTX2File(bytes);
  try {
    if (!file.isValid() || !file.startTranscoding()) throw new Error("The KTX2 file couldn’t be decoded.");
    const width = file.getWidth(), height = file.getHeight();
    const data = new Uint8Array(file.getImageTranscodedSizeInBytes(0, 0, 0, RGBA32));
    if (!file.transcodeImage(data, 0, 0, 0, RGBA32, 0, -1, -1)) throw new Error("The KTX2 file couldn’t be decoded.");
    return { width, height, data };
  } finally { file.close(); file.delete(); }
}
