/**
 * Skyboxes: panoramas (equirectangular, 2:1) to cube faces and back, the
 * single-image layouts engines import, and Radiance HDR files. Pure, so the
 * tests run it in Node.
 *
 * Faces follow the standard cube map orientation that Direct3D, OpenGL,
 * Vulkan and every cross or strip layout share: looking along +Z with +Y up,
 * +X is to the right (a left-handed view). The panorama's centre column looks
 * along +Z and its right quarter along +X. `yaw` turns the sky.
 */

export type Face = "px" | "nx" | "py" | "ny" | "pz" | "nz";
export const FACES: readonly Face[] = ["px", "nx", "py", "ny", "pz", "nz"];
export type Layout = "panorama" | "cross-h" | "cross-v" | "strip-h" | "strip-v" | "grid-3x2" | "grid-2x3" | "faces";

/** RGBA pixels: 8-bit sRGB, or 32-bit float linear light for HDR. */
export interface PixelImage { width: number; height: number; data: Uint8ClampedArray | Float32Array }
export type FaceSet = Record<Face, PixelImage>;

export const SKYBOX_LIMITS = { side: 8192, pixels: 8192 * 4096, hdrPixels: 4096 * 2048, face: 4096 } as const;

/** Direction for a point on a face; `a` runs left to right and `b` top to bottom, both −1 … 1. */
export function faceDirection(face: Face, a: number, b: number): [number, number, number] {
  switch (face) {
    case "px": return [1, -b, -a];
    case "nx": return [-1, -b, a];
    case "py": return [a, 1, b];
    case "ny": return [a, -1, -b];
    case "pz": return [a, -b, 1];
    case "nz": return [-a, -b, -1];
  }
}

/** The face a direction hits and where on it (the inverse of `faceDirection`). */
export function directionFace(x: number, y: number, z: number): { face: Face; a: number; b: number } {
  const ax = Math.abs(x), ay = Math.abs(y), az = Math.abs(z);
  if (ax >= ay && ax >= az) return x > 0 ? { face: "px", a: -z / ax, b: -y / ax } : { face: "nx", a: z / ax, b: -y / ax };
  if (ay >= az) return y > 0 ? { face: "py", a: x / ay, b: z / ay } : { face: "ny", a: x / ay, b: -z / ay };
  return z > 0 ? { face: "pz", a: x / az, b: -y / az } : { face: "nz", a: -x / az, b: -y / az };
}

/** Panorama coordinates (0–1, top-left origin) for a direction. `yaw` in degrees turns the sky to the right. */
export function panoramaUv(x: number, y: number, z: number, yaw = 0): [number, number] {
  const length = Math.hypot(x, y, z) || 1;
  const u = 0.5 + Math.atan2(x, z) / (2 * Math.PI) + yaw / 360;
  return [u - Math.floor(u), 0.5 - Math.asin(Math.max(-1, Math.min(1, y / length))) / Math.PI];
}

export function panoramaDirection(u: number, v: number, yaw = 0): [number, number, number] {
  const longitude = (u - 0.5 - yaw / 360) * 2 * Math.PI, latitude = (0.5 - v) * Math.PI;
  return [Math.cos(latitude) * Math.sin(longitude), Math.sin(latitude), Math.cos(latitude) * Math.cos(longitude)];
}

const blank = (like: PixelImage, width: number, height: number): PixelImage => ({ width, height, data: like.data instanceof Float32Array ? new Float32Array(width * height * 4) : new Uint8ClampedArray(width * height * 4) });

