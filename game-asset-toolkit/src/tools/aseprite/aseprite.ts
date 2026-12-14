/**
 * The Aseprite Converter's core: play order for tags, sprite sheet layout
 * (trimming, merging duplicate frames, padding), Aseprite-format JSON that
 * Phaser, PixiJS and engine importers read, and Godot 4 SpriteFrames. No DOM,
 * so workers and Node tests share it.
 */

export interface AseLayer { name: string; type: "normal" | "group" | "tilemap"; visible: boolean; parent: number; blend: string; opacity: number }
export interface AseTag { name: string; from: number; to: number; direction: "forward" | "reverse" | "pingpong"; repeat: number }
export interface AseSliceKey { frame: number; x: number; y: number; w: number; h: number; center: [number, number, number, number] | null; pivot: [number, number] | null }
export interface AseSlice { name: string; keys: AseSliceKey[] }
export interface AseInfo {
  width: number;
  height: number;
  colorMode: "rgba" | "grayscale" | "indexed";
  /** Duration of each frame in milliseconds. */
  frames: number[];
  layers: AseLayer[];
  tags: AseTag[];
  slices: AseSlice[];
}

export const ASE_LIMITS = { bytes: 64 * 1024 ** 2, pixels: 96 * 1024 * 1024, sheetSide: 16384 };

/** Frame indices in play order: reverse runs backwards, ping-pong goes there and back without repeating the ends. */
export function tagOrder(tag: Pick<AseTag, "from" | "to" | "direction">): number[] {
  const forward: number[] = [];
  for (let frame = tag.from; frame <= tag.to; frame++) forward.push(frame);
  if (tag.direction === "reverse") return forward.reverse();
  if (tag.direction === "pingpong") return [...forward, ...forward.slice(1, -1).reverse()];
  return forward;
}

/** Whether a layer is shown, counting the groups it sits in. */
export function isShown(layers: readonly AseLayer[], visible: readonly boolean[], index: number): boolean {
  for (let at = index; at >= 0; at = layers[at].parent) if (!visible[at]) return false;
  return true;
}

export const stem = (name: string) => name.replace(/\.(aseprite|ase)$/i, "").replace(/[^A-Za-z0-9._-]+/g, "_") || "sprite";

// ---------------------------------------------------------------------------
// Sprite sheets

export type Layout = "packed" | "grid" | "rows" | "horizontal" | "vertical";

export interface SheetOptions {
  layout: Layout;
  /** Transparent pixels between frames and around the edge. */
  padding: number;
  /** Cut each frame to its visible pixels; the JSON says where it sat. */
  trim: boolean;
  /** Store identical frames once. */
  merge: boolean;
  /** Whole-pixel scale, nearest neighbor. */
  scale: number;
}

export const SHEET_DEFAULTS: SheetOptions = { layout: "packed", padding: 1, trim: true, merge: true, scale: 1 };

export interface Bounds { x: number; y: number; w: number; h: number }

