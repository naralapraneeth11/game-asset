/**
 * A full material from one photo: base color with the lighting taken out,
 * height, normal, roughness and ambient occlusion. These are estimates, not
 * measurements: one photo can't record depth or shininess, so each map is a
 * reading of the photo's brightness that the settings tune. Pure, so the
 * tests run it in Node.
 *
 * Every filter can wrap around the edges, so a tileable photo gives maps that
 * tile too. Sizes are given in full-resolution pixels or as a share of the
 * shorter side, and `scale` shrinks them for the live preview, so the preview
 * and the full-size export look alike.
 */

import { normalMap, type Convention } from "../normal-map/normal";

export type { Convention };
export type Engine = "unity" | "unreal" | "godot" | "gltf";

export interface MaterialSettings {
  /** Filters wrap around the edges, so every map tiles. */
  tileable: boolean;
  /** How much broad lighting (shading, vignetting) to take out of the base color, 0–1. */
  delight: number;
  /** 0 favours broad shapes, 1 favours fine grain. */
  detail: number;
  /** Which parts of the photo stand up. "auto" reads it from the photo: thin features of the minority tone are taken as grooves. */
  raised: "auto" | "lighter" | "darker";
  /** Normal map strength. */
  strength: number;
  /** How deep the surface is for shadow detail, 0–1. */
  occlusion: number;
  /** How far shadow detail reaches, as a share of the shorter side. */
  reach: number;
  /** Overall roughness, 0 (polished) to 1 (chalky). */
  roughness: number;
  /** How much the photo varies the roughness, 0–1. */
  variation: number;
  /** Whether brighter parts of the photo are rougher or smoother. */
  brighter: "rougher" | "smoother";
  engine: Engine;
}

export const MATERIAL_DEFAULTS: MaterialSettings = { tileable: true, delight: 0.6, detail: 0.5, raised: "auto", strength: 2, occlusion: 0.5, reach: 0.02, roughness: 0.75, variation: 0.4, brighter: "smoother", engine: "unity" };
export const MATERIAL_LIMITS = { side: 4096, pixels: 16 * 1024 * 1024, preview: 768 } as const;

/** Each engine's normal map convention and packed texture. */
export const ENGINES: Record<Engine, { label: string; convention: Convention; packed: "orm" | "metallic-smoothness"; note: string }> = {
  unity: { label: "Unity", convention: "opengl", packed: "metallic-smoothness", note: "Normal map in OpenGL style. The metallic-smoothness map keeps smoothness in alpha, for the Metallic slot with Smoothness source set to Metallic Alpha." },
  unreal: { label: "Unreal", convention: "directx", packed: "orm", note: "Normal map in DirectX style. The ORM map packs occlusion, roughness and metallic in R, G and B, the layout Unreal materials expect." },
  godot: { label: "Godot", convention: "opengl", packed: "orm", note: "Normal map in OpenGL style, plus an ORMMaterial3D resource that wires every texture up." },
  gltf: { label: "Blender / glTF", convention: "opengl", packed: "orm", note: "Normal map in OpenGL style. The ORM map matches glTF: occlusion in R, roughness in G, metallic in B." },
};

const wrapIndex = (value: number, size: number) => ((value % size) + size) % size;
const clampIndex = (value: number, size: number) => (value < 0 ? 0 : value >= size ? size - 1 : value);
const clamp01 = (value: number) => (value < 0 ? 0 : value > 1 ? 1 : value);

/** Perceived brightness, 0–1. */
export function luminance(rgba: Uint8ClampedArray, width: number, height: number): Float32Array {
  const out = new Float32Array(width * height);
  for (let pixel = 0; pixel < out.length; pixel++) {
    const at = pixel * 4;
    out[pixel] = (0.2126 * rgba[at] + 0.7152 * rgba[at + 1] + 0.0722 * rgba[at + 2]) / 255;
  }
  return out;
}

