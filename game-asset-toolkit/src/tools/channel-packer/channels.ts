/**
 * Texture channel packing: grayscale PBR maps into the packed textures
 * engines read (Unity's HDRP mask map and metallic-smoothness map, the ORM
 * map of Unreal, glTF and Godot), packed maps back into each other, and
 * packed maps out into separate ones. No DOM, so the worker and Node tests
 * share it.
 */

/** What a grayscale map, or one channel of a packed map, holds. */
export type Signal = "ao" | "roughness" | "smoothness" | "metallic" | "height" | "detail" | "opacity";

/** What a dropped file is: one grayscale map, or a packed texture in a known layout. */
export type InputKind = Signal | "orm" | "mask-map" | "metallic-smoothness" | "ignore";

export const INPUT_KINDS: { value: InputKind; label: string }[] = [
  { value: "ao", label: "Ambient occlusion" },
  { value: "roughness", label: "Roughness" },
  { value: "smoothness", label: "Smoothness / gloss" },
  { value: "metallic", label: "Metallic" },
  { value: "height", label: "Height / displacement" },
  { value: "detail", label: "Detail mask" },
  { value: "opacity", label: "Opacity" },
  { value: "orm", label: "Packed ORM (AO, roughness, metallic)" },
  { value: "mask-map", label: "Packed Unity HDRP mask map" },
  { value: "metallic-smoothness", label: "Packed Unity metallic-smoothness" },
  { value: "ignore", label: "Not used (color, normal…)" },
];

/** A channel of the output: where it comes from, inverted or not, and its value when nothing provides it. */
export interface ChannelSpec { signal: Signal | "one" | "zero"; invert: boolean }

export type LayoutId = "mask-map" | "metallic-smoothness" | "orm" | "separate";

export interface Layout {
  label: string;
  /** Appended to the set's name for the file. */
  suffix: string;
  channels: [ChannelSpec, ChannelSpec, ChannelSpec, ChannelSpec] | null;
  note: string;
}

const ch = (signal: ChannelSpec["signal"], invert = false): ChannelSpec => ({ signal, invert });

export const LAYOUTS: Record<LayoutId, Layout> = {
  "mask-map": { label: "Unity HDRP mask map", suffix: "_MaskMap", channels: [ch("metallic"), ch("ao"), ch("detail"), ch("smoothness")], note: "Metallic in R, occlusion in G, detail mask in B, smoothness in A: the Mask Map of HDRP's Lit shader. Turn off sRGB on the texture in Unity." },
  "metallic-smoothness": { label: "Unity metallic-smoothness (Built-in, URP)", suffix: "_MetallicSmoothness", channels: [ch("metallic"), ch("metallic"), ch("metallic"), ch("smoothness")], note: "Metallic in RGB and smoothness in A, for the Metallic slot of the Standard and URP Lit shaders with Smoothness source set to Metallic Alpha. Turn off sRGB in Unity." },
  orm: { label: "ORM: Unreal, glTF, Godot", suffix: "_ORM", channels: [ch("ao"), ch("roughness"), ch("metallic"), ch("one")], note: "Occlusion in R, roughness in G, metallic in B: Unreal's ORM, glTF's occlusion and metallic-roughness textures, and Godot's ORMMaterial3D. Import it as linear (not sRGB)." },
  separate: { label: "Separate grayscale maps", suffix: "", channels: null, note: "One grayscale PNG per map, unpacked from whatever came in." },
};

/** Values that stand in when no input provides a signal. */
export const DEFAULTS: Record<Signal, number> = { ao: 1, roughness: 0.5, smoothness: 0.5, metallic: 0, height: 0.5, detail: 1, opacity: 1 };

/** Signals a separate-maps export writes, in this order, when something provides them. */
export const SEPARATE: readonly { signal: Signal; suffix: string }[] = [
  { signal: "ao", suffix: "_AO" }, { signal: "roughness", suffix: "_Roughness" }, { signal: "metallic", suffix: "_Metallic" }, { signal: "height", suffix: "_Height" }, { signal: "detail", suffix: "_DetailMask" }, { signal: "opacity", suffix: "_Opacity" },
];

/* --------------------------------------------------------------- Naming */