/** Bilinear sample at pixel coordinates (pixel centres at .5), wrapping horizontally if asked, clamping otherwise. Adds `weight` × the colour into `out`. */
function sample(image: PixelImage, x: number, y: number, wrapX: boolean, out: Float64Array, weight: number): void {
  const { width, height, data } = image;
  const fx = x - 0.5, fy = y - 0.5;
  let x0 = Math.floor(fx), y0 = Math.floor(fy);
  const tx = fx - x0, ty = fy - y0;
  let x1 = x0 + 1, y1 = y0 + 1;
  if (wrapX) { x0 = ((x0 % width) + width) % width; x1 = ((x1 % width) + width) % width; }
  else { x0 = Math.max(0, Math.min(width - 1, x0)); x1 = Math.max(0, Math.min(width - 1, x1)); }
  y0 = Math.max(0, Math.min(height - 1, y0)); y1 = Math.max(0, Math.min(height - 1, y1));
  const w00 = (1 - tx) * (1 - ty) * weight, w10 = tx * (1 - ty) * weight, w01 = (1 - tx) * ty * weight, w11 = tx * ty * weight;
  const a = (y0 * width + x0) * 4, b = (y0 * width + x1) * 4, c = (y1 * width + x0) * 4, d = (y1 * width + x1) * 4;
  for (let i = 0; i < 4; i++) out[i] += data[a + i] * w00 + data[b + i] * w10 + data[c + i] * w01 + data[d + i] * w11;
}

/** How many samples per side each output pixel takes: more when shrinking, so fine detail averages instead of sparkling. */
export const samplesFor = (sourceSpan: number, targetSpan: number) => Math.max(2, Math.min(4, Math.ceil(sourceSpan / Math.max(1, targetSpan)) + 1));

export function panoramaToFaces(panorama: PixelImage, size: number, yaw = 0, report: (share: number) => void = () => {}): FaceSet {
  const n = samplesFor(panorama.width / 4, size);
  const acc = new Float64Array(4);
  const faces = {} as FaceSet;
  FACES.forEach((face, index) => {
    const out = blank(panorama, size, size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        acc.fill(0);
        for (let sy = 0; sy < n; sy++) for (let sx = 0; sx < n; sx++) {
          const a = ((x + (sx + 0.5) / n) / size) * 2 - 1, b = ((y + (sy + 0.5) / n) / size) * 2 - 1;
          const [u, v] = panoramaUv(...faceDirection(face, a, b), yaw);
          sample(panorama, u * panorama.width, v * panorama.height, true, acc, 1 / (n * n));
        }
        const at = (y * size + x) * 4;
        for (let i = 0; i < 4; i++) out.data[at + i] = acc[i];
      }
      if (y % 64 === 0) report((index + y / size) / 6);
    }
    faces[face] = out;
  });
  return faces;
}

export function facesToPanorama(faces: FaceSet, width: number, yaw = 0, report: (share: number) => void = () => {}): PixelImage {
  const height = Math.round(width / 2);
  const out = blank(faces.px, width, height);
  const size = faces.px.width;
  const n = samplesFor(size * 4, width);
  const acc = new Float64Array(4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      acc.fill(0);
      for (let sy = 0; sy < n; sy++) for (let sx = 0; sx < n; sx++) {
        const hit = directionFace(...panoramaDirection((x + (sx + 0.5) / n) / width, (y + (sy + 0.5) / n) / height, yaw));
        sample(faces[hit.face], ((hit.a + 1) / 2) * size, ((hit.b + 1) / 2) * size, false, acc, 1 / (n * n));
      }
      const at = (y * width + x) * 4;
      for (let i = 0; i < 4; i++) out.data[at + i] = acc[i];
    }
    if (y % 64 === 0) report(y / height);
  }
  return out;
}

