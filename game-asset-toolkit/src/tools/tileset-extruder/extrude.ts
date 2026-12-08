/**
 * Tile extrusion: copy each tile's edge pixels outward so texture filtering
 * and sub-pixel camera positions sample the tile's own colors instead of its
 * neighbor's. That removes the thin lines ("bleeding") between tiles.
 * Pure functions on 32-bit pixel arrays, so the tests run them in Node.
 */

export interface ExtruderSettings {
  tileWidth: number;
  tileHeight: number;
  /** Transparent border around the whole source tileset. */
  margin: number;
  /** Gap between tiles in the source tileset. */
  spacing: number;
  /** Pixels to add on every side of every tile. */
  extrusion: number;
}

export interface TileLayout {
  columns: number;
  rows: number;
  tileWidth: number;
  tileHeight: number;
  margin: number;
  spacing: number;
  /** Source pixels past the last whole tile, which are not exported. */
  unusedRight: number;
  unusedBottom: number;
}

export interface ExtrudedLayout { width: number; height: number; margin: number; spacing: number }

export const EXTRUDER_LIMITS = { side: 8192, pixels: 16 * 1024 * 1024, tiles: 16384, extrusion: 16 } as const;
export const EXTRUDER_DEFAULTS: ExtruderSettings = { tileWidth: 16, tileHeight: 16, margin: 0, spacing: 0, extrusion: 1 };

function whole(value: number, name: string, min: number, max: number): number {
  if (!Number.isInteger(value) || value < min || value > max) throw new Error(`${name} must be a whole number from ${min} to ${max}.`);
  return value;
}

/**
 * Counts whole tiles the way Tiled does: the margin is required before the
 * first tile, while the far edges may stop short, so sheets with a margin
 * only on the top and left still read correctly.
 */
export function tileLayout(width: number, height: number, settings: ExtruderSettings): TileLayout {
  const tileWidth = whole(settings.tileWidth, "Tile width", 1, EXTRUDER_LIMITS.side);
  const tileHeight = whole(settings.tileHeight, "Tile height", 1, EXTRUDER_LIMITS.side);
  const margin = whole(settings.margin, "Margin", 0, 1024);
  const spacing = whole(settings.spacing, "Spacing", 0, 1024);
  whole(settings.extrusion, "Extrusion", 1, EXTRUDER_LIMITS.extrusion);
  const columns = Math.floor((width - margin + spacing) / (tileWidth + spacing));
  const rows = Math.floor((height - margin + spacing) / (tileHeight + spacing));
  if (columns < 1 || rows < 1) throw new Error("No whole tile fits this image. Check the tile size, margin and spacing.");
  if (columns * rows > EXTRUDER_LIMITS.tiles) throw new Error(`This would make ${columns * rows} tiles; the limit is ${EXTRUDER_LIMITS.tiles}. Check the tile size.`);
  return {
    columns, rows, tileWidth, tileHeight, margin, spacing,
    unusedRight: width - margin - columns * tileWidth - (columns - 1) * spacing,
    unusedBottom: height - margin - rows * tileHeight - (rows - 1) * spacing,
  };
}

/** The extruded tileset keeps a symmetric margin and widens the gap between tiles. */
export function extrudedLayout(layout: TileLayout, extrusion: number): ExtrudedLayout {
  const margin = layout.margin + extrusion;
  const spacing = layout.spacing + extrusion * 2;
  const width = margin * 2 + layout.columns * layout.tileWidth + (layout.columns - 1) * spacing;
  const height = margin * 2 + layout.rows * layout.tileHeight + (layout.rows - 1) * spacing;
  if (width > EXTRUDER_LIMITS.side || height > EXTRUDER_LIMITS.side || width * height > EXTRUDER_LIMITS.pixels) {
    throw new Error(`The extruded tileset would be ${width} × ${height} px, over the ${EXTRUDER_LIMITS.side} px and 16-megapixel limits. Use less extrusion or a smaller tileset.`);
  }
  return { width, height, margin, spacing };
}

/**
 * Copies every tile into `out` and repeats its edge pixels `extrusion` times
 * on each side (corners repeat the corner pixel). Pixels are 32-bit RGBA
 * words, so colors and alpha are copied exactly.
 */
export function extrudePixels(source: Uint32Array, sourceWidth: number, layout: TileLayout, extrusion: number, out: Uint32Array, outWidth: number): void {
  const { tileWidth: tw, tileHeight: th } = layout;
  const target = extrudedLayout(layout, extrusion);
  for (let row = 0; row < layout.rows; row++) {
    for (let column = 0; column < layout.columns; column++) {
      const sx = layout.margin + column * (tw + layout.spacing);
      const sy = layout.margin + row * (th + layout.spacing);
      const dx = target.margin + column * (tw + target.spacing);
      const dy = target.margin + row * (th + target.spacing);
      for (let y = -extrusion; y < th + extrusion; y++) {
        const sourceRow = (sy + Math.min(th - 1, Math.max(0, y))) * sourceWidth;
        const outRow = (dy + y) * outWidth + dx;
        for (let x = -extrusion; x < tw + extrusion; x++) {
          out[outRow + x] = source[sourceRow + sx + Math.min(tw - 1, Math.max(0, x))];
        }
      }
    }
  }
}

/**
 * Suggests a tile grid for a tileset image: common tile sizes first, then a
 * 1–2 px gap and margin, as many packs (for example Kenney's) use.
 */
export function guessTiles(width: number, height: number): { settings: ExtruderSettings; note: string } | null {
  for (const size of [16, 32, 8, 24, 48, 64, 12, 20, 128]) {
    for (const spacing of [0, 1, 2]) {
      for (const margin of [0, 1, 2]) {
        if (margin && !spacing) continue;
        const fitsX = (width - margin * 2 + spacing) % (size + spacing) === 0;
        const fitsY = (height - margin * 2 + spacing) % (size + spacing) === 0;
        if (fitsX && fitsY && width - margin * 2 >= size && height - margin * 2 >= size) {
          const gap = [spacing && `${spacing} px spacing`, margin && `${margin} px margin`].filter(Boolean).join(" and ");
          return { settings: { tileWidth: size, tileHeight: size, margin, spacing, extrusion: 1 }, note: `Guessed ${size} px tiles${gap ? ` with ${gap}` : ""}. Check this matches your tileset.` };
        }
      }
    }
  }
  return null;
}

const xml = (value: string | number) => String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** A Tiled tileset (.tsx) that points at the extruded PNG with the new margin and spacing. */
export function tiledTileset(name: string, imageFile: string, layout: TileLayout, extruded: ExtrudedLayout): string {
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<tileset version="1.10" name="${xml(name)}" tilewidth="${layout.tileWidth}" tileheight="${layout.tileHeight}" spacing="${extruded.spacing}" margin="${extruded.margin}" tilecount="${layout.columns * layout.rows}" columns="${layout.columns}">`,
    ` <image source="${xml(imageFile)}" width="${extruded.width}" height="${extruded.height}"/>`,
    `</tileset>`,
    ``,
  ].join("\n");
}

export interface ExtruderRequest { file: File; settings: ExtruderSettings }
export interface ExtruderResult {
  png: Blob;
  pngName: string;
  tsx: Blob;
  tsxName: string;
  layout: TileLayout;
  extruded: ExtrudedLayout;
  warnings: string[];
}