/** Suffix words that name each kind, as Substance, Quixel, ambientCG, Poly Haven and engines write them. */
const KIND_WORDS: [InputKind, RegExp][] = [
  ["mask-map", /^(mask ?map|mask|hdrp ?mask|msk)$/],
  ["metallic-smoothness", /^(metallic ?smoothness|metallic ?gloss(iness)?|metal ?smooth|ms|mg)$/],
  ["orm", /^(orm|arm|occlusion ?roughness ?metal(lic|ness)?)$/],
  ["ao", /^(ao|ambient ?occlusion|occlusion|occ|ambocc|mixed ?ao)$/],
  ["roughness", /^(rough(ness)?|rgh|r)$/],
  ["smoothness", /^(smooth(ness)?|gloss(iness)?|glossy|gls)$/],
  ["metallic", /^(metal(lic|ness)?|mtl|met|m)$/],
  ["height", /^(height|disp(lacement)?|bump|h|depth)$/],
  ["detail", /^(detail ?mask|detail)$/],
  ["opacity", /^(opacity|alpha|transparency|mask ?alpha)$/],
  ["ignore", /^(albedo|base ?color|basecolor|bc|color|col|diffuse|diff|d|normal(s)?( ?(gl|dx|opengl|directx))?|nrm|nor( ?(gl|dx))?|n|emissive|emission|emit|e|preview|sss|specular|spec|cavity|curvature|translucency|thickness|id)$/],
];
/** Resolution and format words that don't name the map: "2K", "4096", "PNG"… */
const NOISE = /^(\d+k|\d{3,5}(px)?|png|jpe?g|tga|tiff?|exr|psd|v\d+|lod\d|var\d+|\d+bit|8bit|16bit)$/;

/** The kind a file name suggests, and its set's name: the file name without the kind and noise words. */
export function guessKind(fileName: string): { kind: InputKind | null; base: string } {
  const stem = fileName.replace(/\.[^.]+$/, "");
  const words = stem.split(/[_\-. ]+/).filter(Boolean);
  // Join camel-case runs like "AmbientOcclusion" and "MetallicSmoothness" into their words.
  const split = (word: string) => word.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  for (let take = 3; take >= 1; take--) {
    for (let end = words.length; end >= take; end--) {
      const phrase = words.slice(end - take, end).map(split).join(" ");
      const found = KIND_WORDS.find(([, pattern]) => pattern.test(phrase));
      if (!found) continue;
      // Single letters only count as the very last word ("Rock_R.png"), so "M" in a name isn't read as metallic.
      if (/^[a-z]$/.test(phrase) && end !== words.length) continue;
      const rest = [...words.slice(0, end - take), ...words.slice(end)].filter((word) => !NOISE.test(word.toLowerCase()));
      return { kind: found[0], base: rest.join("_") || stem };
    }
  }
  return { kind: null, base: words.filter((word) => !NOISE.test(word.toLowerCase())).join("_") || stem };
}

export interface NamedFile { name: string }
export interface TextureSet<F extends NamedFile> { name: string; inputs: { file: F; kind: InputKind }[] }

/** Groups files into texture sets by their name without the kind word, e.g. Rock_AO and Rock_Roughness. */
export function groupSets<F extends NamedFile>(files: readonly F[]): TextureSet<F>[] {
  const sets = new Map<string, TextureSet<F>>();
  for (const file of files) {
    const { kind, base } = guessKind(file.name);
    const key = base.toLowerCase();
    if (!sets.has(key)) sets.set(key, { name: base, inputs: [] });
    sets.get(key)!.inputs.push({ file, kind: kind ?? "ignore" });
  }
  return [...sets.values()];
}

/* -------------------------------------------------------------- Packing */

export interface Raster { width: number; height: number; data: Uint8Array }
export interface Input { kind: InputKind; raster: Raster }

/** Which channel of which input gives a signal, in the order they're preferred. */
function sources(signal: Signal, inputs: readonly Input[]): { raster: Raster; channel: number | "gray"; invert: boolean } | null {
  const direct = inputs.find((input) => input.kind === signal);
  if (direct) return { raster: direct.raster, channel: "gray", invert: false };
  const opposite = signal === "roughness" ? "smoothness" : signal === "smoothness" ? "roughness" : null;
  const flipped = opposite ? inputs.find((input) => input.kind === opposite) : undefined;
  if (flipped) return { raster: flipped.raster, channel: "gray", invert: true };
  const packed: Partial<Record<InputKind, Partial<Record<Signal, [number, boolean]>>>> = {
    orm: { ao: [0, false], roughness: [1, false], smoothness: [1, true], metallic: [2, false] },
    "mask-map": { metallic: [0, false], ao: [1, false], detail: [2, false], smoothness: [3, false], roughness: [3, true] },
    "metallic-smoothness": { metallic: [0, false], smoothness: [3, false], roughness: [3, true] },
  };
  for (const input of inputs) {
    const entry = packed[input.kind]?.[signal];
    if (entry) return { raster: input.raster, channel: entry[0], invert: entry[1] };
  }
  return null;
}

/** Whether some input provides `signal` (directly, inverted, or from a packed texture). */
export function provides(signal: Signal, inputs: readonly Input[]): boolean {
  return sources(signal, inputs) !== null;
}

