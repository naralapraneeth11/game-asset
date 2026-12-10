/**
 * Finding sprites on a sheet, kept free of canvases so Node tests run it:
 * telling sprites from the background, grouping touching pixels into
 * sprites, joining parts a few pixels apart, ordering them as rows, and
 * guessing the grid of a regular sheet.
 */

import type { Rect } from "./frames";

/** Transparent sheets use alpha; opaque ones a solid background color picked from the corners. */
export type Background = { kind: "transparent" } | { kind: "color"; color: [number, number, number] };

export function detectBackground(pixels: ArrayLike<number>, width: number, height: number): Background {
  for (let i = 3; i < pixels.length; i += 4) if (pixels[i] < 255) return { kind: "transparent" };
  const corner = (x: number, y: number): [number, number, number] => { const i = (y * width + x) * 4; return [pixels[i], pixels[i + 1], pixels[i + 2]]; };
  const corners = [corner(0, 0), corner(width - 1, 0), corner(0, height - 1), corner(width - 1, height - 1)];
  const key = (c: number[]) => c.join(",");
  const counts = new Map<string, number>();
  for (const c of corners) counts.set(key(c), (counts.get(key(c)) ?? 0) + 1);
  const best = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
  return { kind: "color", color: corners.find((c) => key(c) === best)! };
}

/** 1 where a pixel belongs to a sprite. Colors within `tolerance` of the background count as background. */
export function foregroundMask(pixels: ArrayLike<number>, width: number, height: number, background: Background, tolerance = 24): Uint8Array {
  const mask = new Uint8Array(width * height);
  for (let p = 0, i = 0; p < mask.length; p++, i += 4) {
    if (background.kind === "transparent") mask[p] = pixels[i + 3] > 0 ? 1 : 0;
    else {
      const [r, g, b] = background.color;
      mask[p] = pixels[i + 3] > 0 && Math.max(Math.abs(pixels[i] - r), Math.abs(pixels[i + 1] - g), Math.abs(pixels[i + 2] - b)) > tolerance ? 1 : 0;
    }
  }
  return mask;
}

export interface FindOptions {
  /** Parts this many pixels apart or closer join into one sprite, such as a sword held a pixel away from a hand. */
  gap: number;
  /** Sprites with fewer pixels than this are dropped as specks. */
  minPixels: number;
}

/** Boxes around each group of touching pixels (8-connected), with their pixel counts. */
function islands(mask: Uint8Array, width: number, height: number): { rect: Rect; pixels: number }[] {
  const seen = new Uint8Array(mask.length), stack = new Int32Array(mask.length), found: { rect: Rect; pixels: number }[] = [];
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || seen[start]) continue;
    let top = 0, count = 0, minX = width, minY = height, maxX = 0, maxY = 0;
    stack[top++] = start; seen[start] = 1;
    while (top) {
      const p = stack[--top], x = p % width, y = (p - x) / width;
      count++;
      if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          if ((!dx && !dy) || nx < 0 || nx >= width) continue;
          const q = ny * width + nx;
          if (mask[q] && !seen[q]) { seen[q] = 1; stack[top++] = q; }
        }
      }
    }
    found.push({ rect: { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 }, pixels: count });
  }
  return found;
}

const gapBetween = (a: Rect, b: Rect) => Math.max(0, Math.max(a.x, b.x) - Math.min(a.x + a.w, b.x + b.w), Math.max(a.y, b.y) - Math.min(a.y + a.h, b.y + b.h));

/** Orders sprites as a reader would: rows top to bottom (sprites overlapping vertically share a row), left to right within each. */
export function readingOrder(boxes: readonly Rect[]): Rect[] {
  const rows: Rect[][] = [];
  for (const box of [...boxes].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const row = rows.find((candidate) => {
      const top = Math.min(...candidate.map((r) => r.y)), bottom = Math.max(...candidate.map((r) => r.y + r.h));
      const overlap = Math.min(bottom, box.y + box.h) - Math.max(top, box.y);
      return overlap > Math.min(box.h, bottom - top) / 2;
    });
    if (row) row.push(box); else rows.push([box]);
  }
  return rows.flatMap((row) => row.sort((a, b) => a.x - b.x));
}

