"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Grid2X2, Scissors } from "lucide-react";
import { AdvancedPanel } from "@/components/tool/AdvancedPanel";
import { DropZone } from "@/components/tool/DropZone";
import { PresetPicker } from "@/components/tool/PresetPicker";
import { ResultList } from "@/components/tool/ResultList";
import { buttonClass } from "@/components/tool/buttons";
import { formatBytes } from "@/lib/format";
import { createZip, downloadBlob } from "@/tools/local-files/download";
import { ErrorNote, FileBar, JobProgressBar, NumberField, Panel, SelectField, SwitchField } from "@/tools/game-kit/ui";
import { useWorkerJob } from "@/tools/game-kit/useWorkerJob";
import type { Background } from "./detect";
import { safeName, type Rect } from "./frames";
import { splitGrid } from "./geometry";
import { FIND_DEFAULTS, GRID_DEFAULTS, type GridOptions, type OutputFile, type SplitInfo, type SplitOutput, type SplitReply, type SplitRequest } from "./types";

const ACCEPT = "image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp";
const hex = (color: [number, number, number]) => `#${color.map((value) => value.toString(16).padStart(2, "0")).join("").toUpperCase()}`;

type Result = { files: OutputFile[]; count: number; size: string; warnings: string[] };

/** The sheet with the boxes that will be cut, numbered in the order they will be saved. */
function SheetPreview({ info, boxes }: { info: SplitInfo; boxes: Rect[] }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    element.width = info.preview.width; element.height = info.preview.height;
    element.getContext("2d")?.drawImage(info.preview, 0, 0);
  }, [info]);
  const label = Math.max(6, Math.min(info.width, info.height) / 28);
  return (
    <div className="flex max-h-[min(62vh,560px)] items-center justify-center overflow-auto rounded-xl border-2 border-border bg-[conic-gradient(var(--muted)_25%,transparent_0_50%,var(--muted)_0_75%,transparent_0)] bg-[length:16px_16px] p-3">
      <div className="relative w-full" style={{ aspectRatio: `${info.width} / ${info.height}`, maxWidth: Math.max(info.width, 320) * 3 }}>
        <canvas ref={canvas} className="absolute inset-0 h-full w-full [image-rendering:pixelated]" aria-hidden />
        <svg viewBox={`0 0 ${info.width} ${info.height}`} className="absolute inset-0 h-full w-full" role="img" aria-label={`${boxes.length} sprites outlined`}>
          {boxes.map((box, i) => (
            <g key={`${box.x}-${box.y}-${i}`}>
              <rect x={box.x + 0.5} y={box.y + 0.5} width={Math.max(0, box.w - 1)} height={Math.max(0, box.h - 1)} fill="none" stroke="var(--accent)" strokeWidth={Math.max(1, label / 8)} vectorEffect="non-scaling-stroke" />
              {boxes.length <= 400 && <text x={box.x + 1} y={box.y + label} fontSize={label} fontWeight={700} fill="var(--accent)" stroke="var(--background)" strokeWidth={label / 6} paintOrder="stroke">{i + 1}</text>}
            </g>
          ))}
        </svg>
      </div>
    </div>
  );
}