/** One running-sum box pass along rows (or columns), wrapping or repeating the edge. */
function boxPass(input: Float32Array, output: Float32Array, width: number, height: number, radius: number, horizontal: boolean, wrap: boolean): void {
  const length = horizontal ? width : height, lines = horizontal ? height : width;
  const span = radius * 2 + 1;
  const padded = new Float32Array(length + span);
  const source = new Int32Array(padded.length);
  for (let j = 0; j < padded.length; j++) source[j] = wrap ? wrapIndex(j - radius, length) : clampIndex(j - radius, length);
  for (let line = 0; line < lines; line++) {
    if (horizontal) { const row = line * width; for (let j = 0; j < padded.length; j++) padded[j] = input[row + source[j]]; }
    else for (let j = 0; j < padded.length; j++) padded[j] = input[source[j] * width + line];
    let sum = 0;
    for (let j = 0; j < span; j++) sum += padded[j];
    if (horizontal) { const row = line * width; for (let i = 0; i < length; i++) { output[row + i] = sum / span; sum += padded[i + span] - padded[i]; } }
    else for (let i = 0; i < length; i++) { output[i * width + line] = sum / span; sum += padded[i + span] - padded[i]; }
  }
}

/**
 * Whether a photo already tiles: the step across each wrapped edge is
 * compared with the steps between neighbouring rows and columns inside the
 * photo. A seamless brick texture is often cut along a mortar line, so its
 * edge is a sharp step, but no sharper than its other mortar lines; a photo
 * that doesn't tile jumps further than nearly anything inside it. Returns
 * the worse of the two edges over the photo's 99th-percentile step (about 1
 * or less when it tiles).
 */
export function seamRatio(rgba: Uint8ClampedArray, width: number, height: number): number {
  const light = luminance(rgba, width, height);
  const ratio = (count: number, length: number, pixel: (line: number, along: number) => number) => {
    // Mean step between line i and line i+1 (the last pair wraps around to the first line).
    const steps = new Float64Array(count);
    for (let line = 0; line < count; line++) {
      const next = (line + 1) % count;
      let sum = 0;
      for (let along = 0; along < length; along++) sum += Math.abs(light[pixel(line, along)] - light[pixel(next, along)]);
      steps[line] = sum / length;
    }
    const seam = steps[count - 1];
    const inside = Array.from(steps.subarray(0, count - 1)).sort((a, b) => a - b);
    const typical = inside[Math.min(inside.length - 1, Math.floor(inside.length * 0.99))] || 1e-6;
    return seam / Math.max(1e-6, typical);
  };
  const columns = ratio(width, height, (x, y) => y * width + x);
  const rows = ratio(height, width, (y, x) => y * width + x);
  return Math.max(columns, rows);
}

/** Gaussian-like blur from three box passes each way. Returns a new array. */
export function blur(values: Float32Array, width: number, height: number, sigma: number, wrap: boolean): Float32Array {
  if (sigma < 0.35) return values.slice();
  const radius = Math.max(1, Math.round((Math.sqrt(4 * sigma * sigma + 1) - 1) / 2));
  const a = values.slice(), b = new Float32Array(values.length);
  for (let pass = 0; pass < 3; pass++) {
    boxPass(a, b, width, height, radius, true, wrap);
    boxPass(b, a, width, height, radius, false, wrap);
  }
  return a;
}

/** Maps the 1st…99th percentile to 0…1, so one bright speck can't flatten the rest. */
export function stretch(values: Float32Array): Float32Array {
  let min = Infinity, max = -Infinity;
  for (let i = 0; i < values.length; i++) { if (values[i] < min) min = values[i]; if (values[i] > max) max = values[i]; }
  const out = new Float32Array(values.length);
  if (!(max > min)) { out.fill(0.5); return out; }
  const bins = 1024, counts = new Uint32Array(bins), step = (max - min) / bins;
  for (let i = 0; i < values.length; i++) counts[Math.min(bins - 1, Math.floor((values[i] - min) / step))]++;
  const find = (share: number) => { let seen = 0; for (let bin = 0; bin < bins; bin++) { seen += counts[bin]; if (seen >= share * values.length) return min + (bin + 0.5) * step; } return max; };
  const low = find(0.01), high = find(0.99), range = high - low || 1;
  for (let i = 0; i < values.length; i++) out[i] = clamp01((values[i] - low) / range);
  return out;
}

const toLinear = (value: number) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
const toSrgb = (value: number) => (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055);
const LINEAR = Float32Array.from({ length: 256 }, (_, value) => toLinear(value / 255));
const SRGB_STEPS = 4096;
const SRGB = Uint8ClampedArray.from({ length: SRGB_STEPS + 1 }, (_, step) => Math.round(toSrgb(step / SRGB_STEPS) * 255));

