"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Grid3x3, LoaderCircle, Wand2 } from "lucide-react";
import { DropZone } from "@/components/tool/DropZone";
import { ResultList } from "@/components/tool/ResultList";
import { buttonClass } from "@/components/tool/buttons";
import { useObjectUrl } from "@/lib/useObjectUrl";
import { cn } from "@/lib/utils";
import { createZip, downloadBlob } from "@/tools/local-files/download";
import { ColorField, ErrorNote, FileBar, NumberField, Panel, SwitchField, inputClass } from "@/tools/game-kit/ui";
import { useWorkerJob } from "@/tools/game-kit/useWorkerJob";
import { EXTRACT_DEFAULTS, type ExtractOptions, type Grid } from "./tilemap";
import type { TilemapRequest, TilemapResult } from "./tilemap.worker";

const ACCEPT = "image/png,image/webp,image/gif,image/jpeg,.png,.webp,.gif,.jpg,.jpeg";
type Extracted = Extract<TilemapResult, { mode: "extract" }>;
const workerFactory = () => new Worker(new URL("./tilemap.worker.ts", import.meta.url), { type: "module" });
const hexToRgb = (hex: string): [number, number, number] => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
const plural = (count: number, word: string) => `${count.toLocaleString()} ${word}${count === 1 ? "" : "s"}`;

/** The level with its grid drawn over it; hovering a cell highlights every cell that uses the same tile. */
function LevelView({ url, width, height, grid, result, onHover }: { url: string; width: number; height: number; grid: Grid; result: Extracted | null; onHover: (tile: number | null) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const image = useRef<HTMLImageElement | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [loaded, setLoaded] = useState(0);

  useEffect(() => { const img = new Image(); img.onload = () => { image.current = img; setLoaded((n) => n + 1); }; img.src = url; }, [url]);
  useEffect(() => {
    const target = canvas.current, img = image.current;
    if (!target || !img) return;
    const scale = Math.max(1, Math.floor(1200 / Math.max(width, height))) > 1 ? Math.max(1, Math.floor(1200 / Math.max(width, height))) : 1;
    target.width = width * scale; target.height = height * scale;
    const ctx = target.getContext("2d")!;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, target.width, target.height);
    ctx.drawImage(img, 0, 0, target.width, target.height);
    const { tileWidth: w, tileHeight: h, offsetX, offsetY } = grid;
    const columns = Math.floor((width - offsetX) / w), rows = Math.floor((height - offsetY) / h);
    if (hover !== null && result) {
      ctx.fillStyle = "rgba(255, 107, 53, 0.45)";
      result.cellTiles.forEach((tile, index) => { if (tile === hover) ctx.fillRect((offsetX + (index % result.stats.columns) * w) * scale, (offsetY + Math.floor(index / result.stats.columns) * h) * scale, w * scale, h * scale); });
    }
    if (columns * rows <= 40000) {
      ctx.strokeStyle = "rgba(255, 255, 255, 0.55)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let c = 0; c <= columns; c++) { const x = (offsetX + c * w) * scale + 0.5; ctx.moveTo(x, offsetY * scale); ctx.lineTo(x, (offsetY + rows * h) * scale); }
      for (let r = 0; r <= rows; r++) { const y = (offsetY + r * h) * scale + 0.5; ctx.moveTo(offsetX * scale, y); ctx.lineTo((offsetX + columns * w) * scale, y); }
      ctx.stroke();
      ctx.strokeStyle = "rgba(0, 0, 0, 0.35)";
      ctx.setLineDash([2, 2]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }, [loaded, width, height, grid, hover, result]);

  const pick = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!result) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width) * width - grid.offsetX, y = ((event.clientY - rect.top) / rect.height) * height - grid.offsetY;
    const column = Math.floor(x / grid.tileWidth), row = Math.floor(y / grid.tileHeight);
    const tile = column >= 0 && row >= 0 && column < result.stats.columns && row < result.stats.rows ? result.cellTiles[row * result.stats.columns + column] : -1;
    const next = tile >= 0 ? tile : null;
    if (next !== hover) { setHover(next); onHover(next); }
  };

  return <canvas ref={canvas} onPointerMove={pick} onPointerLeave={() => { setHover(null); onHover(null); }} className="mx-auto block h-auto max-h-[560px] w-auto max-w-full rounded-xl border-2 border-border bg-[repeating-conic-gradient(var(--muted)_0_25%,transparent_0_50%)] bg-[length:16px_16px] [image-rendering:pixelated]" role="img" aria-label="The level with the tile grid drawn over it. Hover a tile to see every place it is used." />;
}

