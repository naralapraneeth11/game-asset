/**
 * Autotile generation by quarter tiles, the way RPG Maker builds its
 * autotiles: every output tile is four quarters, and each quarter only
 * depends on its two side neighbors and the diagonal between them. Five
 * quarter "roles" per corner are enough to build all 47 blob tiles.
 *
 * Pure, so the UI, the painter and Node tests share it.
 */

export type TemplateKind = "rpgmaker" | "simple";
export type TileMode = "blob" | "sides";
export type Role = "outer" | "hEdge" | "vEdge" | "inner" | "fill";

/** Neighbor bits, clockwise from north (the common "blob" weights). */
export const BITS = { N: 1, NE: 2, E: 4, SE: 8, S: 16, SW: 32, W: 64, NW: 128 } as const;

export interface TemplateInfo { name: string; cols: number; rows: number; summary: string }
export const TEMPLATES: Record<TemplateKind, TemplateInfo> = {
  rpgmaker: { name: "RPG Maker A2", cols: 2, rows: 3, summary: "2 × 3 tiles: a preview tile, the inner corners, and a 2 × 2 island" },
  simple: { name: "3 × 3 + inner corners", cols: 5, rows: 3, summary: "5 × 3 tiles: a 3 × 3 island and a 2 × 2 block with a hole in the middle" },
};

export const AUTOTILE_LIMITS = { side: 8192, templates: 64, tileMin: 4, tileMax: 256 } as const;

export const ROLES: readonly Role[] = ["outer", "hEdge", "vEdge", "inner", "fill"];

/** Drops diagonal bits whose two neighboring sides are not both set: they cannot change the tile. */
export function normalize(mask: number): number {
  let m = mask & 255;
  if (!(m & BITS.N && m & BITS.E)) m &= ~BITS.NE;
  if (!(m & BITS.S && m & BITS.E)) m &= ~BITS.SE;
  if (!(m & BITS.S && m & BITS.W)) m &= ~BITS.SW;
  if (!(m & BITS.N && m & BITS.W)) m &= ~BITS.NW;
  return m;
}

/** The 47 distinct blob tiles, by mask. */
export const BLOB_MASKS: readonly number[] = [...new Set(Array.from({ length: 256 }, (_, m) => normalize(m)))].sort((a, b) => a - b);

/**
 * The 16 side-only tiles in the classic 4-bit order (N = 1, E = 2, S = 4,
 * W = 8). Corners between two filled sides count as filled, so these tiles
 * never show inner corners.
 */
export const SIDE_MASKS: readonly number[] = Array.from({ length: 16 }, (_, index) => {
  const sides = (index & 1 ? BITS.N : 0) | (index & 2 ? BITS.E : 0) | (index & 4 ? BITS.S : 0) | (index & 8 ? BITS.W : 0);
  return normalize(sides | BITS.NE | BITS.SE | BITS.SW | BITS.NW);
});

export const masksFor = (mode: TileMode) => (mode === "blob" ? BLOB_MASKS : SIDE_MASKS);
/** Tiles per row in one terrain's block. */
export const blockColumns = (mode: TileMode) => (mode === "blob" ? 8 : 4);
export const blockRows = (mode: TileMode) => (mode === "blob" ? 6 : 4);

/**
 * The role of one quarter of a tile. Quadrants: 0 top-left, 1 top-right,
 * 2 bottom-left, 3 bottom-right. hEdge is a horizontal border (the cell
 * above or below is empty), vEdge a vertical one.
 */
export function role(mask: number, quadrant: number): Role {
  const top = quadrant < 2, left = quadrant % 2 === 0;
  const vertical = mask & (top ? BITS.N : BITS.S);
  const horizontal = mask & (left ? BITS.W : BITS.E);
  const corner = mask & (top ? (left ? BITS.NW : BITS.NE) : (left ? BITS.SW : BITS.SE));
  if (!vertical && !horizontal) return "outer";
  if (!vertical) return "hEdge";
  if (!horizontal) return "vEdge";
  return corner ? "fill" : "inner";
}

