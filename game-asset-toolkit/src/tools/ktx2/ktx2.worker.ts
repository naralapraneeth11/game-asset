import { BrowserBasisEncoder } from "ktx2-encoder";
import { createIO } from "../3d-converter/optimize";
import { usedExtensions } from "../3d-converter/model";
import { serveJob } from "../game-kit/job";
import { decodeExact, flipRows, rasterToBitmap } from "../game-kit/pixels";
import { compressTextures, type GlbTexture } from "./glb";
import { KTX2_LIMITS, codecFor, encodeKtx2, fitSize, gpuBytes, hasAlpha, ktx2Name, psnr, readKtx2Header, transcodeKtx2, uniqueNames, type BasisModule, type Codec, type Kind, type Ktx2Settings, type TranscoderModule } from "./ktx2";

export interface ImageOutput {
  /** Position in the request's file list. */
  index: number;
  name: string;
  source: string;
  kind: Kind;
  codec: Codec;
  width: number;
  height: number;
  sourceWidth: number;
  sourceHeight: number;
  levels: number;
  alpha: boolean;
  srgb: boolean;
  before: number;
  after: number;
  psnr: number | null;
  /** GPU memory as an uncompressed texture, and the most the KTX2 one takes. */
  gpuBefore: number;
  gpuAfter: number;
  ms: number;
  bytes: Uint8Array;
}
export interface GlbOutput { name: string; before: number; after: number; bytes: Uint8Array; textures: GlbTexture[]; gpuBefore: number; gpuAfter: number }
export interface PreviewOutput { before: ImageBitmap; after: ImageBitmap; width: number; height: number }

export type Ktx2Request =
  | { mode: "images"; files: File[]; kinds: Kind[]; settings: Ktx2Settings }
  | { mode: "glb"; file: File; settings: Ktx2Settings }
  | { mode: "preview"; source: File; bytes: Uint8Array; settings: Ktx2Settings };
export type Ktx2Result =
  | { images: ImageOutput[]; failed: { name: string; message: string }[] }
  | { glb: GlbOutput }
  | { preview: PreviewOutput };

/** The transcoder three.js ships, copied to public/ by the 3D converter's prepare script. */
const BASIS_PATH = "/tools/3d-converter/basis/";

let encoder: Promise<BasisModule> | null = null;
const loadEncoder = () => (encoder ??= (async () => {
  // The encoder logs a line per mip level and binds console.log as it starts, so give it a silent one.
  const log = console.log;
  console.log = () => {};
  try { return await (new BrowserBasisEncoder().init() as unknown as Promise<BasisModule>); }
  finally { console.log = log; }
})().catch((error: unknown) => { encoder = null; throw error; }));

let transcoder: Promise<TranscoderModule | null> | null = null;
/** The transcoder only checks the result, so a failure to load it leaves PSNR blank instead of failing the job. */
const loadTranscoder = () => (transcoder ??= (async () => {
  try {
    const [script, wasm] = await Promise.all([
      fetch(`${BASIS_PATH}basis_transcoder.js`).then((response) => { if (!response.ok) throw new Error(); return response.text(); }),
      fetch(`${BASIS_PATH}basis_transcoder.wasm`).then((response) => { if (!response.ok) throw new Error(); return response.arrayBuffer(); }),
    ]);
    // An Emscripten script that defines a global BASIS factory, as three.js's KTX2Loader runs it.
    const factory = new Function(`${script}\nreturn BASIS;`)() as (options: { wasmBinary: ArrayBuffer }) => Promise<TranscoderModule & { initializeBasis(): void }>;
    const basis = await factory({ wasmBinary: wasm });
    basis.initializeBasis();
    return basis;
  } catch { return null; }
})());

const decode = decodeExact;
const toBitmap = rasterToBitmap;

