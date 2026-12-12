/**
 * Level image to tileset and map: cut the image on a grid, keep one copy of
 * each tile (optionally treating flipped and rotated copies as the same tile),
 * and write a map of which tile goes where. Pure, so the tests run it in Node.
 *
 * Orientation follows Tiled: a cell may flip its tile diagonally (swap x and
 * y), then horizontally, then vertically, and the three flags sit in the top
 * bits of the global tile id.
 */

export interface Image { width: number; height: number; data: Uint8ClampedArray }
export interface Grid { tileWidth: number; tileHeight: number; offsetX: number; offsetY: number }
export interface ExtractOptions extends Grid {
  /** Treat mirrored copies (and, for square tiles, rotated copies) as the same tile. */
  flips: boolean;
  rotations: boolean;
  /** Mean difference per channel (0–255) under which two tiles count as the same. 0 is exact. */
  tolerance: number;
  /** Fully transparent cells, and cells this colour (if set), are left empty. */
  emptyColor: [number, number, number] | null;
}
export interface Orientation { d: boolean; h: boolean; v: boolean }
export interface Cell { tile: number; orientation: Orientation }
export interface Extracted {
  columns: number;
  rows: number;
  /** Unique tiles, each tileWidth × tileHeight RGBA. */
  tiles: Uint8ClampedArray[];
  /** Row by row; null for empty cells. */
  cells: (Cell | null)[];
  uses: number[];
  empty: number;
  flipped: number;
  /** Pixels right and below the last whole tile, which the map can't hold. */
  leftover: { right: number; bottom: number };
}

export const TILEMAP_LIMITS = { side: 8192, pixels: 32 * 1024 * 1024, tiles: 4096, cells: 512 * 512 } as const;
export const EXTRACT_DEFAULTS: Omit<ExtractOptions, keyof Grid> = { flips: true, rotations: false, tolerance: 0, emptyColor: null };
export const FLIP_H = 0x80000000, FLIP_V = 0x40000000, FLIP_D = 0x20000000;

const NONE: Orientation = { d: false, h: false, v: false };
const ORIENTATIONS: Orientation[] = [false, true].flatMap((d) => [false, true].flatMap((h) => [false, true].map((v) => ({ d, h, v }))));

function readTile(image: Image, x0: number, y0: number, w: number, h: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) out.set(image.data.subarray(((y0 + y) * image.width + x0) * 4, ((y0 + y) * image.width + x0 + w) * 4), y * w * 4);
  return out;
}

/** Draws `tile` with an orientation, as Tiled does: diagonal flip first, then horizontal, then vertical. */
export function orient(tile: Uint8ClampedArray, w: number, h: number, o: Orientation): Uint8ClampedArray {
  if (!o.d && !o.h && !o.v) return tile;
  const outW = o.d ? h : w, outH = o.d ? w : h;
  const out = new Uint8ClampedArray(tile.length);
  for (let y = 0; y < outH; y++) for (let x = 0; x < outW; x++) {
    const fx = o.h ? outW - 1 - x : x, fy = o.v ? outH - 1 - y : y;
    const sx = o.d ? fy : fx, sy = o.d ? fx : fy;
    const from = (sy * w + sx) * 4, to = (y * outW + x) * 4;
    out[to] = tile[from]; out[to + 1] = tile[from + 1]; out[to + 2] = tile[from + 2]; out[to + 3] = tile[from + 3];
  }
  return out;
}

/** FNV-1a over the pixels, with fully transparent pixels counted as one colour. */
function hash(tile: Uint8ClampedArray): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < tile.length; i += 4) {
    const transparent = tile[i + 3] === 0;
    for (let c = 0; c < 4; c++) { h ^= transparent ? 0 : tile[i + c]; h = Math.imul(h, 0x01000193); }
  }
  return h >>> 0;
}

function same(a: Uint8ClampedArray, b: Uint8ClampedArray, tolerance: number): boolean {
  if (tolerance <= 0) {
    for (let i = 0; i < a.length; i += 4) {
      if (a[i + 3] === 0 && b[i + 3] === 0) continue;
      if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2] || a[i + 3] !== b[i + 3]) return false;
    }
    return true;
  }
  const limit = tolerance * a.length;
  let total = 0;
  for (let i = 0; i < a.length; i++) { total += Math.abs(a[i] - b[i]); if (total > limit) return false; }
  return true;
}