export default function Tilemap() {
  const [file, setFile] = useState<File | null>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [grid, setGrid] = useState<Grid>({ tileWidth: 16, tileHeight: 16, offsetX: 0, offsetY: 0 });
  const [square, setSquare] = useState(true);
  const [options, setOptions] = useState({ ...EXTRACT_DEFAULTS });
  const [emptyColor, setEmptyColor] = useState<string | null>(null);
  const [tileset, setTileset] = useState({ columns: 0, margin: 0, spacing: 0, name: "level" });
  const [detected, setDetected] = useState<string>("");
  const [result, setResult] = useState<Extracted | null>(null);
  const [hovered, setHovered] = useState<number | null>(null);
  const [zipping, setZipping] = useState(false);
  const detectJob = useWorkerJob<TilemapRequest, TilemapResult>(workerFactory, "The image couldn't be read.");
  const extractJob = useWorkerJob<TilemapRequest, TilemapResult>(workerFactory, "The tilemap couldn't be made. Try a larger tile size.");
  const url = useObjectUrl(file);
  const tilesetUrl = useObjectUrl(result?.tileset);
  const { run: runDetect } = detectJob;
  const { run: runExtract } = extractJob;

  const detect = useCallback(async (target: File) => {
    setDetected("");
    const found = await runDetect({ mode: "detect", file: target }, "Looking for the grid");
    if (!found || found.mode !== "detect") return;
    setSize({ width: found.width, height: found.height });
    if (found.grid) {
      setGrid({ tileWidth: found.grid.tileWidth, tileHeight: found.grid.tileHeight, offsetX: found.grid.offsetX, offsetY: found.grid.offsetY });
      setSquare(true);
      setDetected(`Found ${found.grid.tileWidth} × ${found.grid.tileHeight} px tiles${found.grid.offsetX || found.grid.offsetY ? ` starting at ${found.grid.offsetX}, ${found.grid.offsetY}` : ""}.`);
    } else setDetected("No repeating grid found. Set the tile size by hand.");
  }, [runDetect]);

  const open = (files: File[]) => {
    const next = files[0];
    if (!next) return;
    setFile(next); setResult(null); setSize(null);
    setTileset((current) => ({ ...current, name: next.name.replace(/\.[^.]+$/, "").replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 40) || "level" }));
    void detect(next);
  };

  // Extract live: it takes well under a second for most levels.
  const request = JSON.stringify({ grid, options, emptyColor, tileset });
  useEffect(() => {
    if (!file || !size) return;
    let stale = false;
    const timer = setTimeout(async () => {
      const settings = JSON.parse(request) as { grid: Grid; options: typeof options; emptyColor: string | null; tileset: typeof tileset };
      const extractOptions: ExtractOptions = { ...settings.options, ...settings.grid, emptyColor: settings.emptyColor ? hexToRgb(settings.emptyColor) : null };
      const next = await runExtract({ mode: "extract", file, options: extractOptions, columns: settings.tileset.columns, margin: settings.tileset.margin, spacing: settings.tileset.spacing, name: settings.tileset.name }, "Finding unique tiles");
      if (!stale) setResult(next && next.mode === "extract" ? next : null);
    }, 250);
    return () => { stale = true; clearTimeout(timer); };
  }, [file, size, request, runExtract]);

  const setTile = (key: "tileWidth" | "tileHeight", value: number) => {
    if (!Number.isFinite(value)) return;
    const v = Math.max(2, Math.min(512, Math.round(value)));
    setGrid((current) => ({ ...current, [key]: v, ...(square ? { tileWidth: v, tileHeight: v } : {}), offsetX: Math.min(current.offsetX, v - 1), offsetY: Math.min(current.offsetY, v - 1) }));
    setDetected("");
  };
  const setOffset = (key: "offsetX" | "offsetY", value: number) => { if (Number.isFinite(value)) { setGrid((current) => ({ ...current, [key]: Math.max(0, Math.min((key === "offsetX" ? current.tileWidth : current.tileHeight) - 1, Math.round(value))) })); setDetected(""); } };
  const remove = () => { setFile(null); setSize(null); setResult(null); setDetected(""); };
  const downloadZip = async () => {
    if (!result) return;
    setZipping(true);
    try { downloadBlob(await createZip(result.files.map(({ name, blob }) => ({ name, blob }))), `${tileset.name || "level"}-tilemap.zip`); }
    finally { setZipping(false); }
  };

  const stats = result?.stats;
  const warnings = stats ? [
    stats.leftover.right || stats.leftover.bottom ? `${stats.leftover.right ? `${stats.leftover.right} px on the right` : ""}${stats.leftover.right && stats.leftover.bottom ? " and " : ""}${stats.leftover.bottom ? `${stats.leftover.bottom} px at the bottom` : ""} don’t make a whole tile and are left out.` : "",
    stats.flipped ? "The CSV can’t hold flips; use the Tiled map, which keeps them." : "",
    stats.unique > stats.cells * 0.6 && stats.cells > 20 ? "Most cells are different tiles: check the tile size and offset." : "",
  ].filter(Boolean) : [];

  return (
    <div className="space-y-5">
      {!file ? (
        <DropZone accept={ACCEPT} multiple={false} title="Drop a level image or mockup" hint="A screenshot, a ripped map or a mockup painted on a grid · PNG, WebP, GIF or JPEG" icon={<Grid3x3 className="h-6 w-6" aria-hidden />} buttonLabel="Choose an image" onFiles={open} />
      ) : (
        <FileBar name={file.name} busy={detectJob.busy || extractJob.busy} detail={size ? `${size.width} × ${size.height} px` : "Reading…"} onRemove={remove} />
      )}
      {(detectJob.error || extractJob.error) && <ErrorNote>{detectJob.error || extractJob.error}</ErrorNote>}

      {file && size && url && (
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
          <div className="grid min-w-0 gap-5">
            <Panel title="Level" actions={extractJob.busy ? <span className="flex items-center gap-1.5 text-xs text-muted-foreground"><LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden />Updating</span> : null}>
              <div className="grid gap-3">
                <LevelView url={url} width={size.width} height={size.height} grid={grid} result={result} onHover={setHovered} />
                {stats && (
                  <div className="grid gap-1.5 text-sm" role="status">
                    <p><strong className="font-semibold">{plural(stats.unique, "unique tile")}</strong> from {plural(stats.cells, "cell")} ({stats.columns} × {stats.rows}){stats.empty ? ` · ${stats.empty.toLocaleString()} empty` : ""}{stats.flipped ? ` · ${stats.flipped.toLocaleString()} flipped or turned` : ""}</p>
                    <p className={cn("flex items-center gap-1.5 text-xs", stats.exact ? "text-success" : "text-muted-foreground")}><Check className="h-3.5 w-3.5" aria-hidden />{stats.exact ? "The map drawn back from the tileset matches the image pixel for pixel." : `Drawn back from the tileset, the map differs from the image by ${stats.difference.toFixed(2)} levels on average (the tolerance merged near-identical tiles).`}</p>
                    <p className="text-xs text-muted-foreground">{hovered !== null && result ? `Tile ${hovered} is used ${plural(result.uses[hovered], "time")}.` : "Hover a cell to see everywhere its tile is used."}</p>
                    {warnings.map((warning) => <p key={warning} className="text-xs text-warning">{warning}</p>)}
                  </div>
                )}
              </div>
            </Panel>
            {result && tilesetUrl && (
              <Panel title={`Tileset · ${plural(result.stats.unique, "tile")}`}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={tilesetUrl} alt="The unique tiles packed into a tileset" className="mx-auto max-h-[360px] w-auto max-w-full rounded-lg border-2 border-border bg-[repeating-conic-gradient(var(--muted)_0_25%,transparent_0_50%)] bg-[length:16px_16px] [image-rendering:pixelated]" style={{ minWidth: Math.min(320, result.tilesetColumns * grid.tileWidth * 2) }} />
              </Panel>
            )}
          </div>

          <div className="grid min-w-0 gap-5">
            <Panel title="Grid" actions={<button type="button" className={buttonClass("ghost", "sm")} disabled={detectJob.busy} onClick={() => void detect(file)}><Wand2 className="h-3.5 w-3.5" aria-hidden />Detect</button>}>
              <div className="grid gap-4">
                {detected && <p className="text-xs text-muted-foreground" role="status">{detected}</p>}
                <div className="grid grid-cols-2 gap-3">
                  <NumberField label="Tile width" suffix="px" value={grid.tileWidth} min={2} max={512} onChange={(value) => setTile("tileWidth", value)} />
                  <NumberField label="Tile height" suffix="px" value={grid.tileHeight} min={2} max={512} onChange={(value) => setTile("tileHeight", value)} disabled={square} />
                  <NumberField label="Offset X" suffix="px" value={grid.offsetX} min={0} max={grid.tileWidth - 1} onChange={(value) => setOffset("offsetX", value)} />
                  <NumberField label="Offset Y" suffix="px" value={grid.offsetY} min={0} max={grid.tileHeight - 1} onChange={(value) => setOffset("offsetY", value)} />
                </div>
                <SwitchField label="Square tiles" checked={square} onChange={(next) => { setSquare(next); if (next) setGrid((current) => ({ ...current, tileHeight: current.tileWidth })); }} />
                <div className="flex flex-wrap gap-1.5">
                  {[8, 16, 32, 48, 64].map((value) => <button key={value} type="button" className={cn(buttonClass("ghost", "sm"), grid.tileWidth === value && grid.tileHeight === value && "border-line bg-accent-soft")} onClick={() => { setSquare(true); setGrid((current) => ({ ...current, tileWidth: value, tileHeight: value, offsetX: Math.min(current.offsetX, value - 1), offsetY: Math.min(current.offsetY, value - 1) })); setDetected(""); }}>{value}</button>)}
                </div>
              </div>
            </Panel>
            <Panel title="Matching">
              <div className="grid gap-4">
                <SwitchField label="Reuse flipped copies" hint="Mirrored copies become one tile with Tiled's flip flags." checked={options.flips} onChange={(flips) => setOptions((current) => ({ ...current, flips }))} />
                <SwitchField label="Reuse turned copies" hint="Quarter turns too (square tiles only)." checked={options.rotations} disabled={!options.flips} onChange={(rotations) => setOptions((current) => ({ ...current, rotations }))} />
                <div className="grid gap-1">
                  <div className="flex justify-between text-xs"><label htmlFor="tolerance" className="font-medium text-foreground/85">Tolerance</label><span className="tabular-nums text-muted-foreground">{options.tolerance ? `±${options.tolerance} levels` : "Exact"}</span></div>
                  <input id="tolerance" type="range" min={0} max={12} step={1} value={options.tolerance} onChange={(event) => setOptions((current) => ({ ...current, tolerance: Number(event.target.value) }))} />
                  <p className="text-xs text-muted-foreground">For JPEG or scaled screenshots, where copies of a tile differ slightly: start at 2 or 3. Higher values begin merging tiles that really are different. Keep it at Exact for pixel art.</p>
                </div>
                <SwitchField label="Treat a colour as empty" hint="Cells that are only this colour (a backdrop) are left empty, like transparent ones." checked={emptyColor !== null} onChange={(on) => setEmptyColor(on ? "#000000" : null)} />
                {emptyColor !== null && <ColorField label="Empty colour" value={emptyColor} onChange={setEmptyColor} />}
              </div>
            </Panel>
            <Panel title="Tileset">
              <div className="grid gap-4">
                <div className="grid grid-cols-3 gap-3">
                  <NumberField label="Columns" value={tileset.columns} min={0} max={64} onChange={(columns) => setTileset((current) => ({ ...current, columns: Number.isFinite(columns) ? Math.max(0, Math.round(columns)) : 0 }))} hint="0 = auto" />
                  <NumberField label="Margin" value={tileset.margin} min={0} max={16} onChange={(margin) => setTileset((current) => ({ ...current, margin: Number.isFinite(margin) ? Math.max(0, Math.round(margin)) : 0 }))} />
                  <NumberField label="Spacing" value={tileset.spacing} min={0} max={16} onChange={(spacing) => setTileset((current) => ({ ...current, spacing: Number.isFinite(spacing) ? Math.max(0, Math.round(spacing)) : 0 }))} />
                </div>
                <div className="grid gap-1.5">
                  <label htmlFor="tm-name" className="text-[13px] font-medium text-foreground/85">File name</label>
                  <input id="tm-name" className={cn(inputClass, "font-mono")} value={tileset.name} onChange={(event) => setTileset((current) => ({ ...current, name: event.target.value }))} />
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">Open the .tmx in Tiled, or load it in your engine: Godot (with a Tiled importer such as YATI), Unity (SuperTiled2Unity), Phaser and Defold read Tiled maps. Need padding against seams? Run the tileset through the Tileset Extruder.</p>
              </div>
            </Panel>
          </div>
        </div>
      )}

      {result && (
        <ResultList title="Tilemap ready" compare={false} onDownloadAll={() => void downloadZip()} downloadAllBusy={zipping}
          items={result.files.map((output) => ({ id: output.name, name: output.name, before: 0, after: output.blob.size, detail: output.label, onDownload: () => downloadBlob(output.blob, output.name) }))}
          footer="The map and tileset update as you change the settings above." />
      )}
    </div>
  );
}
