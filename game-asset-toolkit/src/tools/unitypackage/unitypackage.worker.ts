/// <reference lib="webworker" />
/**
 * Reads a .unitypackage as it streams off disk, builds ZIPs of the chosen
 * files, and decodes TGA, PSD and TIFF textures for previews and GLB conversion.
 */

import { Gunzip, Zip, ZipDeflate, ZipPassThrough } from "fflate";
import { serveJob } from "../game-kit/job";
import { decodeTga } from "../dds/dds";
import { decodePsd, isPsd } from "./psd";
import { TiffEngine } from "./tiff";
import { TarError } from "./tar";
import { PackageReader, extensionOf, safePath, type OutputFile, type UnityPackage } from "./unitypackage";

export type UnitypackageRequest =
  | { mode: "open"; file: File }
  | { mode: "zip"; files: OutputFile[] }
  | { mode: "image"; blob: Blob; name: string };

export type UnitypackageResult =
  | { mode: "open"; package: UnityPackage }
  | { mode: "zip"; blob: Blob; files: number }
  | { mode: "image"; bitmap: ImageBitmap; width: number; height: number; note: string };

/** Without ZIP64, a ZIP holds at most 65,535 files and 4 GiB. */
export const ZIP_LIMITS = { files: 65_000, bytes: 4_000_000_000 } as const;
const MAX_IMAGE_BYTES = 512 * 1024 * 1024;

const DAMAGED = "This package is cut short or damaged. Download it again and retry.";

async function sniff(file: File): Promise<"gzip" | "tar"> {
  const head = new Uint8Array(await file.slice(0, 512).arrayBuffer());
  if (head[0] === 0x1f && head[1] === 0x8b) return "gzip";
  if (head.length >= 263 && String.fromCharCode(...head.subarray(257, 262)) === "ustar") return "tar";
  if (head[0] === 0x50 && head[1] === 0x4b) throw new Error("This is a ZIP file, not a .unitypackage. Unzip it first; the package may be inside.");
  if (head[0] === 0x38 && head[1] === 0x42 && head[2] === 0x50 && head[3] === 0x53) throw new Error("This is a Photoshop file, not a .unitypackage.");
  throw new Error("This isn't a .unitypackage file. Packages exported from Unity or bought on the Asset Store end in .unitypackage.");
}

/** File bytes as they are read, reporting how far through the file they are. */
function counted(file: File, onRead: (bytes: number) => void): ReadableStream<Uint8Array> {
  let read = 0;
  return file.stream().pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) { read += chunk.byteLength; onRead(read); controller.enqueue(chunk); },
  }));
}

async function pump(stream: ReadableStream<Uint8Array>, push: (chunk: Uint8Array) => void, done: () => boolean) {
  const reader = stream.getReader();
  try {
    while (true) {
      const { value, done: ended } = await reader.read();
      if (ended) return;
      push(value);
      // Data after the archive's end marker (padding some tools add) is never needed.
      if (done()) return;
    }
  } finally { reader.cancel().catch(() => undefined); }
}

/** Gunzips with fflate, which also reads packages made of several gzip members. */
async function gunzipFallback(file: File, reader: PackageReader, onRead: (bytes: number) => void) {
  let failure: unknown = null;
  const gunzip = new Gunzip((chunk) => { try { reader.push(chunk); } catch (error) { failure ??= error; } });
  await pump(counted(file, onRead), (chunk) => { gunzip.push(chunk, false); if (failure) throw failure; }, () => false);
  gunzip.push(new Uint8Array(0), true);
  if (failure) throw failure;
}

async function open(file: File, progress: (value: number, label: string) => void): Promise<UnityPackage> {
  const format = await sniff(file);
  let last = 0;
  const onRead = (bytes: number) => {
    const value = file.size ? bytes / file.size : 1;
    if (value - last >= 0.01 || value === 1) { last = value; progress(value * 0.98, "Reading the package"); }
  };
  const attempt = async (native: boolean) => {
    const reader = new PackageReader();
    if (format === "tar") await pump(counted(file, onRead), (chunk) => reader.push(chunk), () => reader.ended);
    else if (native && typeof DecompressionStream === "function") {
      try {
        await pump((counted(file, onRead) as ReadableStream<BufferSource>).pipeThrough(new DecompressionStream("gzip")) as ReadableStream<Uint8Array>, (chunk) => reader.push(chunk), () => reader.ended);
      } catch (error) {
        // The browser rejects bytes after the gzip stream; harmless once the archive has ended.
        if (error instanceof TarError || !reader.ended) throw error;
      }
    } else await gunzipFallback(file, reader, onRead);
    return reader.finish(file.name, file.size);
  };
  try {
    try { return await attempt(true); }
    catch (error) {
      // A package of several gzip members ends early in some browsers' decoders; fflate reads them all.
      if (format === "gzip" && !(error instanceof TarError && error.code !== "truncated")) {
        last = 0;
        return await attempt(false);
      }
      throw error;
    }
  } catch (error) {
    if (error instanceof TarError) {
      if (error.code === "not-tar") throw new Error("This file is gzipped but isn't a .unitypackage: there's no tar archive inside.");
      throw new Error(DAMAGED);
    }
    if (error instanceof RangeError || (error instanceof DOMException && error.name === "QuotaExceededError")) throw new Error("This package is too large for the browser's memory. Close other tabs and retry, or use Chrome or Edge, which keep large files on disk.");
    if (error instanceof Error && /^This /.test(error.message)) throw error;
    throw new Error(DAMAGED);
  }
}