/** Where each face sits in a single-image layout, in face-sized cells, and whether it is turned 180°. */
export const LAYOUTS: Record<Exclude<Layout, "panorama" | "faces">, { columns: number; rows: number; cells: Record<Face, [number, number, boolean?]> }> = {
  "cross-h": { columns: 4, rows: 3, cells: { py: [1, 0], nx: [0, 1], pz: [1, 1], px: [2, 1], nz: [3, 1], ny: [1, 2] } },
  "cross-v": { columns: 3, rows: 4, cells: { py: [1, 0], nx: [0, 1], pz: [1, 1], px: [2, 1], ny: [1, 2], nz: [1, 3, true] } },
  "strip-h": { columns: 6, rows: 1, cells: { px: [0, 0], nx: [1, 0], py: [2, 0], ny: [3, 0], pz: [4, 0], nz: [5, 0] } },
  "strip-v": { columns: 1, rows: 6, cells: { px: [0, 0], nx: [0, 1], py: [0, 2], ny: [0, 3], pz: [0, 4], nz: [0, 5] } },
  "grid-3x2": { columns: 3, rows: 2, cells: { px: [0, 0], nx: [1, 0], py: [2, 0], ny: [0, 1], pz: [1, 1], nz: [2, 1] } },
  "grid-2x3": { columns: 2, rows: 3, cells: { px: [0, 0], nx: [1, 0], py: [0, 1], ny: [1, 1], pz: [0, 2], nz: [1, 2] } },
};

/** The layout an image's shape implies, or null when it doesn't match one. */
export function detectLayout(width: number, height: number): Exclude<Layout, "faces"> | null {
  const ratio = width / height, near = (target: number) => Math.abs(ratio / target - 1) < 0.01;
  if (near(2)) return "panorama";
  for (const [name, layout] of Object.entries(LAYOUTS)) if (near(layout.columns / layout.rows) && width % layout.columns === 0 && height % layout.rows === 0) return name as Exclude<Layout, "panorama" | "faces">;
  return null;
}

function copyCell(from: PixelImage, fx: number, fy: number, to: PixelImage, tx: number, ty: number, size: number, turn: boolean): void {
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const sx = turn ? size - 1 - x : x, sy = turn ? size - 1 - y : y;
    const source = ((fy + sy) * from.width + fx + sx) * 4, target = ((ty + y) * to.width + tx + x) * 4;
    for (let i = 0; i < 4; i++) to.data[target + i] = from.data[source + i];
  }
}

export function joinFaces(faces: FaceSet, layout: Exclude<Layout, "panorama" | "faces">): PixelImage {
  const { columns, rows, cells } = LAYOUTS[layout];
  const size = faces.px.width;
  const out = blank(faces.px, columns * size, rows * size);
  // Empty cells of a cross stay transparent (black for HDR).
  for (const face of FACES) { const [column, row, turn] = cells[face]; copyCell(faces[face], 0, 0, out, column * size, row * size, size, Boolean(turn)); }
  return out;
}

export function splitFaces(image: PixelImage, layout: Exclude<Layout, "panorama" | "faces">): FaceSet {
  const { columns, cells } = LAYOUTS[layout];
  const size = image.width / columns;
  const faces = {} as FaceSet;
  for (const face of FACES) {
    const [column, row, turn] = cells[face];
    const out = blank(image, size, size);
    copyCell(image, column * size, row * size, out, 0, 0, size, Boolean(turn));
    faces[face] = out;
  }
  return faces;
}

/** Recognises face names: px/nx…, posx/negx…, right/left/top/bottom/front/back (and up/down, +x/-x). */
export function faceFromName(name: string): Face | null {
  const base = name.toLowerCase().replace(/\.[^.]+$/, "");
  const last = base.split(/[^a-z0-9+-]+/).filter(Boolean).pop() ?? base;
  const tokens = [/([+-][xyz])$/.exec(base)?.[1], last, last.split("-").filter(Boolean).pop()].filter((token): token is string => Boolean(token));
  const table: [RegExp, Face][] = [
    [/^(px|posx|positivex|\+x|xpos|right|rt)$/, "px"], [/^(nx|negx|negativex|-x|xneg|left|lf)$/, "nx"],
    [/^(py|posy|positivey|\+y|ypos|top|up)$/, "py"], [/^(ny|negy|negativey|-y|yneg|bottom|down|dn)$/, "ny"],
    [/^(pz|posz|positivez|\+z|zpos|front|ft)$/, "pz"], [/^(nz|negz|negativez|-z|zneg|back|bk)$/, "nz"],
  ];
  for (const token of tokens) for (const [pattern, face] of table) if (pattern.test(token)) return face;
  return null;
}