function isEmpty(tile: Uint8ClampedArray, color: ExtractOptions["emptyColor"], tolerance: number): boolean {
  let transparent = true, plain = Boolean(color);
  for (let i = 0; i < tile.length && (transparent || plain); i += 4) {
    if (tile[i + 3] !== 0) transparent = false;
    if (color && (tile[i + 3] < 250 || Math.abs(tile[i] - color[0]) > tolerance + 2 || Math.abs(tile[i + 1] - color[1]) > tolerance + 2 || Math.abs(tile[i + 2] - color[2]) > tolerance + 2)) plain = false;
  }
  return transparent || plain;
}

/** Bucket by quantised mean colour, so near-duplicate search only compares tiles that could match. */
function bucket(tile: Uint8ClampedArray): [number, number, number] {
  let r = 0, g = 0, b = 0;
  for (let i = 0; i < tile.length; i += 4) { r += tile[i]; g += tile[i + 1]; b += tile[i + 2]; }
  const n = tile.length / 4;
  return [Math.floor(r / n / 16), Math.floor(g / n / 16), Math.floor(b / n / 16)];
}

export function extract(image: Image, options: ExtractOptions): Extracted {
  const { tileWidth: w, tileHeight: h, offsetX, offsetY } = options;
  if (!(w >= 2 && h >= 2)) throw new Error("Tiles must be at least 2 × 2 pixels.");
  const columns = Math.floor((image.width - offsetX) / w), rows = Math.floor((image.height - offsetY) / h);
  if (columns < 1 || rows < 1) throw new Error("The tile size and offset leave no whole tile in the image.");
  if (columns * rows > TILEMAP_LIMITS.cells) throw new Error(`That's ${columns * rows} cells; the map holds up to ${TILEMAP_LIMITS.cells}. Use a larger tile size.`);
  const orientations = options.flips ? ORIENTATIONS.filter((o) => !o.d || (options.rotations && w === h)) : [NONE];
  const tiles: Uint8ClampedArray[] = [];
  const uses: number[] = [];
  const exact = new Map<number, { tile: number; orientation: Orientation }[]>();
  const buckets = new Map<string, number[]>();
  const cells: (Cell | null)[] = [];
  let empty = 0, flipped = 0;
  const remember = (index: number) => {
    const tile = tiles[index];
    for (const orientation of orientations) {
      const key = hash(orient(tile, w, h, orientation));
      const list = exact.get(key) ?? [];
      list.push({ tile: index, orientation });
      exact.set(key, list);
    }
    if (options.tolerance > 0) { const [r, g, b] = bucket(tile); const key = `${r},${g},${b}`; buckets.set(key, [...(buckets.get(key) ?? []), index]); }
  };
  for (let row = 0; row < rows; row++) for (let column = 0; column < columns; column++) {
    const tile = readTile(image, offsetX + column * w, offsetY + row * h, w, h);
    if (isEmpty(tile, options.emptyColor, options.tolerance)) { cells.push(null); empty++; continue; }
    let found: Cell | null = null;
    for (const candidate of exact.get(hash(tile)) ?? []) {
      if (same(orient(tiles[candidate.tile], w, h, candidate.orientation), tile, 0)) { found = { tile: candidate.tile, orientation: candidate.orientation }; break; }
    }
    if (!found && options.tolerance > 0) {
      const [r, g, b] = bucket(tile);
      search: for (let dr = -1; dr <= 1; dr++) for (let dg = -1; dg <= 1; dg++) for (let db = -1; db <= 1; db++) {
        for (const index of buckets.get(`${r + dr},${g + dg},${b + db}`) ?? []) {
          for (const orientation of orientations) if (same(orient(tiles[index], w, h, orientation), tile, options.tolerance)) { found = { tile: index, orientation }; break search; }
        }
      }
    }
    if (!found) {
      if (tiles.length >= TILEMAP_LIMITS.tiles) throw new Error(`More than ${TILEMAP_LIMITS.tiles} different tiles: the tile size or offset is probably wrong for this image.`);
      tiles.push(tile); uses.push(0); remember(tiles.length - 1);
      found = { tile: tiles.length - 1, orientation: NONE };
    }
    uses[found.tile]++;
    if (found.orientation.d || found.orientation.h || found.orientation.v) flipped++;
    cells.push(found);
  }
  return { columns, rows, tiles, cells, uses, empty, flipped, leftover: { right: image.width - offsetX - columns * w, bottom: image.height - offsetY - rows * h } };
}