/** One signal as bytes, 0 to 255, at the inputs' size. */
export function signalBytes(signal: Signal, inputs: readonly Input[], width: number, height: number, fallback = DEFAULTS[signal]): Uint8Array {
  const out = new Uint8Array(width * height);
  const source = sources(signal, inputs);
  if (!source) { out.fill(Math.round(fallback * 255)); return out; }
  const { raster, channel, invert } = source;
  const data = raster.data;
  for (let i = 0; i < out.length; i++) {
    let value: number;
    if (channel === "gray") {
      // Grayscale maps: the average of RGB, which is any channel for true gray.
      value = Math.round((data[i * 4] + data[i * 4 + 1] + data[i * 4 + 2]) / 3);
    } else value = data[i * 4 + channel];
    out[i] = invert ? 255 - value : value;
  }
  return out;
}

/** Packs the inputs into `layout` as RGBA bytes. Inputs must already share one size. */
export function pack(layout: LayoutId, inputs: readonly Input[], width: number, height: number, fallbacks: Partial<Record<Signal, number>> = {}): Uint8Array {
  const channels = LAYOUTS[layout].channels;
  if (!channels) throw new Error("Separate maps aren't one packed texture; use unpack.");
  const out = new Uint8Array(width * height * 4);
  const cache = new Map<string, Uint8Array>();
  channels.forEach((spec, c) => {
    let values: Uint8Array;
    if (spec.signal === "one" || spec.signal === "zero") values = new Uint8Array(width * height).fill(spec.signal === "one" ? 255 : 0);
    else {
      const key = spec.signal;
      if (!cache.has(key)) cache.set(key, signalBytes(spec.signal, inputs, width, height, fallbacks[spec.signal] ?? DEFAULTS[spec.signal]));
      values = cache.get(key)!;
    }
    for (let i = 0; i < values.length; i++) out[i * 4 + c] = spec.invert ? 255 - values[i] : values[i];
  });
  return out;
}

/** Separate grayscale maps for every signal the inputs provide. */
export function unpack(inputs: readonly Input[], width: number, height: number): { signal: Signal; suffix: string; values: Uint8Array }[] {
  return SEPARATE.filter(({ signal }) => provides(signal, inputs)).map(({ signal, suffix }) => ({ signal, suffix, values: signalBytes(signal, inputs, width, height) }));
}

/** Signals a layout uses that nothing provides, so their defaults fill in. */
export function missing(layout: LayoutId, inputs: readonly Input[]): Signal[] {
  const channels = LAYOUTS[layout].channels;
  if (!channels) return [];
  const used = new Set(channels.map((spec) => spec.signal).filter((signal): signal is Signal => signal !== "one" && signal !== "zero"));
  return [...used].filter((signal) => !provides(signal, inputs));
}

/** The size every input is resampled to: the largest width and height among them. */
export function targetSize(sizes: readonly { width: number; height: number }[]): { width: number; height: number } {
  return { width: Math.max(1, ...sizes.map((s) => s.width)), height: Math.max(1, ...sizes.map((s) => s.height)) };
}

/**
 * Stretches a raster to the target size with bilinear filtering, channel by channel. Inputs only ever grow
 * (the target is the largest width and height), and alpha is data here, so nothing is premultiplied.
 */
export function resample(raster: Raster, width: number, height: number): Raster {
  if (raster.width === width && raster.height === height) return raster;
  const { width: sw, height: sh, data } = raster;
  const out = new Uint8Array(width * height * 4);
  const x0s = new Int32Array(width), x1s = new Int32Array(width), txs = new Float32Array(width);
  for (let x = 0; x < width; x++) {
    const fx = Math.min(sw - 1, Math.max(0, (x + 0.5) * (sw / width) - 0.5));
    x0s[x] = Math.floor(fx); x1s[x] = Math.min(sw - 1, x0s[x] + 1); txs[x] = fx - x0s[x];
  }
  for (let y = 0; y < height; y++) {
    const fy = Math.min(sh - 1, Math.max(0, (y + 0.5) * (sh / height) - 0.5));
    const y0 = Math.floor(fy), y1 = Math.min(sh - 1, y0 + 1), ty = fy - y0;
    const row0 = y0 * sw * 4, row1 = y1 * sw * 4;
    for (let x = 0; x < width; x++) {
      const a = row0 + x0s[x] * 4, b = row0 + x1s[x] * 4, c = row1 + x0s[x] * 4, d = row1 + x1s[x] * 4, tx = txs[x], o = (y * width + x) * 4;
      for (let k = 0; k < 4; k++) {
        const top = data[a + k] + (data[b + k] - data[a + k]) * tx, bottom = data[c + k] + (data[d + k] - data[c + k]) * tx;
        out[o + k] = Math.round(top + (bottom - top) * ty);
      }
    }
  }
  return { width, height, data: out };
}