/**
 * Where a quarter comes from in a template, in quarter units from its top
 * left. RPG Maker A2: the top-right tile holds the four inner corners and
 * rows 1–2 a 2 × 2 island. Simple: a 3 × 3 island, then a 2 × 2 block of
 * filled tiles with a hole where they meet.
 */
export function sourceQuarter(kind: TemplateKind, quadrant: number, part: Role): [number, number] {
  const hx = quadrant % 2, hy = quadrant < 2 ? 0 : 1;
  if (kind === "rpgmaker") {
    switch (part) {
      case "outer": return [hx ? 3 : 0, hy ? 5 : 2];
      case "hEdge": return [hx ? 1 : 2, hy ? 5 : 2];
      case "vEdge": return [hx ? 3 : 0, hy ? 3 : 4];
      case "fill": return [hx ? 1 : 2, hy ? 3 : 4];
      case "inner": return [hx ? 3 : 2, hy ? 1 : 0];
    }
  }
  switch (part) {
    case "outer": return [hx ? 5 : 0, hy ? 5 : 0];
    case "hEdge": return [2 + hx, hy ? 5 : 0];
    case "vEdge": return [hx ? 5 : 0, 2 + hy];
    case "fill": return [2 + hx, 2 + hy];
    // The quarter whose outer corner touches the hole at the block's center.
    case "inner": return [hx ? 7 : 8, hy ? 1 : 2];
  }
}

export interface Image { rgba: Uint8ClampedArray; width: number; height: number }

/** Copies a square of `size` pixels. */
function blit(source: Image, sx: number, sy: number, target: Image, tx: number, ty: number, size: number) {
  for (let y = 0; y < size; y++) {
    const from = ((sy + y) * source.width + sx) * 4, to = ((ty + y) * target.width + tx) * 4;
    target.rgba.set(source.rgba.subarray(from, from + size * 4), to);
  }
}

/** Draws the tile for `mask` from the template at (ox, oy) into `target` at (tx, ty). */
export function composeTile(source: Image, kind: TemplateKind, ox: number, oy: number, tile: number, mask: number, target: Image, tx: number, ty: number) {
  const half = tile / 2;
  for (let quadrant = 0; quadrant < 4; quadrant++) {
    const [qx, qy] = sourceQuarter(kind, quadrant, role(mask, quadrant));
    blit(source, ox + qx * half, oy + qy * half, target, tx + (quadrant % 2) * half, ty + (quadrant < 2 ? 0 : 1) * half, half);
  }
}

export interface TerrainSlot { index: number; ox: number; oy: number; color: string }

/** Templates found in the image, skipping fully transparent slots (as in partly used A2 sheets). */
export function findTemplates(image: Image, kind: TemplateKind, tile: number): TerrainSlot[] {
  const { cols, rows } = TEMPLATES[kind];
  const across = Math.floor(image.width / (cols * tile)), down = Math.floor(image.height / (rows * tile));
  const slots: TerrainSlot[] = [];
  for (let ty = 0; ty < down; ty++) {
    for (let tx = 0; tx < across; tx++) {
      const ox = tx * cols * tile, oy = ty * rows * tile;
      let opaque = false;
      for (let y = oy; y < oy + rows * tile && !opaque; y++) for (let x = ox; x < ox + cols * tile; x++) if (image.rgba[(y * image.width + x) * 4 + 3]) { opaque = true; break; }
      if (opaque) slots.push({ index: slots.length, ox, oy, color: averageColor(image, kind, ox, oy, tile) });
      if (slots.length >= AUTOTILE_LIMITS.templates) return slots;
    }
  }
  return slots;
}

/** The average color of a template's fill, used to color the terrain in Godot and Tiled. */
export function averageColor(image: Image, kind: TemplateKind, ox: number, oy: number, tile: number): string {
  const half = tile / 2;
  let r = 0, g = 0, b = 0, n = 0;
  for (let quadrant = 0; quadrant < 4; quadrant++) {
    const [qx, qy] = sourceQuarter(kind, quadrant, "fill");
    for (let y = 0; y < half; y++) for (let x = 0; x < half; x++) {
      const at = ((oy + qy * half + y) * image.width + ox + qx * half + x) * 4;
      if (image.rgba[at + 3] < 128) continue;
      r += image.rgba[at]; g += image.rgba[at + 1]; b += image.rgba[at + 2]; n++;
    }
  }
  if (!n) return "#8b9bb4";
  return `#${[r, g, b].map((v) => Math.round(v / n).toString(16).padStart(2, "0")).join("")}`;
}