/** Packs the unique tiles into a tileset image, left to right, top to bottom, with optional margin and spacing. */
export function tilesetImage(result: Extracted, w: number, h: number, columns: number, margin = 0, spacing = 0): Image {
  const count = result.tiles.length;
  const rows = Math.max(1, Math.ceil(count / columns));
  const width = margin * 2 + columns * w + (columns - 1) * spacing, height = margin * 2 + rows * h + (rows - 1) * spacing;
  const data = new Uint8ClampedArray(width * height * 4);
  result.tiles.forEach((tile, index) => {
    const x0 = margin + (index % columns) * (w + spacing), y0 = margin + Math.floor(index / columns) * (h + spacing);
    for (let y = 0; y < h; y++) data.set(tile.subarray(y * w * 4, (y + 1) * w * 4), ((y0 + y) * width + x0) * 4);
  });
  return { width, height, data };
}

/** Draws the map back from the tiles, to prove it matches the source. */
export function rebuild(result: Extracted, w: number, h: number): Image {
  const width = result.columns * w, height = result.rows * h;
  const data = new Uint8ClampedArray(width * height * 4);
  result.cells.forEach((cell, index) => {
    if (!cell) return;
    const tile = orient(result.tiles[cell.tile], w, h, cell.orientation);
    const x0 = (index % result.columns) * w, y0 = Math.floor(index / result.columns) * h;
    for (let y = 0; y < h; y++) data.set(tile.subarray(y * w * 4, (y + 1) * w * 4), ((y0 + y) * width + x0) * 4);
  });
  return { width, height, data };
}

/** Tiled global id: tile index + firstgid, with the flip flags in the top three bits. 0 is empty. */
export function gid(cell: Cell | null, firstgid = 1): number {
  if (!cell) return 0;
  return ((cell.tile + firstgid) | (cell.orientation.h ? FLIP_H : 0) | (cell.orientation.v ? FLIP_V : 0) | (cell.orientation.d ? FLIP_D : 0)) >>> 0;
}

const xml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export interface TilesetInfo { name: string; image: string; imageWidth: number; imageHeight: number; tileWidth: number; tileHeight: number; columns: number; count: number; margin: number; spacing: number }