// ——— Radiance HDR ———

/** Reads a Radiance .hdr (RGBE, flat or run-length encoded) to linear float RGBA. */
export function parseHdr(bytes: Uint8Array): PixelImage {
  let at = 0;
  const line = () => { let text = ""; while (at < bytes.length && bytes[at] !== 10) text += String.fromCharCode(bytes[at++]); at++; return text; };
  const first = line();
  if (!/^#\?(RADIANCE|RGBE)/.test(first)) throw new Error("This isn't a Radiance HDR file.");
  let format = "";
  for (let text = line(); text !== ""; text = line()) { if (at >= bytes.length) throw new Error("The HDR header never ends."); if (text.startsWith("FORMAT=")) format = text.slice(7); }
  if (format && format !== "32-bit_rle_rgbe") throw new Error("Only RGBE HDR files are supported (not XYZE).");
  const size = /^-Y (\d+) \+X (\d+)$/.exec(line().trim());
  if (!size) throw new Error("This HDR file uses an unusual orientation. Re-save it with a standard (-Y +X) layout.");
  const height = Number(size[1]), width = Number(size[2]);
  if (!width || !height || width * height > SKYBOX_LIMITS.pixels) throw new Error("This HDR image is too large.");
  const rgbe = new Uint8Array(width * height * 4);
  const scan = new Uint8Array(width * 4);
  for (let y = 0; y < height; y++) {
    if (at + 4 > bytes.length) throw new Error("The HDR file is cut short.");
    if (width >= 8 && width < 32768 && bytes[at] === 2 && bytes[at + 1] === 2 && ((bytes[at + 2] << 8) | bytes[at + 3]) === width) {
      at += 4;
      for (let channel = 0; channel < 4; channel++) {
        let x = 0;
        while (x < width) {
          if (at >= bytes.length) throw new Error("The HDR file is cut short.");
          let count = bytes[at++];
          if (count > 128) { count -= 128; const value = bytes[at++]; for (let i = 0; i < count; i++) scan[(x++) * 4 + channel] = value; }
          else { for (let i = 0; i < count; i++) scan[(x++) * 4 + channel] = bytes[at++]; }
        }
      }
      rgbe.set(scan, y * width * 4);
    } else {
      rgbe.set(bytes.subarray(at, at + width * 4), y * width * 4);
      at += width * 4;
    }
  }
  const data = new Float32Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const e = rgbe[i * 4 + 3], scale = e ? 2 ** (e - 136) : 0;
    data[i * 4] = rgbe[i * 4] * scale; data[i * 4 + 1] = rgbe[i * 4 + 1] * scale; data[i * 4 + 2] = rgbe[i * 4 + 2] * scale; data[i * 4 + 3] = 1;
  }
  return { width, height, data };
}

function toRgbe(r: number, g: number, b: number, out: Uint8Array, at: number): void {
  const max = Math.max(r, g, b);
  if (max < 1e-32) { out[at] = out[at + 1] = out[at + 2] = out[at + 3] = 0; return; }
  const exponent = Math.floor(Math.log2(max)) + 1;
  const scale = 256 / 2 ** exponent;
  out[at] = Math.min(255, Math.floor(r * scale)); out[at + 1] = Math.min(255, Math.floor(g * scale)); out[at + 2] = Math.min(255, Math.floor(b * scale)); out[at + 3] = exponent + 128;
}