export default function SheetSplitter() {
  const [file, setFile] = useState<File | null>(null);
  const [info, setInfo] = useState<SplitInfo | null>(null);
  const [mode, setMode] = useState<"auto" | "grid">("auto");
  const [background, setBackground] = useState<Background>({ kind: "transparent" });
  const [find, setFind] = useState(FIND_DEFAULTS);
  const [sprites, setSprites] = useState<Rect[]>([]);
  const [grid, setGridState] = useState<GridOptions>(GRID_DEFAULTS);
  const [padding, setPadding] = useState(0);
  const [uniform, setUniform] = useState(false);
  const [anchor, setAnchor] = useState<"center" | "bottom">("bottom");
  const [removeBackground, setRemoveBackground] = useState(true);
  const [result, setResult] = useState<Result | null>(null);
  const [zipping, setZipping] = useState(false);
  const job = useWorkerJob<SplitRequest, SplitReply>(() => new Worker(new URL("./split.worker.ts", import.meta.url), { type: "module" }), "The sheet could not be processed. It may be too large for this device.");
  const finder = useWorkerJob<SplitRequest, SplitReply>(() => new Worker(new URL("./split.worker.ts", import.meta.url), { type: "module" }), "Finding sprites stopped.");
  const setGrid = (patch: Partial<GridOptions>) => { setGridState((current) => ({ ...current, ...patch })); setResult(null); };

  useEffect(() => () => info?.preview.close(), [info]);

  const open = async (files: File[]) => {
    const next = files[0];
    if (!next) return;
    setFile(next); setInfo(null); setResult(null); finder.cancel();
    const reply = await job.run({ action: "inspect", file: next }, "Reading the sheet");
    if (reply?.kind !== "info") return;
    const found = reply.info;
    setInfo(found);
    setBackground(found.background);
    setFind(FIND_DEFAULTS);
    setSprites(found.sprites);
    // A grid is only guessed when every line between cells crosses empty pixels, which is strong
    // evidence of a regular sheet. Sprites with loose parts (a shadow, a spark) can make finding
    // count more sprites than cells, so grid mode stays unless finding sees far more.
    setGridState({ ...GRID_DEFAULTS, columns: found.guess?.columns ?? 1, rows: found.guess?.rows ?? 1 });
    const cells = found.guess ? found.guess.columns * found.guess.rows : 0;
    setMode(cells >= 2 && found.sprites.length <= cells * 2 ? "grid" : "auto");
  };

  // Finding again after the settings change, a moment after the last change.
  const findTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refind = (patch: Partial<typeof FIND_DEFAULTS>, nextBackground = background) => {
    const next = { ...find, ...patch };
    setFind(next); setResult(null);
    if (findTimer.current) clearTimeout(findTimer.current);
    if (!file) return;
    findTimer.current = setTimeout(async () => {
      const reply = await finder.run({ action: "find", file, settings: { background: nextBackground, ...next } }, "Finding sprites");
      if (reply?.kind === "sprites") setSprites(reply.sprites);
    }, 300);
  };

  const gridState = useMemo(() => {
    if (!info) return { boxes: [] as Rect[], error: "", note: "" };
    try {
      const layout = splitGrid(info.width, info.height, grid);
      const note = layout.unusedRight || layout.unusedBottom ? ` · ${layout.unusedRight} px right and ${layout.unusedBottom} px bottom left over` : "";
      return { boxes: layout.cells.map((cell) => ({ x: cell.x, y: cell.y, w: cell.width, h: cell.height })), error: "", note: `${layout.cells.length} cells of ${layout.cellWidth} × ${layout.cellHeight}${note}` };
    } catch (problem) { return { boxes: [] as Rect[], error: problem instanceof Error ? problem.message : "Check the grid.", note: "" }; }
  }, [info, grid]);
  const boxes = mode === "auto" ? sprites : gridState.boxes;

  const runSplit = async () => {
    if (!file || !info) return;
    setResult(null);
    const output: SplitOutput = { mode, boxes: sprites, grid: { ...grid, padding: 0 }, padding, uniform, anchor, removeBackground, background, tolerance: find.tolerance };
    const reply = await job.run({ action: "split", file, output }, "Cutting sprites");
    if (reply?.kind === "split") setResult(reply.result);
  };

  const downloadAll = async () => {
    if (!result || !file) return;
    setZipping(true);
    try { downloadBlob(await createZip(result.files), `${safeName(file.name)}-sprites.zip`); }
    catch (problem) { job.setError(problem instanceof Error ? problem.message : "The ZIP could not be made."); }
    finally { setZipping(false); }
  };

  const reset = () => { job.cancel(); finder.cancel(); setFile(null); setInfo(null); setResult(null); };
  const busy = job.busy;
  const pngs = result?.files.filter((item) => item.name.endsWith(".png") && !item.name.endsWith("-transparent.png")) ?? [];
  const extras = result?.files.filter((item) => !pngs.includes(item)) ?? [];

  return (
    <div className="grid gap-4">
      <DropZone
        accept={ACCEPT}
        multiple={false}
        compact={!!file}
        disabled={busy}
        onFiles={(files) => void open(files)}
        title="Drop a sprite sheet to cut it into sprites"
        hint={file ? "Drop another sheet to replace this one" : "PNG, JPEG or WebP · sprites found on their own, or cut on a grid"}
        icon={<Scissors aria-hidden />}
        buttonLabel="Choose a sheet"
        footer={<span className="text-muted-foreground">Sheets stay on your device.</span>}
      />
      {file && <FileBar name={file.name} detail={info ? `${formatBytes(file.size)} · ${info.width} × ${info.height}` : `${formatBytes(file.size)} · reading…`} busy={busy && !info} onRemove={reset} />}

      {info && (
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,0.9fr)_minmax(360px,1.1fr)]">
          <div className="grid min-w-0 gap-4">
            <Panel title="How to cut">
              <div className="grid gap-4">
                <PresetPicker label="Cut by" value={mode} onChange={(value) => { if (value) { setMode(value); setResult(null); } }} className="sm:!grid-cols-2" options={[
                  { value: "auto", label: "Find sprites", hint: "Any layout, with space between sprites" },
                  { value: "grid", label: "Grid", hint: "Equal cells in rows and columns" },
                ]} />
                {mode === "auto" ? (
                  <>
                    <SelectField label="Background" value={background.kind === "color" ? "color" : "transparent"} onChange={(value) => {
                      const next: Background = value === "color" && info.background.kind === "color" ? info.background : { kind: "transparent" };
                      setBackground(next); refind({}, next);
                    }} options={[{ value: "transparent", label: "Transparent" }, ...(info.background.kind === "color" ? [{ value: "color", label: `Solid color ${hex(info.background.color)}` }] : [])]} hint={info.background.kind === "color" ? "The sheet has no transparency; the color in its corners is taken as the background." : undefined} />
                    <div className="grid grid-cols-2 gap-3">
                      <NumberField label="Join parts within" suffix="px" value={find.gap} max={64} onChange={(gap) => refind({ gap: Math.max(0, Math.round(gap)) })} hint="Keeps a sword or shadow with its sprite." />
                      <NumberField label="Ignore specks under" suffix="pixels" value={find.minPixels} min={1} max={10000} onChange={(minPixels) => refind({ minPixels: Math.max(1, Math.round(minPixels)) })} hint="Counts pixels, so 4 drops stray dots of 1 to 3." />
                    </div>
                    {background.kind === "color" && <NumberField label="Color tolerance" value={find.tolerance} max={255} onChange={(tolerance) => refind({ tolerance: Math.max(0, Math.round(tolerance)) })} hint="How far from the background color a pixel can be and still count as background." />}
                  </>
                ) : (
                  <>
                    <PresetPicker size="sm" label="Size by" value={grid.sizing} onChange={(sizing) => sizing && setGrid({ sizing })} options={[{ value: "grid", label: "Rows and columns" }, { value: "cell", label: "Cell size" }]} />
                    <div className="grid grid-cols-2 gap-3">
                      {grid.sizing === "grid" ? <>
                        <NumberField label="Columns" value={grid.columns} min={1} max={1024} onChange={(columns) => setGrid({ columns: Math.max(1, Math.round(columns)) })} />
                        <NumberField label="Rows" value={grid.rows} min={1} max={1024} onChange={(rows) => setGrid({ rows: Math.max(1, Math.round(rows)) })} />
                      </> : <>
                        <NumberField label="Cell width" suffix="px" value={grid.cellWidth} min={1} max={8192} onChange={(cellWidth) => setGrid({ cellWidth: Math.max(1, Math.round(cellWidth)) })} />
                        <NumberField label="Cell height" suffix="px" value={grid.cellHeight} min={1} max={8192} onChange={(cellHeight) => setGrid({ cellHeight: Math.max(1, Math.round(cellHeight)) })} />
                      </>}
                    </div>
                    {info.guess && <p className="text-xs text-muted-foreground">Guessed from the sheet: {info.guess.columns} × {info.guess.rows} cells.</p>}
                    <AdvancedPanel title="Margins and gaps" summary={`${grid.margin} px margin · ${grid.gutter} px between cells`}>
                      <div className="grid grid-cols-2 gap-3">
                        <NumberField label="Margin" suffix="px" value={grid.margin} max={4096} onChange={(margin) => setGrid({ margin: Math.max(0, Math.round(margin)) })} />
                        <NumberField label="Between cells" suffix="px" value={grid.gutter} max={4096} onChange={(gutter) => setGrid({ gutter: Math.max(0, Math.round(gutter)) })} />
                        <NumberField label="Offset left" suffix="px" value={grid.offsetX} max={info.width - 1} onChange={(offsetX) => setGrid({ offsetX: Math.max(0, Math.round(offsetX)) })} />
                        <NumberField label="Offset top" suffix="px" value={grid.offsetY} max={info.height - 1} onChange={(offsetY) => setGrid({ offsetY: Math.max(0, Math.round(offsetY)) })} />
                        <SelectField label="Order" value={grid.order} onChange={(order) => setGrid({ order: order as GridOptions["order"] })} options={[{ value: "row", label: "Rows, left to right" }, { value: "column", label: "Columns, top to bottom" }]} />
                      </div>
                    </AdvancedPanel>
                    <SwitchField label="Skip empty cells" checked={grid.skipTransparent} onChange={(skipTransparent) => setGrid({ skipTransparent })} />
                    {gridState.error && <ErrorNote>{gridState.error}</ErrorNote>}
                  </>
                )}
              </div>
            </Panel>

            <Panel title="Sprites">
              <div className="grid gap-4">
                <SwitchField label="Same size for every sprite" hint="Puts each sprite on a canvas as big as the largest, so animation frames line up." checked={uniform} onChange={(value) => { setUniform(value); setResult(null); }} />
                {uniform && <SelectField label="Line up by" value={anchor} onChange={(value) => { setAnchor(value as typeof anchor); setResult(null); }} options={[{ value: "bottom", label: "Bottom center (feet on the ground)" }, { value: "center", label: "Center" }]} />}
                {info.background.kind === "color" && <SwitchField label={`Make ${hex(info.background.color)} transparent`} hint="Turns the background color into transparency in every sprite." checked={removeBackground} onChange={(value) => { setRemoveBackground(value); setResult(null); }} />}
                <NumberField label="Padding" suffix="px" value={padding} max={128} onChange={(value) => { setPadding(Math.max(0, Math.round(value))); setResult(null); }} hint="Transparent space around each sprite." />
                <button type="button" className={buttonClass("primary", "lg", "w-full")} disabled={busy || !boxes.length || (mode === "grid" && !!gridState.error)} onClick={() => void runSplit()}>
                  <Scissors className="h-4 w-4" aria-hidden />{boxes.length ? `Cut ${boxes.length} ${boxes.length === 1 ? "sprite" : "sprites"}` : "No sprites to cut"}
                </button>
              </div>
            </Panel>
          </div>

          <div className="order-first grid min-w-0 gap-4 lg:sticky lg:top-24 lg:order-none">
            <Panel title="Preview" actions={<span className="text-xs text-muted-foreground" role="status">{finder.busy ? "Finding…" : mode === "auto" ? `${sprites.length} ${sprites.length === 1 ? "sprite" : "sprites"} found` : gridState.note}</span>}>
              <div className="grid gap-2">
                <SheetPreview info={info} boxes={boxes} />
                <p className="text-xs text-muted-foreground">{mode === "auto" ? "Each outlined sprite is saved as its own PNG, numbered row by row." : "Each outlined cell is saved as its own PNG."} Sprites keep their original pixels.</p>
              </div>
            </Panel>
          </div>
        </div>
      )}

      {busy && <JobProgressBar progress={job.progress} onCancel={job.cancel} />}
      {(job.error || finder.error) && <ErrorNote>{job.error || finder.error}</ErrorNote>}
      {result && (
        <ResultList
          title="Sprites ready"
          compare={false}
          onDownloadAll={() => void downloadAll()}
          downloadAllBusy={zipping}
          items={[
            { id: "sprites", name: `${result.count} sprite PNGs`, before: 0, after: pngs.reduce((sum, item) => sum + item.blob.size, 0), detail: `${result.size}${padding ? ` with ${padding} px padding` : ""} · in the ZIP`, warnings: result.warnings, onDownload: () => void downloadAll() },
            ...extras.map((item) => ({
              id: item.name, name: item.name, before: 0, after: item.blob.size,
              detail: item.name.endsWith("-atlas.json") ? "Phaser and PixiJS atlas for the original sheet, no repacking needed" : item.name.endsWith("-transparent.png") ? "The sheet with its background made transparent" : "Where each sprite came from on the sheet",
              onDownload: () => downloadBlob(item.blob, item.name),
            })),
          ]}
        />
      )}
      <p className="text-xs text-muted-foreground">Turning frames into a sheet instead? Use <Link href="/gif-to-sprite-sheet" className="font-semibold text-foreground underline">GIF to Sprite Sheet</Link> or the <Link href="/sprite-sheet-packer" className="font-semibold text-foreground underline">Sprite Sheet Packer</Link>. <Grid2X2 className="inline h-3 w-3" aria-hidden /></p>
    </div>
  );
}
