import { serveJob } from "../game-kit/job";
import { baseName } from "../sprite-utilities/geometry";
import { ENGINES, FACES, SKYBOX_LIMITS, detectLayout, encodeHdr, faceFromName, facesToFaces, facesToPanorama, joinFaces, panoramaToFaces, parseHdr, resample, rotateFace, splitFaces, toneMap, turnPanorama, type Engine, type Face, type FaceSet, type Layout, type PixelImage } from "./cubemap";

export type SourceKind = "panorama" | "layout" | "faces";
export type Assign = Record<Face, { file: number; turn: number }>;
export interface SourcePlan { kind: SourceKind; layout?: Exclude<Layout, "panorama" | "faces">; assign?: Assign }
export type Naming = "pxnx" | "posneg" | "words";
export interface OutputPlan { engine: Engine; layout: Layout; format: "png" | "jpg" | "hdr"; size: number; yaw: number; exposure: number; name: string; naming: Naming }
export interface SkyRequest { mode: "inspect" | "convert"; files: File[]; source?: SourcePlan; output?: OutputPlan; exposure?: number }
export interface SkyInfo { kind: SourceKind; layout: Exclude<Layout, "faces"> | null; hdr: boolean; width: number; height: number; faceSize: number; assign: Assign | null; names: string[]; thumbs: ImageBitmap[]; preview: { width: number; height: number; pixels: Uint8ClampedArray } }
export interface SkyFile { name: string; blob: Blob; label: string }
export interface SkyOutput { files: SkyFile[]; preview: Blob; faceSize: number; width: number; height: number }
export type SkyResult = { info: SkyInfo } | { output: SkyOutput };

const NAMES: Record<Naming, Record<Face, string>> = {
  pxnx: { px: "px", nx: "nx", py: "py", ny: "ny", pz: "pz", nz: "nz" },
  posneg: { px: "posx", nx: "negx", py: "posy", ny: "negy", pz: "posz", nz: "negz" },
  words: { px: "right", nx: "left", py: "top", ny: "bottom", pz: "front", nz: "back" },
};
export const FACE_NAMES = NAMES;

const isHdr = async (file: File) => /\.hdr$/i.test(file.name) || new TextDecoder().decode(await file.slice(0, 10).arrayBuffer()).startsWith("#?");

async function decode(file: File): Promise<{ image: PixelImage; hdr: boolean }> {
  if (!file.size || file.size > 256 * 1024 ** 2) throw new Error(`${file.name}: choose an image up to 256 MiB.`);
  if (await isHdr(file)) {
    let image = parseHdr(new Uint8Array(await file.arrayBuffer()));
    // Big HDR panoramas are halved until they fit, to keep memory in check.
    while (image.width * image.height > SKYBOX_LIMITS.hdrPixels) image = resample(image, Math.round(image.width / 2), Math.round(image.height / 2), detectLayout(image.width, image.height) === "panorama");
    return { image, hdr: true };
  }
  let bitmap: ImageBitmap;
  try { bitmap = await createImageBitmap(file); }
  catch { throw new Error(`${file.name} couldn't be read. Use a PNG, JPEG, WebP or Radiance .hdr image.`); }
  if (bitmap.width * bitmap.height > SKYBOX_LIMITS.pixels || Math.max(bitmap.width, bitmap.height) > SKYBOX_LIMITS.side * 2) { bitmap.close(); throw new Error(`${file.name} is too large: keep it under ${SKYBOX_LIMITS.side} × ${SKYBOX_LIMITS.side / 2} pixels.`); }
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  context.drawImage(bitmap, 0, 0);
  const image = { width: bitmap.width, height: bitmap.height, data: context.getImageData(0, 0, bitmap.width, bitmap.height).data };
  bitmap.close();
  return { image, hdr: false };
}

/** Matches six files to faces: by name first, then any left over in order. */
function autoAssign(names: string[]): Assign {
  const assign = {} as Assign;
  const used = new Set<number>();
  for (const face of FACES) {
    const index = names.findIndex((name, i) => !used.has(i) && faceFromName(name) === face);
    if (index >= 0) { assign[face] = { file: index, turn: 0 }; used.add(index); }
  }
  for (const face of FACES) if (!assign[face]) { const index = names.findIndex((_, i) => !used.has(i)); assign[face] = { file: index, turn: 0 }; used.add(index); }
  return assign;
}

interface Source { panorama: PixelImage | null; faces: FaceSet | null; hdr: boolean; info: Omit<SkyInfo, "preview" | "thumbs"> }