export function tsx(info: TilesetInfo): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<tileset version="1.10" tiledversion="1.11.0" name="${xml(info.name)}" tilewidth="${info.tileWidth}" tileheight="${info.tileHeight}" spacing="${info.spacing}" margin="${info.margin}" tilecount="${info.count}" columns="${info.columns}">\n <image source="${xml(info.image)}" width="${info.imageWidth}" height="${info.imageHeight}"/>\n</tileset>\n`;
}

export function tmx(result: Extracted, info: TilesetInfo, tilesetFile: string): string {
  const rows: string[] = [];
  for (let row = 0; row < result.rows; row++) rows.push(result.cells.slice(row * result.columns, (row + 1) * result.columns).map((cell) => gid(cell)).join(","));
  return `<?xml version="1.0" encoding="UTF-8"?>\n<map version="1.10" tiledversion="1.11.0" orientation="orthogonal" renderorder="right-down" width="${result.columns}" height="${result.rows}" tilewidth="${info.tileWidth}" tileheight="${info.tileHeight}" infinite="0" nextlayerid="2" nextobjectid="1">\n <tileset firstgid="1" source="${xml(tilesetFile)}"/>\n <layer id="1" name="Tiles" width="${result.columns}" height="${result.rows}">\n  <data encoding="csv">\n${rows.join(",\n")}\n</data>\n </layer>\n</map>\n`;
}

/** Tiled JSON map (.tmj) with the tileset embedded, for engines that read JSON (Phaser, Excalibur, Defold tools). */
export function tmj(result: Extracted, info: TilesetInfo) {
  return {
    type: "map", version: "1.10", tiledversion: "1.11.0", orientation: "orthogonal", renderorder: "right-down", infinite: false,
    width: result.columns, height: result.rows, tilewidth: info.tileWidth, tileheight: info.tileHeight, nextlayerid: 2, nextobjectid: 1,
    layers: [{ id: 1, name: "Tiles", type: "tilelayer", visible: true, opacity: 1, x: 0, y: 0, width: result.columns, height: result.rows, data: result.cells.map((cell) => gid(cell)) }],
    tilesets: [{ firstgid: 1, name: info.name, image: info.image, imagewidth: info.imageWidth, imageheight: info.imageHeight, tilewidth: info.tileWidth, tileheight: info.tileHeight, tilecount: info.count, columns: info.columns, margin: info.margin, spacing: info.spacing }],
  };
}

/** Plain CSV of tile indices (0-based, −1 for empty). Flips aren't representable here, so the page warns when they're used. */
export function csv(result: Extracted): string {
  const rows: string[] = [];
  for (let row = 0; row < result.rows; row++) rows.push(result.cells.slice(row * result.columns, (row + 1) * result.columns).map((cell) => (cell ? cell.tile : -1)).join(","));
  return `${rows.join("\n")}\n`;
}

/**
 * Guesses the tile size and offset. Each candidate is scored like a
 * compressor would: the pixels of its unique tiles plus a cost for every map
 * cell. The real grid stores the image most cheaply; too small a tile pays
 * for extra cells, too large or misaligned a tile pays for extra unique
 * tiles. Rolling hashes give every tile position's hash for a size in one
 * pass, so every offset of every size is scored over the whole image.
 * Near-ties go to offset 0, 0, the usual case.
 */
export function detectGrid(image: Image, sizes: readonly number[] = [8, 12, 16, 24, 32, 48, 64], report: (share: number) => void = () => {}): (Grid & { unique: number; cells: number }) | null {
  const { width, height, data } = image;
  // One 32-bit word per pixel; fully transparent pixels all read as 0.
  const words = new Uint32Array(width * height);
  const opaque = new Uint32Array((width + 1) * (height + 1));
  for (let y = 0; y < height; y++) {
    let run = 0;
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4, a = data[i + 3];
      words[y * width + x] = a ? (data[i] | (data[i + 1] << 8) | (data[i + 2] << 16) | (a << 24)) >>> 0 : 0;
      run += a ? 1 : 0;
      opaque[(y + 1) * (width + 1) + x + 1] = opaque[y * (width + 1) + x + 1] + run;
    }
  }
  const filledAt = (x: number, y: number, size: number) => opaque[(y + size) * (width + 1) + x + size] - opaque[y * (width + 1) + x + size] - opaque[(y + size) * (width + 1) + x] + opaque[y * (width + 1) + x] > 0;
  const pow = (base: number, exponent: number) => { let result = 1; for (let i = 0; i < exponent; i++) result = Math.imul(result, base); return result >>> 0; };
  const BX = 0x01000193, BY = 0x9e3779b1;
  const candidates: (Grid & { unique: number; cells: number; score: number })[] = [];
  const usable = sizes.filter((size) => size * 3 <= Math.min(width, height));
  usable.forEach((size, index) => {
    // Row hashes of every run of `size` pixels, then column hashes of `size` row hashes: one hash per tile position.
    const rowHash = new Uint32Array(width * height), outX = pow(BX, size - 1);
    for (let y = 0; y < height; y++) {
      let h = 0;
      for (let x = 0; x < width; x++) {
        if (x >= size) h = (h - Math.imul(words[y * width + x - size], outX)) | 0;
        h = (Math.imul(h, BX) + words[y * width + x]) | 0;
        if (x >= size - 1) rowHash[y * width + x - size + 1] = h >>> 0;
      }
    }
    const tileHash = new Uint32Array(width * height), outY = pow(BY, size - 1);
    for (let x = 0; x + size <= width; x++) {
      let h = 0;
      for (let y = 0; y < height; y++) {
        if (y >= size) h = (h - Math.imul(rowHash[(y - size) * width + x], outY)) | 0;
        h = (Math.imul(h, BY) + rowHash[y * width + x]) | 0;
        if (y >= size - 1) tileHash[(y - size + 1) * width + x] = h >>> 0;
      }
    }
    for (let oy = 0; oy < size; oy++) for (let ox = 0; ox < size; ox++) {
      const seen = new Set<number>();
      let filled = 0;
      for (let y = oy; y + size <= height; y += size) for (let x = ox; x + size <= width; x += size) {
        if (!filledAt(x, y, size)) continue;
        filled++;
        seen.add(tileHash[y * width + x]);
      }
      if (!filled) continue;
      // Per covered pixel: unique tile pixels plus 48 pixels' worth for each cell.
      candidates.push({ tileWidth: size, tileHeight: size, offsetX: ox, offsetY: oy, unique: seen.size, cells: filled, score: (seen.size * size * size + filled * 48) / (filled * size * size) });
    }
    report((index + 1) / usable.length);
  });
  if (!candidates.length) return null;
  const top = Math.min(...candidates.map((candidate) => candidate.score));
  const close = candidates.filter((candidate) => candidate.score <= top * 1.01);
  const found = close.find((candidate) => candidate.offsetX === 0 && candidate.offsetY === 0 && candidate.score <= top * 1.01) ?? close.reduce((a, b) => (b.score < a.score ? b : a));
  // A real grid repeats: if most cells are unique, there's nothing to detect.
  if (found.unique > found.cells * 0.85) return null;
  return { tileWidth: found.tileWidth, tileHeight: found.tileHeight, offsetX: found.offsetX, offsetY: found.offsetY, unique: found.unique, cells: found.cells };
}