export interface TileEntry { mask: number; x: number; y: number; id: number }
export interface Terrain { name: string; color: string; tiles: TileEntry[]; /** Tile (index into `tiles`) for every raw 8-bit neighbor mask. */ lookup: number[] }
export interface Tileset { image: Image; tile: number; columns: number; rows: number; mode: TileMode; terrains: Terrain[] }

/** Terrain blocks are laid out four across. */
export const BLOCKS_PER_ROW = 4;

export function generate(source: Image, kind: TemplateKind, tile: number, mode: TileMode, slots: readonly TerrainSlot[], names: readonly string[]): Tileset {
  const masks = masksFor(mode), bw = blockColumns(mode), bh = blockRows(mode);
  const across = Math.min(BLOCKS_PER_ROW, Math.max(1, slots.length)), down = Math.max(1, Math.ceil(slots.length / BLOCKS_PER_ROW));
  const columns = across * bw, rows = down * bh;
  const image: Image = { rgba: new Uint8ClampedArray(columns * tile * rows * tile * 4), width: columns * tile, height: rows * tile };
  const index = new Map(masks.map((mask, i) => [mask, i]));
  const terrains = slots.map((slot, n): Terrain => {
    const bx = (n % BLOCKS_PER_ROW) * bw, by = Math.floor(n / BLOCKS_PER_ROW) * bh;
    const tiles = masks.map((mask, i): TileEntry => {
      const x = bx + (i % bw), y = by + Math.floor(i / bw);
      composeTile(source, kind, slot.ox, slot.oy, tile, mask, image, x * tile, y * tile);
      return { mask, x, y, id: y * columns + x };
    });
    const lookup = Array.from({ length: 256 }, (_, raw) => {
      const mask = mode === "blob" ? normalize(raw) : normalize((raw & (BITS.N | BITS.E | BITS.S | BITS.W)) | BITS.NE | BITS.SE | BITS.SW | BITS.NW);
      return index.get(mask)!;
    });
    return { name: names[n]?.trim() || `Terrain ${n + 1}`, color: slot.color, tiles, lookup };
  });
  return { image, tile, columns, rows, mode, terrains };
}

/** The same terrains as RPG Maker A2 blocks (2 × 3 tiles each, eight across like an MV sheet). */
export function toRpgMaker(source: Image, kind: TemplateKind, tile: number, slots: readonly TerrainSlot[]): Image {
  const half = tile / 2, across = Math.min(8, Math.max(1, slots.length)), down = Math.max(1, Math.ceil(slots.length / 8));
  const image: Image = { rgba: new Uint8ClampedArray(across * 2 * tile * down * 3 * tile * 4), width: across * 2 * tile, height: down * 3 * tile };
  slots.forEach((slot, n) => {
    const tx = (n % 8) * 2 * tile, ty = Math.floor(n / 8) * 3 * tile;
    for (const part of ROLES) for (let quadrant = 0; quadrant < 4; quadrant++) {
      const [sx, sy] = sourceQuarter(kind, quadrant, part), [dx, dy] = sourceQuarter("rpgmaker", quadrant, part);
      blit(source, slot.ox + sx * half, slot.oy + sy * half, image, tx + dx * half, ty + dy * half, half);
    }
    // The top-left preview tile shows the terrain as a single island.
    composeTile(source, kind, slot.ox, slot.oy, tile, 0, image, tx, ty);
  });
  return image;
}

/** The mask of a cell on a map, from neighbors holding the same terrain. */
export function cellMask(map: readonly number[], width: number, height: number, x: number, y: number): number {
  const terrain = map[y * width + x];
  const same = (dx: number, dy: number) => { const nx = x + dx, ny = y + dy; return nx >= 0 && ny >= 0 && nx < width && ny < height && map[ny * width + nx] === terrain; };
  return (same(0, -1) ? BITS.N : 0) | (same(1, -1) ? BITS.NE : 0) | (same(1, 0) ? BITS.E : 0) | (same(1, 1) ? BITS.SE : 0)
    | (same(0, 1) ? BITS.S : 0) | (same(-1, 1) ? BITS.SW : 0) | (same(-1, 0) ? BITS.W : 0) | (same(-1, -1) ? BITS.NW : 0);
}

