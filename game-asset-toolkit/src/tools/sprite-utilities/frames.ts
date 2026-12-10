/**
 * Frame logic for GIF to Sprite Sheet, kept free of canvases so Node tests
 * run it: compositing GIF frames, timing a selection of frames, laying out
 * the sheet, and writing engine files.
 */

export interface Rect { x: number; y: number; w: number; h: number }

/** One decoded GIF image as gifuct-js gives it: an RGBA patch placed on the logical screen. */
export interface GifPatch { left: number; top: number; width: number; height: number; disposal: number; patch: ArrayLike<number> }

/**
 * Builds full frames from GIF patches. Many GIFs store only the part of each
 * frame that changed, and say how to clear it before the next one
 * (disposal): 1 keep it, 2 clear to the background, 3 restore what was
 * there before. Transparent patch pixels leave the pixels beneath them.
 */
export function gifCompositor(width: number, height: number, background: readonly [number, number, number, number] | null = null) {
  const pixels = new Uint8ClampedArray(width * height * 4);
  const fill = (rect: Rect) => {
    const [r, g, b, a] = background ?? [0, 0, 0, 0];
    for (let y = Math.max(0, rect.y); y < Math.min(height, rect.y + rect.h); y++) {
      for (let x = Math.max(0, rect.x); x < Math.min(width, rect.x + rect.w); x++) {
        const i = (y * width + x) * 4;
        pixels[i] = r; pixels[i + 1] = g; pixels[i + 2] = b; pixels[i + 3] = a;
      }
    }
  };
  fill({ x: 0, y: 0, w: width, h: height });
  let previous: (Rect & { disposal: number }) | null = null;
  let saved: Uint8ClampedArray | null = null;
  return {
    pixels,
    draw(frame: GifPatch): Uint8ClampedArray {
      if (previous?.disposal === 2) fill(previous);
      else if (previous?.disposal === 3 && saved) {
        for (let y = 0; y < previous.h; y++) pixels.set(saved.subarray(y * previous.w * 4, (y + 1) * previous.w * 4), ((previous.y + y) * width + previous.x) * 4);
      }
      const rect = { x: frame.left, y: frame.top, w: Math.min(frame.width, width - frame.left), h: Math.min(frame.height, height - frame.top) };
      saved = null;
      if (frame.disposal === 3) {
        saved = new Uint8ClampedArray(rect.w * rect.h * 4);
        for (let y = 0; y < rect.h; y++) saved.set(pixels.subarray(((rect.y + y) * width + rect.x) * 4, ((rect.y + y) * width + rect.x + rect.w) * 4), y * rect.w * 4);
      }
      for (let y = 0; y < rect.h; y++) {
        for (let x = 0; x < rect.w; x++) {
          const from = (y * frame.width + x) * 4;
          if (!frame.patch[from + 3]) continue;
          const to = ((rect.y + y) * width + rect.x + x) * 4;
          pixels[to] = frame.patch[from]; pixels[to + 1] = frame.patch[from + 1]; pixels[to + 2] = frame.patch[from + 2]; pixels[to + 3] = frame.patch[from + 3];
        }
      }
      previous = { ...rect, disposal: frame.disposal };
      return pixels;
    },
  };
}

/** The smallest box around every pixel that is not fully transparent, or null for an empty frame. */
export function contentBounds(pixels: ArrayLike<number>, width: number, height: number): Rect | null {
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!pixels[(y * width + x) * 4 + 3]) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      maxY = y;
    }
  }
  return maxX < 0 ? null : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

/** One box around all the given boxes. */
export function unionBounds(boxes: readonly (Rect | null)[]): Rect | null {
  let result: Rect | null = null;
  for (const box of boxes) {
    if (!box) continue;
    if (!result) { result = { ...box }; continue; }
    const x = Math.min(result.x, box.x), y = Math.min(result.y, box.y);
    result = { x, y, w: Math.max(result.x + result.w, box.x + box.w) - x, h: Math.max(result.y + result.h, box.y + box.h) - y };
  }
  return result;
}

/**
 * How long each kept frame shows, in milliseconds. A kept frame holds until
 * the next kept one, so dropping frames keeps the animation's length. The
 * last kept frame holds for the same stretch as the step before it when the
 * frames were kept at a regular step (every 2nd, every 3rd), so a sampled
 * loop keeps its full length too.
 */
export function keptDurations(durations: readonly number[], kept: readonly number[]): number[] {
  if (!kept.length) return [];
  const sorted = [...kept].sort((a, b) => a - b);
  const gaps = sorted.slice(1).map((value, i) => value - sorted[i]);
  const step = gaps.length && gaps.every((gap) => gap === gaps[0]) ? gaps[0] : 1;
  const span = (from: number, to: number) => { let total = 0; for (let i = from; i < Math.min(to, durations.length); i++) total += durations[i]; return total; };
  return sorted.map((index, i) => span(index, i + 1 < sorted.length ? sorted[i + 1] : index + step));
}