/** Writes run-length encoded Radiance RGBE, the form Unity, Unreal, Godot and Blender all read. */
export function encodeHdr(image: PixelImage): Uint8Array {
  const { width, height, data } = image;
  const header = new TextEncoder().encode(`#?RADIANCE\n# Made by Rabbit\nFORMAT=32-bit_rle_rgbe\n\n-Y ${height} +X ${width}\n`);
  const parts: Uint8Array[] = [header];
  const scan = new Uint8Array(width * 4);
  const values = data instanceof Float32Array ? data : Float32Array.from(data, (value) => toLinear(value / 255));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) { const i = (y * width + x) * 4; toRgbe(values[i], values[i + 1], values[i + 2], scan, x * 4); }
    if (width < 8 || width > 32767) { parts.push(scan.slice()); continue; }
    const out: number[] = [2, 2, width >> 8, width & 255];
    for (let channel = 0; channel < 4; channel++) {
      let x = 0;
      while (x < width) {
        // A run of 3 or more repeats is worth encoding; otherwise collect literals up to the next run.
        let run = 1;
        while (x + run < width && run < 127 && scan[(x + run) * 4 + channel] === scan[x * 4 + channel]) run++;
        if (run >= 3) { out.push(128 + run, scan[x * 4 + channel]); x += run; continue; }
        const start = x;
        while (x < width && x - start < 128) {
          let ahead = 1;
          while (x + ahead < width && ahead < 3 && scan[(x + ahead) * 4 + channel] === scan[x * 4 + channel]) ahead++;
          if (ahead >= 3) break;
          x++;
        }
        out.push(x - start);
        for (let i = start; i < x; i++) out.push(scan[i * 4 + channel]);
      }
    }
    parts.push(Uint8Array.from(out));
  }
  const total = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) { total.set(part, at); at += part.length; }
  return total;
}

const toLinear = (value: number) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
const toSrgb = (value: number) => (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055);

/**
 * HDR to 8-bit: exposure in stops, then the ACES filmic curve (Narkowicz's
 * fit) so bright skies roll off instead of clipping, then sRGB.
 */
export function toneMap(image: PixelImage, exposure: number): PixelImage {
  if (!(image.data instanceof Float32Array)) return image;
  const out = new Uint8ClampedArray(image.width * image.height * 4);
  const gain = 2 ** exposure;
  const aces = (x: number) => Math.max(0, Math.min(1, (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14)));
  for (let i = 0; i < out.length; i += 4) {
    for (let c = 0; c < 3; c++) out[i + c] = Math.round(toSrgb(aces(image.data[i + c] * gain)) * 255);
    out[i + 3] = 255;
  }
  return { width: image.width, height: image.height, data: out };
}

/** Cube faces again at `size`, turned by `yaw`, in one resampling (exact, without blur, for quarter turns at the same size). */
export function facesToFaces(faces: FaceSet, size: number, yaw = 0, report: (share: number) => void = () => {}): FaceSet {
  const source = faces.px.width;
  const exact = size === source && Math.abs(yaw / 90 - Math.round(yaw / 90)) < 1e-9;
  const n = exact ? 1 : samplesFor(source, size);
  // Like panoramaToFaces: the output at longitude φ shows the source at φ + yaw.
  const turn = (yaw * Math.PI) / 180, cos = Math.cos(turn), sin = Math.sin(turn);
  const acc = new Float64Array(4);
  const out = {} as FaceSet;
  FACES.forEach((face, index) => {
    const image = blank(faces.px, size, size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        acc.fill(0);
        for (let sy = 0; sy < n; sy++) for (let sx = 0; sx < n; sx++) {
          const [dx, dy, dz] = faceDirection(face, ((x + (sx + 0.5) / n) / size) * 2 - 1, ((y + (sy + 0.5) / n) / size) * 2 - 1);
          const hit = directionFace(dx * cos + dz * sin, dy, -dx * sin + dz * cos);
          sample(faces[hit.face], ((hit.a + 1) / 2) * source, ((hit.b + 1) / 2) * source, false, acc, 1 / (n * n));
        }
        const at = (y * size + x) * 4;
        for (let i = 0; i < 4; i++) image.data[at + i] = acc[i];
      }
    }
    report((index + 1) / 6);
    out[face] = image;
  });
  return out;
}