/** The smallest box around pixels with any alpha; null for a fully clear frame. */
export function alphaBounds(data: Uint8Array | Uint8ClampedArray, width: number, height: number): Bounds | null {
  let left = width, top = height, right = -1, bottom = -1;
  for (let y = 0; y < height; y++) {
    const row = y * width * 4;
    for (let x = 0; x < width; x++) {
      if (data[row + x * 4 + 3] === 0) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  return right < 0 ? null : { x: left, y: top, w: right - left + 1, h: bottom - top + 1 };
}

/** A fast hash of a frame's pixels inside a box, for spotting duplicates. */
function hashBox(data: Uint8Array | Uint8ClampedArray, width: number, box: Bounds): string {
  let a = 0x811c9dc5, b = 0x01000193;
  for (let y = box.y; y < box.y + box.h; y++) {
    const row = (y * width + box.x) * 4;
    for (let i = 0; i < box.w * 4; i++) { a = Math.imul(a ^ data[row + i], 16777619); b = Math.imul(b + data[row + i], 2246822519) ^ (b >>> 13); }
  }
  return `${box.w}x${box.h}:${(a >>> 0).toString(36)}:${(b >>> 0).toString(36)}`;
}

function sameBox(a: Uint8Array | Uint8ClampedArray, ab: Bounds, b: Uint8Array | Uint8ClampedArray, bb: Bounds, width: number): boolean {
  if (ab.w !== bb.w || ab.h !== bb.h) return false;
  for (let y = 0; y < ab.h; y++) {
    const ra = ((ab.y + y) * width + ab.x) * 4, rb = ((bb.y + y) * width + bb.x) * 4;
    for (let i = 0; i < ab.w * 4; i++) if (a[ra + i] !== b[rb + i]) return false;
  }
  return true;
}

export interface SheetFrame {
  /** Where the frame's pixels sit in the sheet (scaled). */
  frame: Bounds;
  trimmed: boolean;
  /** Where those pixels sat in the full frame (scaled). */
  source: Bounds;
  /** The first frame with the same pixels, when merged. */
  duplicateOf: number | null;
  duration: number;
}

export interface SheetPlan { width: number; height: number; frames: SheetFrame[]; frameWidth: number; frameHeight: number }

/** Rows of frame indices: one per tag for the "rows" layout, untagged frames last. */
function tagRows(count: number, tags: readonly AseTag[]): number[][] {
  const used = new Set<number>(), rows: number[][] = [];
  for (const tag of tags) {
    const row: number[] = [];
    for (let frame = tag.from; frame <= tag.to; frame++) if (!used.has(frame) && frame < count) { row.push(frame); used.add(frame); }
    if (row.length) rows.push(row);
  }
  const rest = [...Array(count).keys()].filter((frame) => !used.has(frame));
  if (rest.length) rows.push(rest);
  return rows;
}

/**
 * Lays out frames on one sheet. Sizes and positions are in output pixels
 * (after scaling). Merged duplicates share their first copy's spot.
 */
export function planSheet(frames: readonly (Uint8Array | Uint8ClampedArray)[], width: number, height: number, info: Pick<AseInfo, "frames" | "tags">, options: SheetOptions): SheetPlan {
  const scale = Math.max(1, Math.round(options.scale)), pad = Math.max(0, Math.round(options.padding));
  const boxes = frames.map((data) => (options.trim ? alphaBounds(data, width, height) ?? { x: 0, y: 0, w: 1, h: 1 } : { x: 0, y: 0, w: width, h: height }));
  const duplicateOf: (number | null)[] = frames.map(() => null);
  if (options.merge) {
    const seen = new Map<string, number[]>();
    frames.forEach((data, index) => {
      const key = hashBox(data, width, boxes[index]);
      const candidates = seen.get(key) ?? [];
      const match = candidates.find((other) => sameBox(frames[other], boxes[other], data, boxes[index], width));
      if (match !== undefined) duplicateOf[index] = match;
      else { candidates.push(index); seen.set(key, candidates); }
    });
  }
  const unique = frames.map((_, index) => index).filter((index) => duplicateOf[index] === null);
  const size = (index: number) => [boxes[index].w * scale, boxes[index].h * scale] as const;
  const place = new Map<number, [number, number]>();
  let sheetWidth = 0, sheetHeight = 0;
  const put = (index: number, x: number, y: number) => {
    place.set(index, [x, y]);
    const [w, h] = size(index);
    sheetWidth = Math.max(sheetWidth, x + w + pad);
    sheetHeight = Math.max(sheetHeight, y + h + pad);
  };
  const shelves = (rows: number[][]) => {
    let y = pad;
    for (const row of rows) {
      let x = pad, tallest = 0;
      for (const index of row) { put(index, x, y); const [w, h] = size(index); x += w + pad; tallest = Math.max(tallest, h); }
      y += tallest + pad;
    }
  };
  if (options.layout === "horizontal") shelves([unique]);
  else if (options.layout === "vertical") shelves(unique.map((index) => [index]));
  else if (options.layout === "rows") shelves(tagRows(frames.length, info.tags).map((row) => row.filter((index) => duplicateOf[index] === null)).filter((row) => row.length));
  else if (options.layout === "grid") {
    const columns = Math.max(1, Math.ceil(Math.sqrt(unique.length)));
    const cellWidth = Math.max(...unique.map((index) => size(index)[0])), cellHeight = Math.max(...unique.map((index) => size(index)[1]));
    unique.forEach((index, at) => put(index, pad + (at % columns) * (cellWidth + pad), pad + Math.floor(at / columns) * (cellHeight + pad)));
  } else {
    // Shelf packing, tallest first, aiming for a roughly square sheet.
    const area = unique.reduce((sum, index) => sum + (size(index)[0] + pad) * (size(index)[1] + pad), 0);
    const target = Math.max(Math.max(0, ...unique.map((index) => size(index)[0] + pad * 2)), Math.ceil(Math.sqrt(area * 1.1)));
    const order = [...unique].sort((a, b) => size(b)[1] - size(a)[1] || size(b)[0] - size(a)[0] || a - b);
    let x = pad, y = pad, tallest = 0;
    for (const index of order) {
      const [w, h] = size(index);
      if (x > pad && x + w + pad > target) { x = pad; y += tallest + pad; tallest = 0; }
      put(index, x, y);
      x += w + pad;
      tallest = Math.max(tallest, h);
    }
  }
  return {
    width: Math.max(1, sheetWidth), height: Math.max(1, sheetHeight), frameWidth: width * scale, frameHeight: height * scale,
    frames: frames.map((_, index) => {
      const owner = duplicateOf[index] ?? index;
      const [x, y] = place.get(owner)!;
      const box = boxes[index];
      return {
        frame: { x, y, w: box.w * scale, h: box.h * scale },
        trimmed: box.w !== width || box.h !== height,
        source: { x: box.x * scale, y: box.y * scale, w: box.w * scale, h: box.h * scale },
        duplicateOf: duplicateOf[index],
        duration: info.frames[index] ?? 100,
      };
    }),
  };
}

/** Draws the planned sheet as RGBA. */
export function drawSheet(frames: readonly (Uint8Array | Uint8ClampedArray)[], width: number, plan: SheetPlan, scale: number): Uint8Array {
  const out = new Uint8Array(plan.width * plan.height * 4);
  const s = Math.max(1, Math.round(scale));
  plan.frames.forEach((entry, index) => {
    if (entry.duplicateOf !== null) return;
    const data = frames[index];
    const sx = entry.source.x / s, sy = entry.source.y / s;
    for (let y = 0; y < entry.frame.h; y++) {
      const from = ((sy + Math.floor(y / s)) * width + sx) * 4, to = ((entry.frame.y + y) * plan.width + entry.frame.x) * 4;
      if (s === 1) { out.set(data.subarray(from, from + entry.frame.w * 4), to); continue; }
      for (let x = 0; x < entry.frame.w; x++) {
        const p = from + Math.floor(x / s) * 4;
        out[to + x * 4] = data[p]; out[to + x * 4 + 1] = data[p + 1]; out[to + x * 4 + 2] = data[p + 2]; out[to + x * 4 + 3] = data[p + 3];
      }
    }
  });
  return out;
}

/** Nearest-neighbor upscale by a whole number. */
export function scaleImage(data: Uint8Array | Uint8ClampedArray, width: number, height: number, scale: number): Uint8Array {
  const s = Math.max(1, Math.round(scale));
  if (s === 1) return data instanceof Uint8Array ? data : new Uint8Array(data);
  const out = new Uint8Array(width * s * height * s * 4);
  for (let y = 0; y < height * s; y++) for (let x = 0; x < width * s; x++) {
    const from = (Math.floor(y / s) * width + Math.floor(x / s)) * 4, to = (y * width * s + x) * 4;
    out[to] = data[from]; out[to + 1] = data[from + 1]; out[to + 2] = data[from + 2]; out[to + 3] = data[from + 3];
  }
  return out;
}

// ---------------------------------------------------------------------------
// Data files

export const frameName = (title: string, index: number) => `${title} ${index}.aseprite`;

/**
 * Aseprite's own JSON layout ("hash" or "array" frames), as its CLI writes
 * it, so Phaser's createFromAseprite, PixiJS and engine importers read it.
 */
export function asepriteJson(title: string, image: string, plan: SheetPlan, info: AseInfo, layers: readonly boolean[], format: "hash" | "array", scale: number): string {
  const entry = (sheet: SheetFrame) => ({
    frame: sheet.frame,
    rotated: false,
    trimmed: sheet.trimmed,
    spriteSourceSize: sheet.source,
    sourceSize: { w: plan.frameWidth, h: plan.frameHeight },
    duration: sheet.duration,
  });
  const frames = format === "hash"
    ? Object.fromEntries(plan.frames.map((sheet, index) => [frameName(title, index), entry(sheet)]))
    : plan.frames.map((sheet, index) => ({ filename: frameName(title, index), ...entry(sheet) }));
  const s = Math.max(1, Math.round(scale));
  const meta = {
    // The layout is Aseprite's; the app field says what wrote it.
    app: "Rabbit Aseprite Converter",
    version: "1.3",
    image,
    format: "RGBA8888",
    size: { w: plan.width, h: plan.height },
    scale: "1",
    frameTags: info.tags.map((tag) => ({ name: tag.name, from: tag.from, to: tag.to, direction: tag.direction, ...(tag.repeat ? { repeat: String(tag.repeat) } : {}) })),
    layers: info.layers.filter((layer, index) => layer.type !== "group" && isShown(info.layers, layers, index)).map((layer) => ({ name: layer.name, opacity: layer.opacity, blendMode: layer.blend })),
    slices: info.slices.map((slice) => ({
      name: slice.name,
      color: "#0000ffff",
      keys: slice.keys.map((key) => ({
        frame: key.frame,
        bounds: { x: key.x * s, y: key.y * s, w: key.w * s, h: key.h * s },
        ...(key.center ? { center: { x: key.center[0] * s, y: key.center[1] * s, w: key.center[2] * s, h: key.center[3] * s } } : {}),
        ...(key.pivot ? { pivot: { x: key.pivot[0] * s, y: key.pivot[1] * s } } : {}),
      })),
    })),
  };
  // PixiJS builds AnimatedSprite lists from a root "animations" map; Phaser and Aseprite tools ignore it.
  const pixi = Object.fromEntries(animations(info, title).map((animation) => [animation.name, animation.order.map((index) => frameName(title, index))]));
  return JSON.stringify({ frames, animations: pixi, meta }, null, 1);
}

/** Frames in play order and how long each shows, for one animation. */
/** `repeat` is Aseprite's play count; 0 loops forever. */
export interface Animation { name: string; order: number[]; loop: boolean; repeat: number }

/** One animation per tag, or one with every frame when there are none. Names are made unique. */
export function animations(info: AseInfo, title: string): Animation[] {
  if (!info.tags.length) return [{ name: title, order: info.frames.map((_, index) => index), loop: true, repeat: 0 }];
  const seen = new Map<string, number>();
  return info.tags.map((tag) => {
    const base = tag.name.trim() || "tag";
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    return { name: count === 1 ? base : `${base}-${count}`, order: tagOrder(tag), loop: tag.repeat === 0, repeat: tag.repeat };
  });
}

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
const godotString = (text: string) => `"${text.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
const num = (value: number) => (Number.isInteger(value) ? `${value}.0` : String(Math.round(value * 10000) / 10000));

/**
 * A Godot 4 SpriteFrames resource: an AtlasTexture per sheet spot (with
 * margins that put trimmed frames back in place), one animation per tag.
 * Speed comes from the shortest common step between frame durations, and
 * each frame's duration is a multiple of it.
 */
export function godotSpriteFrames(image: string, plan: SheetPlan, info: AseInfo, title: string): string {
  const steps = info.frames.filter((ms) => ms > 0);
  const step = steps.length ? steps.reduce((a, b) => gcd(a, b)) : 100;
  const used = new Map<string, number>();
  const atlas: string[] = [];
  const textureFor = (index: number) => {
    const sheet = plan.frames[index];
    const margin = [sheet.source.x, sheet.source.y, plan.frameWidth - sheet.source.w, plan.frameHeight - sheet.source.h];
    const key = `${sheet.frame.x},${sheet.frame.y},${sheet.frame.w},${sheet.frame.h},${margin}`;
    if (!used.has(key)) {
      used.set(key, used.size + 1);
      const id = used.size;
      atlas.push(`[sub_resource type="AtlasTexture" id="AtlasTexture_${id}"]\natlas = ExtResource("1_sheet")\nregion = Rect2(${sheet.frame.x}, ${sheet.frame.y}, ${sheet.frame.w}, ${sheet.frame.h})${sheet.trimmed ? `\nmargin = Rect2(${margin.join(", ")})` : ""}\nfilter_clip = true\n`);
    }
    return `SubResource("AtlasTexture_${used.get(key)}")`;
  };
  const list = animations(info, title).map((animation) => {
    const frames = animation.order.map((index) => `{\n"duration": ${num((info.frames[index] || step) / step)},\n"texture": ${textureFor(index)}\n}`);
    return `{\n"frames": [${frames.join(", ")}],\n"loop": ${animation.loop},\n"name": &${godotString(animation.name)},\n"speed": ${num(1000 / step)}\n}`;
  });
  return `[gd_resource type="SpriteFrames" load_steps=${atlas.length + 2} format=3]\n\n[ext_resource type="Texture2D" path="res://${image}" id="1_sheet"]\n\n${atlas.join("\n")}\n[resource]\nanimations = [${list.join(", ")}]\n`;
}