// ------------------------------------------------------------ engine files

const xml = (value: string | number) => String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const godotString = (value: string) => `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

const PEERING: readonly [number, string][] = [
  [BITS.E, "right_side"], [BITS.SE, "bottom_right_corner"], [BITS.S, "bottom_side"], [BITS.SW, "bottom_left_corner"],
  [BITS.W, "left_side"], [BITS.NW, "top_left_corner"], [BITS.N, "top_side"], [BITS.NE, "top_right_corner"],
];

function godotColor(hex: string): string {
  const value = parseInt(hex.slice(1), 16), channel = (shift: number) => (((value >> shift) & 255) / 255).toFixed(3).replace(/\.?0+$/, "") || "0";
  return `Color(${channel(16)}, ${channel(8)}, ${channel(0)}, 1)`;
}

/**
 * A Godot 4 TileSet resource: one atlas, one terrain set ("Match Corners
 * and Sides" for 47 tiles, "Match Sides" for 16) and every tile's terrain
 * peering bits, so painting with the terrain works at once.
 */
export function godotTileset(tileset: Tileset, imageFile: string): string {
  const lines = [
    `[gd_resource type="TileSet" load_steps=3 format=3]`,
    ``,
    `[ext_resource type="Texture2D" path=${godotString(imageFile)} id="1_atlas"]`,
    ``,
    `[sub_resource type="TileSetAtlasSource" id="TileSetAtlasSource_atlas"]`,
    `texture = ExtResource("1_atlas")`,
    `texture_region_size = Vector2i(${tileset.tile}, ${tileset.tile})`,
  ];
  tileset.terrains.forEach((terrain, t) => {
    for (const entry of terrain.tiles) {
      const key = `${entry.x}:${entry.y}/0`;
      lines.push(`${key} = 0`, `${key}/terrain_set = 0`, `${key}/terrain = ${t}`);
      for (const [bit, name] of PEERING) {
        if (tileset.mode === "sides" && name.endsWith("corner")) continue;
        if (entry.mask & bit) lines.push(`${key}/terrains_peering_bit/${name} = ${t}`);
      }
    }
  });
  lines.push(``, `[resource]`, `tile_size = Vector2i(${tileset.tile}, ${tileset.tile})`, `terrain_set_0/mode = ${tileset.mode === "blob" ? 0 : 2}`);
  tileset.terrains.forEach((terrain, t) => lines.push(`terrain_set_0/terrain_${t}/name = ${godotString(terrain.name)}`, `terrain_set_0/terrain_${t}/color = ${godotColor(terrain.color)}`));
  lines.push(`sources/0 = SubResource("TileSetAtlasSource_atlas")`, ``);
  return lines.join("\n");
}

/** Tiled wang ID order: top, top-right, right, bottom-right, bottom, bottom-left, left, top-left. */
const WANG_ORDER = [BITS.N, BITS.NE, BITS.E, BITS.SE, BITS.S, BITS.SW, BITS.W, BITS.NW];

/**
 * A Tiled tileset (.tsx) with one wang set per terrain. The single-tile
 * island has no side or corner set, which Tiled reads as empty ground, so
 * it is left out of the wang set.
 */
export function tiledTileset(tileset: Tileset, name: string, imageFile: string): string {
  const lines = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<tileset version="1.10" tiledversion="1.10.2" name="${xml(name)}" tilewidth="${tileset.tile}" tileheight="${tileset.tile}" tilecount="${tileset.columns * tileset.rows}" columns="${tileset.columns}">`,
    ` <image source="${xml(imageFile)}" width="${tileset.image.width}" height="${tileset.image.height}"/>`,
    ` <wangsets>`,
  ];
  for (const terrain of tileset.terrains) {
    lines.push(`  <wangset name="${xml(terrain.name)}" type="${tileset.mode === "blob" ? "mixed" : "edge"}" tile="-1">`, `   <wangcolor name="${xml(terrain.name)}" color="${terrain.color}" tile="-1" probability="1"/>`);
    for (const entry of terrain.tiles) {
      if (!entry.mask) continue;
      const wang = WANG_ORDER.map((bit, i) => (tileset.mode === "sides" && i % 2 ? 0 : entry.mask & bit ? 1 : 0));
      if (wang.every((value) => !value)) continue;
      lines.push(`   <wangtile tileid="${entry.id}" wangid="${wang.join(",")}"/>`);
    }
    lines.push(`  </wangset>`);
  }
  lines.push(` </wangsets>`, `</tileset>`, ``);
  return lines.join("\n");
}