/** Area-averaged resize (for previews and for HDR images over the size limit). */
export function resample(image: PixelImage, width: number, height: number, wrapX = false): PixelImage {
  const out = blank(image, width, height);
  const n = samplesFor(Math.max(image.width / width, image.height / height) * 2, 2);
  const acc = new Float64Array(4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    acc.fill(0);
    for (let sy = 0; sy < n; sy++) for (let sx = 0; sx < n; sx++) sample(image, ((x + (sx + 0.5) / n) / width) * image.width, ((y + (sy + 0.5) / n) / height) * image.height, wrapX, acc, 1 / (n * n));
    const at = (y * width + x) * 4;
    for (let i = 0; i < 4; i++) out.data[at + i] = acc[i];
  }
  return out;
}

/** A face turned clockwise by quarter turns (for face sets whose top or bottom image is rotated). */
export function rotateFace(image: PixelImage, quarters: number): PixelImage {
  const turns = ((quarters % 4) + 4) % 4;
  if (!turns) return image;
  const size = image.width, out = blank(image, size, size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const [sx, sy] = turns === 1 ? [y, size - 1 - x] : turns === 2 ? [size - 1 - x, size - 1 - y] : [size - 1 - y, x];
    const source = (sy * size + sx) * 4, target = (y * size + x) * 4;
    for (let i = 0; i < 4; i++) out.data[target + i] = image.data[source + i];
  }
  return out;
}

/** Engines: the layout and naming each expects, and the yaw that lines a sky up with its own panorama view. */
export type Engine = "unity" | "godot" | "unreal" | "three" | "blender" | "custom";
export const ENGINES: Record<Exclude<Engine, "custom">, { label: string; layout: Layout; hdr: boolean; yaw: number; note: string }> = {
  unity: { label: "Unity", layout: "cross-h", hdr: true, yaw: 0, note: "Import the cross with Texture Shape set to Cube (Mapping: Auto detects the cross), then use it in a Skybox/Cubemap material. Unity also imports the panorama directly." },
  godot: { label: "Godot", layout: "panorama", hdr: true, yaw: 0, note: "Use the panorama in a PanoramaSkyMaterial (Godot's sky can't use cubemaps). Turn the sky with the Environment's sky rotation if needed." },
  unreal: { label: "Unreal", layout: "panorama", hdr: true, yaw: 0, note: "Import the .hdr panorama: Unreal turns long-lat HDR images into cubemaps for the HDRI Backdrop and Sky Light." },
  three: { label: "three.js", layout: "faces", hdr: false, yaw: 90, note: "Six faces named px … nz for CubeTextureLoader, lined up with how three.js shows the same panorama." },
  blender: { label: "Blender", layout: "panorama", hdr: true, yaw: 0, note: "Use the panorama in an Environment Texture node on the World." },
};

/** A panorama resized and turned by `yaw` (columns shift; nothing else changes). */
export function turnPanorama(image: PixelImage, width: number, yaw: number): PixelImage {
  const height = Math.round(width / 2);
  if (width === image.width && Math.abs(yaw) < 1e-9) return image;
  const out = blank(image, width, height);
  const n = samplesFor(image.width, width) - (width >= image.width ? 1 : 0);
  const shift = yaw / 360, acc = new Float64Array(4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    acc.fill(0);
    for (let sy = 0; sy < n; sy++) for (let sx = 0; sx < n; sx++) {
      const u = (x + (sx + 0.5) / n) / width - shift;
      sample(image, (u - Math.floor(u)) * image.width, ((y + (sy + 0.5) / n) / height) * image.height, true, acc, 1 / (n * n));
    }
    const at = (y * width + x) * 4;
    for (let i = 0; i < 4; i++) out.data[at + i] = acc[i];
  }
  return out;
}