/**
 * Takes broad lighting out of the photo: each pixel is scaled by how much
 * darker or brighter its surroundings are than the whole image, in linear
 * light. Fine detail and colour stay; vignetting and soft shadows go.
 */
export function delight(rgba: Uint8ClampedArray, light: Float32Array, width: number, height: number, amount: number, wrap: boolean): Uint8ClampedArray {
  const out = new Uint8ClampedArray(rgba.length);
  const broad = blur(light, width, height, Math.min(width, height) / 8, wrap);
  let mean = 0;
  for (let i = 0; i < broad.length; i++) mean += broad[i];
  mean = toLinear(mean / (broad.length || 1));
  for (let pixel = 0; pixel < broad.length; pixel++) {
    const gain = 1 + (Math.min(4, mean / Math.max(0.002, toLinear(broad[pixel]))) - 1) * amount;
    const at = pixel * 4;
    for (let channel = 0; channel < 3; channel++) out[at + channel] = SRGB[Math.min(SRGB_STEPS, Math.round(LINEAR[rgba[at + channel]] * gain * SRGB_STEPS))];
    out[at + 3] = 255;
  }
  return out;
}

/**
 * Height from brightness, built band by band: the photo is split into detail
 * layers an octave apart (1, 2, 4 … px up to 1/16 of the shorter side) and
 * summed with weights that lean toward fine grain or broad shapes. The
 * coarsest layer, mostly lighting, is left out.
 */
export function heightFrom(light: Float32Array, width: number, height: number, settings: Pick<MaterialSettings, "detail" | "tileable"> & { invert: boolean }, scale: number): Float32Array {
  const largest = Math.max(2, Math.min(width, height) / 16 / scale);
  const levels: number[] = [];
  for (let sigma = 1; sigma <= largest; sigma *= 2) levels.push(sigma);
  const field = new Float32Array(light.length);
  let previous = light;
  const tilt = (settings.detail - 0.5) * 4;
  levels.forEach((sigma, index) => {
    const next = blur(light, width, height, sigma * scale, settings.tileable);
    const position = levels.length > 1 ? index / (levels.length - 1) : 0.5;
    const weight = 2 ** (tilt * (0.5 - position));
    for (let i = 0; i < field.length; i++) field[i] += (previous[i] - next[i]) * weight;
    previous = next;
  });
  const out = stretch(field);
  if (settings.invert) for (let i = 0; i < out.length; i++) out[i] = 1 - out[i];
  return out;
}

/**
 * Ambient occlusion from the height field: from each pixel, look out along
 * eight directions for the highest horizon within `reach`, and darken by how
 * much of the sky it hides. The start angle rotates from pixel to pixel and a
 * light blur smooths the pattern away.
 */
export function occlusionFrom(field: Float32Array, width: number, height: number, settings: Pick<MaterialSettings, "occlusion" | "reach" | "tileable">): Float32Array {
  const out = new Float32Array(field.length);
  if (settings.occlusion <= 0) { out.fill(1); return out; }
  const side = Math.min(width, height);
  const depth = settings.occlusion * side * 0.04;
  const radius = Math.max(2, settings.reach * side);
  const directions = 8, steps = 6, variants = 4;
  // Sample offsets for every start angle, direction and step, worked out once.
  const offsetX = new Int32Array(variants * directions * steps), offsetY = new Int32Array(offsetX.length);
  const inverse = new Float32Array(offsetX.length);
  for (let v = 0; v < variants; v++) for (let d = 0; d < directions; d++) {
    const angle = ((v / variants + d) * 2 * Math.PI) / directions;
    for (let s = 0; s < steps; s++) {
      const at = (v * directions + d) * steps + s, distance = (radius * (s + 1)) / steps;
      offsetX[at] = Math.round(Math.cos(angle) * distance); offsetY[at] = Math.round(Math.sin(angle) * distance);
      inverse[at] = 1 / Math.max(0.5, Math.hypot(offsetX[at], offsetY[at]));
    }
  }
  const raised = new Float32Array(field.length);
  for (let i = 0; i < field.length; i++) raised[i] = field[i] * depth;
  const reach = Math.ceil(radius) + 1;
  const pick = settings.tileable ? wrapIndex : clampIndex;
  for (let y = 0; y < height; y++) {
    const inside = y >= reach && y < height - reach;
    for (let x = 0; x < width; x++) {
      const here = raised[y * width + x];
      const base = ((x * 7 + y * 13) % variants) * directions * steps;
      const fast = inside && x >= reach && x < width - reach;
      let hidden = 0;
      for (let d = 0; d < directions; d++) {
        let steepest = 0;
        for (let s = 0; s < steps; s++) {
          const at = base + d * steps + s;
          const sample = fast ? raised[(y + offsetY[at]) * width + x + offsetX[at]] : raised[pick(y + offsetY[at], height) * width + pick(x + offsetX[at], width)];
          const rise = (sample - here) * inverse[at];
          if (rise > steepest) steepest = rise;
        }
        hidden += steepest / Math.sqrt(1 + steepest * steepest);
      }
      out[y * width + x] = 1 - hidden / directions;
    }
  }
  const smooth = blur(out, width, height, 1, settings.tileable);
  for (let i = 0; i < smooth.length; i++) smooth[i] = clamp01(smooth[i]);
  return smooth;
}