serveJob<Ktx2Request, Ktx2Result>(async (request, progress) => {
  if (request.mode === "preview") {
    const [decoder, { raster }] = await Promise.all([loadTranscoder(), decode(request.source, () => { const header = readKtx2Header(request.bytes); return { width: header.width, height: header.height, reasons: [] }; })]);
    if (!decoder) throw new Error("The preview decoder couldn’t load. The KTX2 files are fine.");
    let after = transcodeKtx2(decoder, request.bytes);
    if (request.settings.flipY) after = flipRows(after);
    const [before, afterBitmap] = await Promise.all([toBitmap(raster), toBitmap(after)]);
    return { result: { preview: { before, after: afterBitmap, width: raster.width, height: raster.height } }, transfer: [before, afterBitmap] };
  }

  if (request.mode === "glb") {
    const { file, settings } = request;
    if (file.size > KTX2_LIMITS.bytes) throw new Error("Choose a GLB up to 256 MB.");
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (new DataView(bytes.buffer).getUint32(0, true) !== 0x46546c67) throw new Error("This isn’t a GLB file. Export your model as binary glTF (.glb).");
    if (usedExtensions({ kind: "glb", bytes }).includes("KHR_draco_mesh_compression")) throw new Error("This model uses Draco mesh compression, which this tool can’t rewrite. Export it without Draco, then compress the textures here.");
    progress(0.02, "Loading the encoder");
    const [basis, check, io] = await Promise.all([loadEncoder(), loadTranscoder(), createIO()]);
    let doc;
    try { doc = await io.readBinary(bytes); } catch { throw new Error("This GLB couldn’t be read. It may be damaged."); }
    let gpuBefore = 0, gpuAfter = 0;
    const textures = await compressTextures(doc, basis, check, (image, mime, fit) => decode(new Blob([image as BlobPart], { type: mime }), fit), settings, (done, total, name) => progress(0.05 + (0.9 * done) / Math.max(1, total), name ? `Compressing ${name}` : "Writing the GLB"));
    for (const texture of textures) if (texture.codec) {
      gpuBefore += gpuBytes(texture.sourceWidth, texture.sourceHeight, 32, settings.mipmaps);
      gpuAfter += gpuBytes(texture.width, texture.height, 8, settings.mipmaps);
    }
    if (!textures.some((texture) => texture.codec)) throw new Error(textures.length ? "None of this model’s textures could be compressed. They may already be KTX2." : "This model has no textures to compress.");
    const out = await io.writeBinary(doc);
    return { result: { glb: { name: file.name.replace(/\.glb$/i, "") + ".glb", before: file.size, after: out.byteLength, bytes: out, textures, gpuBefore, gpuAfter } }, transfer: [out.buffer] };
  }

  const { files, kinds, settings } = request;
  progress(0.01, "Loading the encoder");
  const [basis, check] = await Promise.all([loadEncoder(), loadTranscoder()]);
  const names = uniqueNames(files.map((file) => ktx2Name(file.name)));
  const images: ImageOutput[] = [], failed: { name: string; message: string }[] = [];
  for (const [index, file] of files.entries()) {
    progress(0.03 + (0.95 * index) / files.length, `Compressing ${file.name}${files.length > 1 ? ` (${index + 1} of ${files.length})` : ""}`);
    try {
      if (!file.size || file.size > KTX2_LIMITS.bytes) throw new Error("Choose an image up to 256 MB.");
      let decoded;
      try { decoded = await decode(file, (width, height) => fitSize(width, height, settings.maxSize, settings.rounding)); }
      catch (error) { throw error instanceof Error && /keep textures/.test(error.message) ? error : new Error("This image couldn’t be read. Use a PNG, JPEG or WebP."); }
      const { raster, sourceWidth, sourceHeight } = decoded;
      const kind = kinds[index], codec = codecFor(kind, settings.preset);
      const started = performance.now();
      const bytes = encodeKtx2(basis, raster, { kind, codec, settings });
      const ms = performance.now() - started;
      const alpha = hasAlpha(raster.data);
      let quality: number | null = null;
      if (check) {
        try {
          let decodedBack = transcodeKtx2(check, bytes);
          if (settings.flipY) decodedBack = flipRows(decodedBack);
          quality = psnr(raster.data, decodedBack.data, alpha);
        } catch { quality = null; }
      }
      const header = readKtx2Header(bytes);
      images.push({
        index, name: names[index], source: file.name, kind, codec, width: raster.width, height: raster.height, sourceWidth, sourceHeight, levels: header.levels, alpha, srgb: header.srgb,
        before: file.size, after: bytes.byteLength, psnr: quality,
        gpuBefore: gpuBytes(sourceWidth, sourceHeight, 32, settings.mipmaps), gpuAfter: gpuBytes(raster.width, raster.height, 8, settings.mipmaps),
        ms, bytes,
      });
    } catch (error) {
      failed.push({ name: file.name, message: error instanceof Error && error.message ? error.message : "This image couldn’t be compressed." });
    }
  }
  if (!images.length) throw new Error(failed.length === 1 ? `${failed[0].name}: ${failed[0].message}` : "None of the images could be compressed. Use PNG, JPEG or WebP files.");
  return { result: { images, failed }, transfer: images.map((image) => image.bytes.buffer) };
}, "The texture couldn’t be compressed. Try a smaller image.");