async function readSource(files: File[], plan: SourcePlan | undefined): Promise<Source> {
  if (files.length !== 1 && files.length !== 6) throw new Error("Add one panorama or cube layout image, or six face images.");
  const decoded = [];
  for (const file of files) decoded.push(await decode(file));
  const hdr = decoded.some((entry) => entry.hdr);
  if (hdr && decoded.some((entry) => !entry.hdr)) throw new Error("Mixing HDR and regular images isn't supported. Use all .hdr faces or none.");
  const names = files.map((file) => file.name);
  if (files.length === 1) {
    const { image } = decoded[0];
    const detected = detectLayout(image.width, image.height);
    const layout = plan?.layout ?? (detected === "panorama" ? null : detected);
    if (detected === "panorama" && !plan?.layout) return { panorama: image, faces: null, hdr, info: { kind: "panorama", layout: "panorama", hdr, width: image.width, height: image.height, faceSize: Math.round(image.width / 4), assign: null, names } };
    if (!layout) throw new Error(`This image is ${image.width} × ${image.height}. A panorama is 2:1; a cube layout is a 4:3 or 3:4 cross, a 6:1 or 1:6 strip, or a 3:2 or 2:3 grid of square faces.`);
    const faces = splitFaces(image, layout);
    return { panorama: null, faces, hdr, info: { kind: "layout", layout, hdr, width: image.width, height: image.height, faceSize: faces.px.width, assign: null, names } };
  }
  const size = decoded[0].image.width;
  for (const [i, { image }] of decoded.entries()) if (image.width !== image.height || image.width !== size) throw new Error(`${names[i]} is ${image.width} × ${image.height}. All six faces must be square and the same size.`);
  const assign = plan?.assign ?? autoAssign(names);
  const faces = {} as FaceSet;
  for (const face of FACES) faces[face] = rotateFace(decoded[assign[face].file].image, assign[face].turn);
  return { panorama: null, faces, hdr, info: { kind: "faces", layout: null, hdr, width: size, height: size, faceSize: size, assign, names } };
}

async function encode(image: PixelImage, format: OutputPlan["format"], exposure: number): Promise<Blob> {
  if (format === "hdr") return new Blob([encodeHdr(image) as Uint8Array<ArrayBuffer>], { type: "image/vnd.radiance" });
  const ldr = toneMap(image, exposure);
  const canvas = new OffscreenCanvas(ldr.width, ldr.height);
  const context = canvas.getContext("2d")!;
  const pixels = context.createImageData(ldr.width, ldr.height);
  pixels.data.set(ldr.data);
  context.putImageData(pixels, 0, 0);
  return canvas.convertToBlob(format === "jpg" ? { type: "image/jpeg", quality: 0.92 } : { type: "image/png" });
}

serveJob<SkyRequest, SkyResult>(async (request, progress) => {
  progress(0.02, "Reading images");
  const source = await readSource(request.files, request.source);
  if (request.mode === "inspect") {
    progress(0.4, "Building the preview");
    const panorama = source.panorama ? resample(source.panorama, 1024, 512, true) : facesToPanorama(source.faces!, 1024);
    const preview = toneMap(panorama, request.exposure ?? 0).data as Uint8ClampedArray;
    const thumbs: ImageBitmap[] = [];
    if (source.info.kind === "faces") {
      for (const file of request.files) thumbs.push(await createImageBitmap(file, { resizeWidth: 96, resizeHeight: 96 }).catch(() => createImageBitmap(new ImageData(1, 1))));
    }
    const info: SkyInfo = { ...source.info, thumbs, preview: { width: 1024, height: 512, pixels: preview } };
    return { result: { info }, transfer: [preview.buffer, ...thumbs] };
  }
  const plan = request.output!;
  if (plan.format === "hdr" && !source.hdr) throw new Error("HDR output needs an HDR source (.hdr).");
  const yaw = plan.yaw + (plan.engine === "custom" ? 0 : ENGINES[plan.engine].yaw);
  const size = Math.max(16, Math.min(SKYBOX_LIMITS.face, Math.round(plan.size || source.info.faceSize)));
  const step = (share: number, label: string) => progress(0.05 + share * 0.8, label);
  const files: SkyFile[] = [];
  const name = plan.name.replace(/[^A-Za-z0-9_-]/g, "_") || baseName(request.files[0].name) || "sky";
  const ext = plan.format === "jpg" ? "jpg" : plan.format;
  let preview: PixelImage;
  if (plan.layout === "panorama") {
    const width = size * 4;
    const panorama = source.panorama ? turnPanorama(source.panorama, width, yaw) : facesToPanorama(source.faces!, width, yaw, (share) => step(share, "Building the panorama"));
    files.push({ name: `${name}_panorama.${ext}`, blob: await encode(panorama, plan.format, plan.exposure), label: `Panorama · ${width} × ${width / 2}` });
    preview = panorama;
  } else {
    const faces = source.faces ? facesToFaces(source.faces, size, yaw, (share) => step(share, "Turning the faces")) : panoramaToFaces(source.panorama!, size, yaw, (share) => step(share, "Building the faces"));
    progress(0.86, "Saving");
    if (plan.layout === "faces") {
      for (const face of FACES) files.push({ name: `${name}_${NAMES[plan.naming][face]}.${ext}`, blob: await encode(faces[face], plan.format, plan.exposure), label: `${face.toUpperCase().replace("P", "+").replace("N", "−")} face · ${size} px` });
      preview = joinFaces(faces, "cross-h");
    } else {
      const joined = joinFaces(faces, plan.layout);
      files.push({ name: `${name}_${plan.layout}.${ext}`, blob: await encode(joined, plan.format, plan.exposure), label: `${joined.width} × ${joined.height}, faces ${size} px` });
      preview = joined;
    }
  }
  progress(0.95, "Making a preview");
  const scale = Math.min(1, 1024 / preview.width);
  const small = scale < 1 ? resample(preview, Math.round(preview.width * scale), Math.round(preview.height * scale)) : preview;
  return { result: { output: { files, preview: await encode(small, small.data instanceof Float32Array ? "png" : "png", plan.exposure), faceSize: size, width: preview.width, height: preview.height } } };
}, "The sky couldn't be converted. Try smaller images.");
