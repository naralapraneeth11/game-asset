/**
 * Normal maps for 2D lighting. A height field comes from brightness, from a
 * bevel that rises inward from the sprite's transparent outline, or both;
 * Sobel slopes of that height become tangent-space normals. Pure, so the
 * tests run it in Node.
 *
 * Conventions: OpenGL (Godot, Unity, Blender) has green pointing up, so
 * n = (-dx, +dy, 1) with image y going down; DirectX (Unreal) flips green.
 */

export type HeightSource = "brightness" | "bevel" | "both";
export type Convention = "opengl" | "directx";

export interface NormalSettings {
  source: HeightSource;
  strength: number;
  blur: number;
  /** Dark areas are higher (for engraved or stamped textures). */
  invert: boolean;
  /** Bevel width in pixels, measured inward from transparent edges. */
  bevel: number;
  /** In "both" mode, how much of the height comes from the bevel. */
  bevelMix: number;
  convention: Convention;
  /** Wrap for seamless textures, so the normal map tiles too. */
  wrap: boolean;
  exportHeight: boolean;
}

export const NORMAL_DEFAULTS: NormalSettings = { source: "both", strength: 1.5, blur: 1, invert: false, bevel: 6, bevelMix: 0.6, convention: "opengl", wrap: false, exportHeight: false };
export const NORMAL_LIMITS = { files: 100, pixels: 16 * 1024 * 1024 } as const;

const index = (x: number, y: number, width: number, height: number, wrap: boolean) => {
  if (wrap) { x = ((x % width) + width) % width; y = ((y % height) + height) % height; }
  else { x = Math.max(0, Math.min(width - 1, x)); y = Math.max(0, Math.min(height - 1, y)); }
  return y * width + x;
};

/** Perceived brightness, 0–1. Transparent pixels count as height 0. */
export function brightnessHeight(rgba: Uint8ClampedArray, width: number, height: number, invert: boolean): Float32Array {
  const out = new Float32Array(width * height);
  for (let pixel = 0; pixel < out.length; pixel++) {
    const at = pixel * 4;
    const luma = (0.2126 * rgba[at] + 0.7152 * rgba[at + 1] + 0.0722 * rgba[at + 2]) / 255;
    out[pixel] = (invert ? 1 - luma : luma) * (rgba[at + 3] / 255);
  }
  return out;
}

/**
 * Distance from each opaque pixel to the nearest transparent one (two-pass
 * chamfer transform), shaped into a rounded bevel `width` pixels wide. In
 * clamp mode the area outside the image counts as transparent.
 */
export function bevelHeight(rgba: Uint8ClampedArray, width: number, height: number, bevel: number, wrap: boolean): Float32Array {
  const far = 1e9, diagonal = Math.SQRT2;
  const distance = new Float32Array(width * height);
  for (let pixel = 0; pixel < distance.length; pixel++) distance[pixel] = rgba[pixel * 4 + 3] > 0 ? far : 0;
  const read = (x: number, y: number) => {
    if (!wrap && (x < 0 || y < 0 || x >= width || y >= height)) return 0;
    return distance[index(x, y, width, height, wrap)];
  };
  // Two sweeps each way settle the distances; wrapped images need the second round to carry across edges.
  for (let round = 0; round < (wrap ? 2 : 1); round++) {
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const at = y * width + x;
      if (!distance[at]) continue;
      distance[at] = Math.min(distance[at], read(x - 1, y) + 1, read(x, y - 1) + 1, read(x - 1, y - 1) + diagonal, read(x + 1, y - 1) + diagonal);
    }
    for (let y = height - 1; y >= 0; y--) for (let x = width - 1; x >= 0; x--) {
      const at = y * width + x;
      if (!distance[at]) continue;
      distance[at] = Math.min(distance[at], read(x + 1, y) + 1, read(x, y + 1) + 1, read(x + 1, y + 1) + diagonal, read(x - 1, y + 1) + diagonal);
    }
  }
  const out = new Float32Array(distance.length);
  for (let pixel = 0; pixel < out.length; pixel++) {
    const t = Math.min(distance[pixel], bevel) / bevel;
    out[pixel] = Math.sin((t * Math.PI) / 2);
  }
  return out;
}