/** Kept frames for a quick choice: every frame, every nth, or a range. */
export function everyNth(count: number, step: number, first = 0, last = count - 1): number[] {
  const result: number[] = [];
  for (let i = Math.max(0, first); i <= Math.min(last, count - 1); i += Math.max(1, step)) result.push(i);
  return result;
}

export interface SheetLayout { columns: number; rows: number; width: number; height: number; cells: Rect[] }

/**
 * Places `count` frames of `cell` size in a grid with `padding` on every
 * side of each frame. Zero columns picks a layout close to square.
 */
export function sheetLayout(count: number, cell: { w: number; h: number }, columns: number, padding: number): SheetLayout {
  const cellWidth = cell.w + padding * 2, cellHeight = cell.h + padding * 2;
  const cols = Math.max(1, Math.min(count, columns > 0 ? columns : Math.round(Math.sqrt((count * cellHeight) / cellWidth)) || 1));
  const rows = Math.max(1, Math.ceil(count / cols));
  const cells: Rect[] = [];
  for (let i = 0; i < count; i++) cells.push({ x: (i % cols) * cellWidth + padding, y: Math.floor(i / cols) * cellHeight + padding, w: cell.w, h: cell.h });
  return { columns: cols, rows, width: cols * cellWidth, height: rows * cellHeight, cells };
}

export interface SheetFrame { name: string; rect: Rect; duration: number }

/**
 * A JSON atlas in the TexturePacker "JSON Array" layout with Aseprite's
 * frame durations and tags, which Phaser reads (load.atlas, and
 * anims.createFromAseprite for the timing) and PixiJS reads (Spritesheet,
 * with its `animations` list).
 */
export function atlasJson(frames: readonly SheetFrame[], image: string, size: { w: number; h: number }, animation: string, loop: boolean): string {
  return JSON.stringify({
    frames: frames.map((frame) => ({
      filename: frame.name,
      frame: frame.rect,
      rotated: false,
      trimmed: false,
      spriteSourceSize: { x: 0, y: 0, w: frame.rect.w, h: frame.rect.h },
      sourceSize: { w: frame.rect.w, h: frame.rect.h },
      duration: Math.round(frame.duration),
    })),
    animations: { [animation]: frames.map((frame) => frame.name) },
    meta: {
      app: "Rabbit (rabbit tools)",
      version: "1",
      image,
      format: "RGBA8888",
      size,
      scale: "1",
      frameTags: [{ name: animation, from: 0, to: frames.length - 1, direction: "forward", ...(loop ? {} : { repeat: "1" }) }],
    },
  }, null, 2);
}

const godotString = (value: string) => `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
const godotNumber = (value: number) => (Math.round(value * 1000) / 1000).toString();

/**
 * A Godot 4 SpriteFrames resource for AnimatedSprite2D: one animation whose
 * frames are regions of the sheet. Godot times frames as a speed in frames
 * per second times a per-frame multiplier, so the shortest frame sets the
 * speed and longer ones get a larger multiplier.
 */
export function godotSpriteFrames(frames: readonly SheetFrame[], image: string, animation: string, loop: boolean): string {
  const shortest = Math.max(1, Math.min(...frames.map((frame) => frame.duration)));
  const lines = [`[gd_resource type="SpriteFrames" load_steps=${frames.length + 2} format=3]`, "", `[ext_resource type="Texture2D" path=${godotString(image)} id="1_sheet"]`, ""];
  frames.forEach((frame, i) => {
    lines.push(`[sub_resource type="AtlasTexture" id="AtlasTexture_${i + 1}"]`, `atlas = ExtResource("1_sheet")`, `region = Rect2(${frame.rect.x}, ${frame.rect.y}, ${frame.rect.w}, ${frame.rect.h})`, "");
  });
  const entries = frames.map((frame, i) => `{\n"duration": ${godotNumber(frame.duration / shortest)},\n"texture": SubResource("AtlasTexture_${i + 1}")\n}`);
  lines.push("[resource]", `animations = [{\n"frames": [${entries.join(", ")}],\n"loop": ${loop},\n"name": &${godotString(animation)},\n"speed": ${godotNumber(1000 / shortest)}\n}]`, "");
  return lines.join("\n");
}

/** A name safe to use in file names and engine resources. */
export function safeName(name: string): string {
  return name.replace(/\.[^.]+$/, "").replace(/[^a-zA-Z0-9_-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 80) || "sprite";
}