/**
 * Roughness from the photo's local brightness: brighter (or darker) than its
 * surroundings means smoother (or rougher), around the overall setting, and
 * crevices read a little rougher.
 */
export function roughnessFrom(light: Float32Array, occlusion: Float32Array, width: number, height: number, settings: Pick<MaterialSettings, "roughness" | "variation" | "brighter" | "tileable">): Float32Array {
  const broad = blur(light, width, height, Math.min(width, height) / 16, settings.tileable);
  const local = new Float32Array(light.length);
  for (let i = 0; i < local.length; i++) local[i] = light[i] - broad[i];
  const relative = stretch(local);
  const sign = settings.brighter === "rougher" ? 1 : -1;
  const out = new Float32Array(light.length);
  for (let i = 0; i < out.length; i++) out[i] = Math.max(0.02, Math.min(1, settings.roughness + settings.variation * (sign * (relative[i] - 0.5) + (1 - occlusion[i]) * 0.5)));
  return out;
}

export interface MaterialMaps {
  width: number;
  height: number;
  /** RGBA, opaque. */
  baseColor: Uint8ClampedArray;
  /** 0–1. */
  heightField: Float32Array;
  /** RGBA tangent-space normals in the engine's convention. */
  normal: Uint8ClampedArray;
  /** 0–1. */
  roughness: Float32Array;
  /** 0–1, 1 = open. */
  occlusion: Float32Array;
  /** Whether lighter parts were read as raised (the answer "auto" settled on). */
  lighterRaised: boolean;
}

/**
 * Whether lighter parts stand up. Grooves and cracks are usually thin, so
 * the tone that makes up the thin minority of the detail is taken as low:
 * dark cracks in stone (a long dark tail, negative skew) mean lighter is
 * raised; light mortar between darker bricks (positive skew) means darker is.
 */
export function lighterIsRaised(light: Float32Array, width: number, height: number, wrap: boolean): boolean {
  const broad = blur(light, width, height, Math.min(width, height) / 16, wrap);
  let mean = 0;
  for (let i = 0; i < light.length; i++) mean += light[i] - broad[i];
  mean /= light.length || 1;
  let second = 0, third = 0;
  for (let i = 0; i < light.length; i++) { const d = light[i] - broad[i] - mean; second += d * d; third += d * d * d; }
  second /= light.length || 1; third /= light.length || 1;
  const skew = second > 0 ? third / second ** 1.5 : 0;
  return skew <= 0.25;
}

/**
 * Builds every map for one photo, remembering each stage, so changing a
 * roughness setting doesn't recompute height and shadow detail. `scale` is
 * the working size over the full size (below 1 for the preview); pixel
 * sizes shrink with it so the preview matches the export.
 */
export class MaterialBuilder {
  readonly width: number;
  readonly height: number;
  private readonly rgba: Uint8ClampedArray;
  private readonly scale: number;
  private readonly light: Float32Array;
  private readonly stages = new Map<string, { key: string; value: unknown }>();
  constructor(rgba: Uint8ClampedArray, width: number, height: number, scale = 1) {
    this.rgba = rgba; this.width = width; this.height = height; this.scale = scale;
    this.light = luminance(rgba, width, height);
  }

  private stage<T>(name: string, key: unknown[], compute: () => T): T {
    const id = JSON.stringify(key), cached = this.stages.get(name);
    if (cached && cached.key === id) return cached.value as T;
    const value = compute();
    this.stages.set(name, { key: id, value });
    return value;
  }