async function zip(files: OutputFile[], progress: (value: number, label: string) => void): Promise<{ blob: Blob; files: number }> {
  if (!files.length) throw new Error("Select at least one file.");
  const total = files.reduce((sum, file) => sum + file.blob.size, 0);
  if (files.length > ZIP_LIMITS.files || total > ZIP_LIMITS.bytes) throw new Error("That's more than one ZIP can hold (65,000 files or 4 GB). Select fewer files, or save them to a folder.");
  const parts: Blob[] = [];
  let pending: Uint8Array[] = [], pendingBytes = 0, failure: Error | null = null, done = 0;
  const flush = () => { if (pending.length) { parts.push(new Blob(pending as BlobPart[])); pending = []; pendingBytes = 0; } };
  const archive = new Zip((error, chunk) => {
    if (error) { failure = error; return; }
    pending.push(chunk); pendingBytes += chunk.byteLength;
    if (pendingBytes >= 16 * 1024 * 1024) flush();
  });
  const names = new Set<string>();
  let last = 0;
  try {
    for (const file of files) {
      const safe = safePath(file.path);
      let name = safe, n = 2;
      while (names.has(name.toLowerCase())) {
        const slash = safe.lastIndexOf("/"), dot = safe.lastIndexOf(".");
        name = dot > slash + 1 ? `${safe.slice(0, dot)} (${n})${safe.slice(dot)}` : `${safe} (${n})`;
        n++;
      }
      names.add(name.toLowerCase());
      const entry = file.deflate && file.blob.size > 0 ? new ZipDeflate(name, { level: 6 }) : new ZipPassThrough(name);
      archive.add(entry);
      const reader = file.blob.stream().getReader();
      try {
        while (true) {
          const { value, done: ended } = await reader.read();
          if (ended) break;
          entry.push(value, false);
          if (failure) throw failure;
          done += value.byteLength;
          const fraction = total ? done / total : 1;
          if (fraction - last >= 0.005) { last = fraction; progress(fraction, "Building the ZIP"); }
        }
        entry.push(new Uint8Array(0), true);
      } finally { reader.releaseLock(); }
    }
    archive.end();
    if (failure) throw failure;
    flush();
    return { blob: new Blob(parts, { type: "application/zip" }), files: files.length };
  } catch (error) {
    archive.terminate();
    if (error instanceof RangeError) throw new Error("The ZIP is too large for the browser's memory. Select fewer files, or save them to a folder.");
    throw error;
  }
}

async function image(blob: Blob, name: string): Promise<{ bitmap: ImageBitmap; width: number; height: number; note: string }> {
  if (blob.size > MAX_IMAGE_BYTES) throw new Error("This image is too large to preview.");
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const ext = extensionOf(name);
  let width: number, height: number, rgba: Uint8ClampedArray, note = "";
  if (ext === "psd" || ext === "psb" || isPsd(bytes)) {
    const psd = decodePsd(bytes);
    ({ width, height } = psd); rgba = psd.data;
    if (!psd.merged) note = "Saved without Maximize Compatibility, so Photoshop stored no real flattened image. Unity shows the same thing.";
  } else if (ext === "tif" || ext === "tiff" || (bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 42) || (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[3] === 42)) {
    const response = await fetch("/tools/unitypackage/tiff-engine.wasm");
    if (!response.ok) throw new Error("The TIFF decoder couldn’t load. Check your connection and reload the page.");
    const tiff = (await TiffEngine.fromBytes(await response.arrayBuffer())).decode(bytes);
    ({ width, height } = tiff); rgba = tiff.rgba;
  } else {
    const tga = decodeTga(bytes);
    ({ width, height } = tga); rgba = new Uint8ClampedArray(tga.data.buffer, tga.data.byteOffset, tga.data.byteLength);
  }
  const bitmap = await createImageBitmap(new ImageData(rgba as Uint8ClampedArray<ArrayBuffer>, width, height));
  return { bitmap, width, height, note };
}

serveJob<UnitypackageRequest, UnitypackageResult>(async (request, progress) => {
  if (request.mode === "open") return { result: { mode: "open", package: await open(request.file, progress) } };
  if (request.mode === "zip") {
    const { blob, files } = await zip(request.files, progress);
    return { result: { mode: "zip", blob, files } };
  }
  const decoded = await image(request.blob, request.name);
  return { result: { mode: "image", ...decoded }, transfer: [decoded.bitmap] };
}, "The package could not be read. Reload the page and retry.");