type Group = { rect: Rect; pixels: number };

/**
 * Joins groups whose boxes come within `gap` pixels of each other. Each pass
 * sweeps the boxes sorted by left edge with a union-find, and passes repeat
 * until nothing joins, since a joined box can reach new neighbors.
 */
function joinClose(groups: Group[], gap: number): Group[] {
  let current = groups;
  for (;;) {
    const parent = current.map((_, i) => i);
    const find = (i: number) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
    const order = current.map((_, i) => i).sort((a, b) => current[a].rect.x - current[b].rect.x);
    let joined = false;
    for (let a = 0; a < order.length; a++) {
      const first = current[order[a]].rect;
      for (let b = a + 1; b < order.length; b++) {
        const second = current[order[b]].rect;
        if (second.x - (first.x + first.w) > gap) break;
        if (gapBetween(first, second) > gap) continue;
        const ra = find(order[a]), rb = find(order[b]);
        if (ra !== rb) { parent[rb] = ra; joined = true; }
      }
    }
    if (!joined) return current;
    const merged = new Map<number, Group>();
    current.forEach((group, i) => {
      const root = find(i), held = merged.get(root);
      if (!held) { merged.set(root, { rect: { ...group.rect }, pixels: group.pixels }); return; }
      const x = Math.min(held.rect.x, group.rect.x), y = Math.min(held.rect.y, group.rect.y);
      held.rect = { x, y, w: Math.max(held.rect.x + held.rect.w, group.rect.x + group.rect.w) - x, h: Math.max(held.rect.y + held.rect.h, group.rect.y + group.rect.h) - y };
      held.pixels += group.pixels;
    });
    current = [...merged.values()];
  }
}

/** The sprites on a sheet, in reading order. */
export function findSprites(mask: Uint8Array, width: number, height: number, options: FindOptions): Rect[] {
  const groups = joinClose(islands(mask, width, height), options.gap).filter((group) => group.pixels >= options.minPixels);
  return readingOrder(groups.map((group) => group.rect));
}

/**
 * The cell size of a regular sheet, if one is evident: the smallest whole
 * divisor of each side (8 px or more) whose grid lines all fall on empty
 * columns or rows. Strips of square frames with no gaps are recognized by
 * their shape instead. Null when no grid is evident.
 */
export function guessGrid(mask: Uint8Array, width: number, height: number): { columns: number; rows: number } | null {
  const emptyColumn = (x: number) => { for (let y = 0; y < height; y++) if (mask[y * width + x]) return false; return true; };
  const emptyRow = (y: number) => { for (let x = 0; x < width; x++) if (mask[y * width + x]) return false; return true; };
  const pick = (size: number, empty: (at: number) => boolean) => {
    for (let cell = 8; cell <= size / 2; cell++) {
      if (size % cell) continue;
      let lines = true;
      // A line between two cells is empty when the pixels on both sides of it are.
      for (let at = cell; at < size && lines; at += cell) if (!empty(at) || !empty(at - 1)) lines = false;
      if (lines) return size / cell;
    }
    return 1;
  };
  let columns = pick(width, emptyColumn), rows = pick(height, emptyRow);
  if (columns === 1 && rows === 1) {
    if (width > height && width % height === 0) columns = width / height;
    else if (height > width && height % width === 0) rows = height / width;
    else return null;
  }
  return { columns, rows };
}

/**
 * Where each sprite goes on a canvas shared by all of them: as big as the
 * largest sprite, with each one centered or standing on the bottom edge
 * (for characters, so their feet line up).
 */
export function uniformPlacement(boxes: readonly Rect[], anchor: "center" | "bottom"): { size: { w: number; h: number }; offsets: { x: number; y: number }[] } {
  const w = Math.max(...boxes.map((box) => box.w)), h = Math.max(...boxes.map((box) => box.h));
  return { size: { w, h }, offsets: boxes.map((box) => ({ x: Math.floor((w - box.w) / 2), y: anchor === "bottom" ? h - box.h : Math.floor((h - box.h) / 2) })) };
}