  build(settings: MaterialSettings, report: (step: string, share: number) => void = () => {}): MaterialMaps {
    const { width, height, light, scale } = this;
    const wrap = settings.tileable;
    report("Taking the lighting out", 0.1);
    const baseColor = this.stage("base", [settings.delight, wrap], () => delight(this.rgba, light, width, height, settings.delight, wrap));
    const lighter = settings.raised === "auto" ? this.stage("raised", [wrap], () => lighterIsRaised(light, width, height, wrap)) : settings.raised === "lighter";
    report("Reading height", 0.3);
    const heightKey = [settings.detail, lighter, wrap];
    const heightField = this.stage("height", heightKey, () => heightFrom(light, width, height, { detail: settings.detail, tileable: wrap, invert: !lighter }, scale));
    report("Building normals", 0.5);
    const convention = ENGINES[settings.engine].convention;
    const normal = this.stage("normal", [...heightKey, settings.strength, convention], () => normalMap(heightField, null, width, height, settings.strength * scale, convention, wrap));
    report("Tracing shadow detail", 0.6);
    const occlusionKey = [...heightKey, settings.occlusion, settings.reach];
    const occlusion = this.stage("occlusion", occlusionKey, () => occlusionFrom(heightField, width, height, settings));
    report("Estimating roughness", 0.9);
    const roughness = this.stage("roughness", [...occlusionKey, settings.roughness, settings.variation, settings.brighter], () => roughnessFrom(light, occlusion, width, height, settings));
    return { width, height, baseColor, heightField, normal, roughness, occlusion, lighterRaised: lighter };
  }
}

/** Every map for one photo, without keeping the stages. */
export function buildMaterial(rgba: Uint8ClampedArray, width: number, height: number, settings: MaterialSettings, scale = 1, report?: (step: string, share: number) => void): MaterialMaps {
  return new MaterialBuilder(rgba, width, height, scale).build(settings, report);
}

/** Grayscale 0–1 to opaque RGBA. */
export function grayRgba(values: Float32Array): Uint8ClampedArray {
  const out = new Uint8ClampedArray(values.length * 4);
  for (let i = 0; i < values.length; i++) { const v = Math.round(clamp01(values[i]) * 255); out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = v; out[i * 4 + 3] = 255; }
  return out;
}

/** Occlusion, roughness and metallic in R, G and B (Unreal, Godot, glTF). */
export function packOrm(occlusion: Float32Array, roughness: Float32Array, metallic = 0): Uint8ClampedArray {
  const out = new Uint8ClampedArray(occlusion.length * 4);
  for (let i = 0; i < occlusion.length; i++) { out[i * 4] = Math.round(clamp01(occlusion[i]) * 255); out[i * 4 + 1] = Math.round(clamp01(roughness[i]) * 255); out[i * 4 + 2] = Math.round(metallic * 255); out[i * 4 + 3] = 255; }
  return out;
}

/** Metallic in RGB and smoothness (1 − roughness) in alpha (Unity). */
export function packMetallicSmoothness(roughness: Float32Array, metallic = 0): Uint8ClampedArray {
  const out = new Uint8ClampedArray(roughness.length * 4);
  const m = Math.round(metallic * 255);
  for (let i = 0; i < roughness.length; i++) { out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = m; out[i * 4 + 3] = Math.round((1 - clamp01(roughness[i])) * 255); }
  return out;
}

/** A Godot 4 ORMMaterial3D that points at the exported textures next to it. */
export function godotMaterial(name: string, files: { baseColor: string; orm: string; normal: string }): string {
  return [
    `[gd_resource type="ORMMaterial3D" load_steps=4 format=3]`,
    ``,
    `[ext_resource type="Texture2D" path="${files.baseColor}" id="1_albedo"]`,
    `[ext_resource type="Texture2D" path="${files.orm}" id="2_orm"]`,
    `[ext_resource type="Texture2D" path="${files.normal}" id="3_normal"]`,
    ``,
    `[resource]`,
    `resource_name = "${name.replace(/"/g, "")}"`,
    `albedo_texture = ExtResource("1_albedo")`,
    `orm_texture = ExtResource("2_orm")`,
    `normal_enabled = true`,
    `normal_texture = ExtResource("3_normal")`,
    ``,
  ].join("\n");
}