/** Plain JSON for custom engines: tile positions, masks and a 256-entry lookup per terrain. */
export function jsonTileset(tileset: Tileset, imageFile: string): string {
  return JSON.stringify({
    image: imageFile,
    tileSize: tileset.tile,
    columns: tileset.columns,
    rows: tileset.rows,
    mode: tileset.mode === "blob" ? "blob-47" : "sides-16",
    bits: BITS,
    howTo: "For a cell, add the bits of the eight neighbors that hold the same terrain, then draw tiles[lookup[mask]].",
    terrains: tileset.terrains.map((terrain) => ({ name: terrain.name, color: terrain.color, tiles: terrain.tiles, lookup: terrain.lookup })),
  }, null, 1);
}

/** In the simple layout the last two tiles of the bottom row are unused, so they are empty. */
function simpleGapsEmpty(image: Image, tile: number): boolean {
  const { cols, rows } = TEMPLATES.simple;
  for (let oy = 0; oy + rows * tile <= image.height; oy += rows * tile) {
    for (let ox = 0; ox + cols * tile <= image.width; ox += cols * tile) {
      for (let y = oy + 2 * tile; y < oy + 3 * tile; y++) for (let x = ox + 3 * tile; x < ox + 5 * tile; x++) if (image.rgba[(y * image.width + x) * 4 + 3]) return false;
    }
  }
  return true;
}

/**
 * Template kind and tile size from the image size, when it matches a known
 * layout. With the pixels, sizes that fit both layouts are settled by the
 * simple layout's empty corner.
 */
export function guessLayout(width: number, height: number, image?: Image): { kind: TemplateKind; tile: number } | null {
  if (width === 768 && height === 576) return { kind: "rpgmaker", tile: 48 };
  if (width === 512 && height === 384) return { kind: "rpgmaker", tile: 32 };
  if (width * 3 === height * 2 && width % 4 === 0) return { kind: "rpgmaker", tile: width / 2 };
  if (width * 3 === height * 5 && width % 10 === 0) return { kind: "simple", tile: width / 5 };
  const fits = (kind: TemplateKind, tile: number) => width % (TEMPLATES[kind].cols * tile) === 0 && height % (TEMPLATES[kind].rows * tile) === 0;
  for (const tile of [48, 32, 24, 16, 64]) {
    const simple = fits("simple", tile), rpgmaker = fits("rpgmaker", tile);
    if (simple && (!rpgmaker || (image ? simpleGapsEmpty(image, tile) : height === 3 * tile))) return { kind: "simple", tile };
    if (rpgmaker) return { kind: "rpgmaker", tile };
  }
  return null;
}

export function checkLayout(width: number, height: number, kind: TemplateKind, tile: number): string | null {
  const { cols, rows, name } = TEMPLATES[kind];
  if (!Number.isInteger(tile) || tile < AUTOTILE_LIMITS.tileMin || tile > AUTOTILE_LIMITS.tileMax) return `Tile size must be between ${AUTOTILE_LIMITS.tileMin} and ${AUTOTILE_LIMITS.tileMax} px.`;
  if (tile % 2) return "Tile size must be even, because every tile is built from four quarters.";
  if (width < cols * tile || height < rows * tile) return `At ${tile} px tiles, the ${name} template needs at least ${cols * tile} × ${rows * tile} px; this image is ${width} × ${height}.`;
  return null;
}