/** Two passes of a separable box blur; the input is left untouched. */
export function blurHeight(values: Float32Array, width: number, height: number, radius: number, wrap: boolean): Float32Array {
  if (radius < 1) return values;
  let current = values.slice(), next = new Float32Array(values.length);
  const span = radius * 2 + 1;
  for (let pass = 0; pass < 2; pass++) {
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let k = -radius; k <= radius; k++) sum += current[index(x + k, y, width, height, wrap)];
      next[y * width + x] = sum / span;
    }
    [current, next] = [next, current];
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let k = -radius; k <= radius; k++) sum += current[index(x, y + k, width, height, wrap)];
      next[y * width + x] = sum / span;
    }
    [current, next] = [next, current];
  }
  return current;
}

export function heightField(rgba: Uint8ClampedArray, width: number, height: number, settings: NormalSettings): Float32Array {
  let field: Float32Array;
  if (settings.source === "brightness") field = brightnessHeight(rgba, width, height, settings.invert);
  else if (settings.source === "bevel") field = bevelHeight(rgba, width, height, settings.bevel, settings.wrap);
  else {
    const light = brightnessHeight(rgba, width, height, settings.invert);
    const bevel = bevelHeight(rgba, width, height, settings.bevel, settings.wrap);
    field = new Float32Array(light.length);
    for (let pixel = 0; pixel < field.length; pixel++) field[pixel] = light[pixel] * (1 - settings.bevelMix) + bevel[pixel] * settings.bevelMix;
  }
  return blurHeight(field, width, height, Math.round(settings.blur), settings.wrap);
}

/**
 * Sobel slopes to an RGBA normal map. Fully transparent pixels get the flat
 * normal (128, 128, 255); alpha is copied from the source so sprites keep
 * their shape.
 */
export function normalMap(field: Float32Array, alpha: Uint8ClampedArray | null, width: number, height: number, strength: number, convention: Convention, wrap: boolean): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  const h = (x: number, y: number) => field[index(x, y, width, height, wrap)];
  const flipY = convention === "opengl" ? 1 : -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      const a = alpha ? alpha[at + 3] : 255;
      if (!a) { out[at] = 128; out[at + 1] = 128; out[at + 2] = 255; out[at + 3] = 0; continue; }
      const dx = h(x + 1, y - 1) + 2 * h(x + 1, y) + h(x + 1, y + 1) - h(x - 1, y - 1) - 2 * h(x - 1, y) - h(x - 1, y + 1);
      const dy = h(x - 1, y + 1) + 2 * h(x, y + 1) + h(x + 1, y + 1) - h(x - 1, y - 1) - 2 * h(x, y - 1) - h(x + 1, y - 1);
      let nx = -dx * strength, ny = dy * strength * flipY, nz = 1;
      const length = Math.hypot(nx, ny, nz);
      nx /= length; ny /= length; nz /= length;
      out[at] = Math.round((nx * 0.5 + 0.5) * 255);
      out[at + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      out[at + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      out[at + 3] = a;
    }
  }
  return out;
}

/**
 * Lambert lighting for the preview: albedo times (ambient + diffuse) with a
 * point light at (lightX, lightY) in pixels, `lightZ` pixels above the image.
 */
export function shade(albedo: Uint8ClampedArray, normals: Uint8ClampedArray, width: number, height: number, lightX: number, lightY: number, lightZ: number, ambient: number, convention: Convention, out: Uint8ClampedArray): void {
  const flipY = convention === "opengl" ? 1 : -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      const nx = normals[at] / 127.5 - 1, ny = (normals[at + 1] / 127.5 - 1) * flipY, nz = normals[at + 2] / 127.5 - 1;
      // Light vector in the same space: +x right, +y up (image y flipped), +z toward the viewer.
      let lx = lightX - x, ly = y - lightY, lz = lightZ;
      const length = Math.hypot(lx, ly, lz) || 1;
      lx /= length; ly /= length; lz /= length;
      const light = ambient + (1 - ambient) * Math.max(0, nx * lx + ny * ly + nz * lz);
      out[at] = albedo[at] * light; out[at + 1] = albedo[at + 1] * light; out[at + 2] = albedo[at + 2] * light; out[at + 3] = albedo[at + 3];
    }
  }
}

/** Shown for an opaque image when the bevel shapes the height, since it can only round the image's outer border. */
export function opaqueWarning(settings: NormalSettings): string | null {
  if (settings.source === "brightness") return null;
  return `This image has no transparency, so the edge bevel only rounds its outer border. For full textures, use Brightness${settings.wrap ? "" : " and turn on Tileable if it repeats"}.`;
}

export interface NormalRequest { files: File[]; settings: NormalSettings }
export interface NormalOutput { name: string; normal: Blob; height: Blob | null; width: number; heightPx: number; warning: string | null }
export interface NormalResult { outputs: NormalOutput[]; convention: Convention }
