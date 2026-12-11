import { serveJob } from "../game-kit/job";
import { baseName } from "../sprite-utilities/geometry";
import { TILEMAP_LIMITS, csv, detectGrid, extract, rebuild, tilesetImage, tmj, tmx, tsx, type ExtractOptions, type Grid, type Image, type TilesetInfo } from "./tilemap";

export interface TilemapRequest { mode: "detect" | "extract"; file: File; options?: ExtractOptions; columns?: number; margin?: number; spacing?: number; name?: string }
export interface TilemapStats { columns: number; rows: number; cells: number; empty: number; unique: number; flipped: number; leftover: { right: number; bottom: number }; exact: boolean; difference: number }
export type TilemapResult =
  | { mode: "detect"; width: number; height: number; grid: (Grid & { unique: number; cells: number }) | null }
  | { mode: "extract"; stats: TilemapStats; files: { name: string; blob: Blob; label: string }[]; tileset: Blob; tilesetColumns: number; cellTiles: Int32Array; uses: number[] };

async function read(file: File): Promise<Image> {
  if (!file.size || file.size > 128 * 1024 ** 2) throw new Error("Choose a PNG, WebP, GIF or JPEG image up to 128 MiB.");
  let bitmap: ImageBitmap;
  try { bitmap = await createImageBitmap(file); }
  catch { throw new Error("This file couldn't be read as an image. Use PNG, WebP, GIF or JPEG."); }
  if (bitmap.width > TILEMAP_LIMITS.side || bitmap.height > TILEMAP_LIMITS.side || bitmap.width * bitmap.height > TILEMAP_LIMITS.pixels) { bitmap.close(); throw new Error(`Keep the image under ${TILEMAP_LIMITS.side} × ${TILEMAP_LIMITS.side} pixels.`); }
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  context.drawImage(bitmap, 0, 0);
  const image = { width: bitmap.width, height: bitmap.height, data: context.getImageData(0, 0, bitmap.width, bitmap.height).data };
  bitmap.close();
  return image;
}

async function png(image: Image): Promise<Blob> {
  const canvas = new OffscreenCanvas(image.width, image.height);
  const context = canvas.getContext("2d")!;
  const pixels = context.createImageData(image.width, image.height);
  pixels.data.set(image.data);
  context.putImageData(pixels, 0, 0);
  return canvas.convertToBlob({ type: "image/png" });
}

const text = (value: string, type: string) => new Blob([value], { type });

serveJob<TilemapRequest, TilemapResult>(async (request, progress) => {
  progress(0.05, "Reading the image");
  const image = await read(request.file);
  if (request.mode === "detect") {
    progress(0.2, "Looking for the grid");
    const grid = detectGrid(image, undefined, (share) => progress(0.2 + share * 0.75, "Looking for the grid"));
    return { result: { mode: "detect", width: image.width, height: image.height, grid } };
  }
  const options = request.options!;
  progress(0.3, "Finding unique tiles");
  const result = extract(image, options);
  const { tileWidth: w, tileHeight: h } = options;
  const columns = Math.max(1, Math.min(result.tiles.length, request.columns || Math.min(16, Math.ceil(Math.sqrt(result.tiles.length)))));
  const margin = request.margin ?? 0, spacing = request.spacing ?? 0;
  progress(0.6, "Packing the tileset");
  const sheet = tilesetImage(result, w, h, columns, margin, spacing);
  // Draw the map back from the tileset and compare with the source.
  const back = rebuild(result, w, h);
  let differing = 0, total = 0;
  for (let y = 0; y < back.height; y++) for (let x = 0; x < back.width; x++) {
    const a = (y * back.width + x) * 4, b = ((y + options.offsetY) * image.width + x + options.offsetX) * 4;
    if (back.data[a + 3] === 0 && image.data[b + 3] === 0) continue;
    let pixel = 0;
    for (let c = 0; c < 4; c++) pixel += Math.abs(back.data[a + c] - image.data[b + c]);
    if (pixel) differing++;
    total += pixel;
  }
  const name = (request.name || baseName(request.file.name) || "level").replace(/[^A-Za-z0-9_-]/g, "_");
  const tilesetPng = await png(sheet);
  const info: TilesetInfo = { name, image: `${name}_tiles.png`, imageWidth: sheet.width, imageHeight: sheet.height, tileWidth: w, tileHeight: h, columns, count: result.tiles.length, margin, spacing };
  progress(0.85, "Writing the map files");
  const files = [
    { name: `${name}_tiles.png`, blob: tilesetPng, label: `Tileset · ${result.tiles.length} tiles, ${sheet.width} × ${sheet.height}` },
    { name: `${name}.tsx`, blob: text(tsx(info), "application/xml"), label: "Tiled tileset" },
    { name: `${name}.tmx`, blob: text(tmx(result, info, `${name}.tsx`), "application/xml"), label: `Tiled map · ${result.columns} × ${result.rows}` },
    { name: `${name}.tmj`, blob: text(`${JSON.stringify(tmj(result, info))}\n`, "application/json"), label: "Tiled JSON map (tileset embedded)" },
    { name: `${name}.csv`, blob: text(csv(result), "text/csv"), label: "Tile indices (−1 for empty)" },
  ];
  const cellTiles = Int32Array.from(result.cells, (cell) => (cell ? cell.tile : -1));
  const stats: TilemapStats = { columns: result.columns, rows: result.rows, cells: result.cells.length, empty: result.empty, unique: result.tiles.length, flipped: result.flipped, leftover: result.leftover, exact: differing === 0, difference: total / Math.max(1, back.width * back.height * 4) };
  return { result: { mode: "extract", stats, files, tileset: tilesetPng, tilesetColumns: columns, cellTiles, uses: result.uses }, transfer: [cellTiles.buffer] };
}, "The tilemap couldn't be made. Try a larger tile size or a smaller image.");
