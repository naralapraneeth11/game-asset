"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, CirclePlay, Pause, Play } from "lucide-react";
import { AdvancedPanel } from "@/components/tool/AdvancedPanel";
import { DropZone } from "@/components/tool/DropZone";
import { PresetPicker } from "@/components/tool/PresetPicker";
import { ResultList } from "@/components/tool/ResultList";
import { buttonClass } from "@/components/tool/buttons";
import { formatBytes } from "@/lib/format";
import { useObjectUrl } from "@/lib/useObjectUrl";
import { cn } from "@/lib/utils";
import { downloadBlob } from "@/tools/local-files/download";
import { readSheet } from "@/tools/sprite-utilities/canvas";
import { splitGrid } from "@/tools/sprite-utilities/geometry";
import type { SplitOptions } from "@/tools/sprite-utilities/types";
import { ColorField, ErrorNote, FileBar, JobProgressBar, NumberField, Panel, SelectField, ShortcutHint, SwitchField, useToolShortcuts } from "@/tools/game-kit/ui";
import { useWorkerJob } from "@/tools/game-kit/useWorkerJob";
import { ANIMATOR_DEFAULTS, ANIMATOR_LIMITS, checkSettings, frameDelays, playOrder, type AnimatorRequest, type AnimatorResult, type AnimatorSettings, type LoopMode } from "./animation";

const ACCEPT = "image/png,image/webp,image/jpeg,.png,.webp,.jpg,.jpeg";
const PREVIEW_BOX = 320;

/**
 * Most animation sheets are one strip of square frames, so detect that first.
 * Otherwise pick a common square cell that divides the sheet exactly.
 */
function guessGrid(width: number, height: number): { grid: SplitOptions; note: string } {
  const base = ANIMATOR_DEFAULTS.grid;
  if (width > height && width % height === 0) return { grid: { ...base, sizing: "grid", columns: width / height, rows: 1 }, note: `Detected a horizontal strip of ${width / height} square frames.` };
  if (height > width && height % width === 0) return { grid: { ...base, sizing: "grid", columns: 1, rows: height / width }, note: `Detected a vertical strip of ${height / width} square frames.` };
  for (const size of [32, 16, 64, 48, 24, 128, 8]) {
    if (width % size === 0 && height % size === 0 && width / size * (height / size) <= ANIMATOR_LIMITS.frames) {
      return { grid: { ...base, sizing: "cell", cellWidth: size, cellHeight: size }, note: `Guessed ${size} × ${size} px frames. Adjust the grid if your frames are a different size.` };
    }
  }
  return { grid: { ...base, sizing: "grid", columns: 1, rows: 1 }, note: "Set the rows and columns of your sheet to see the animation." };
}

export default function SpriteAnimator() {
  const [file, setFile] = useState<File | null>(null);
  const [sheet, setSheet] = useState<ImageBitmap | null>(null);
  const [loadError, setLoadError] = useState("");
  const [note, setNote] = useState("");
  const [settings, setSettingsState] = useState<AnimatorSettings>(ANIMATOR_DEFAULTS);
  const [result, setResult] = useState<AnimatorResult | null>(null);
  const job = useWorkerJob<AnimatorRequest, AnimatorResult>(() => new Worker(new URL("./animator.worker.ts", import.meta.url), { type: "module" }), "The GIF encoder stopped. Try fewer frames or a smaller scale.");
  const sheetUrl = useObjectUrl(file);
  const gifUrl = useObjectUrl(result?.blob);

  const setSettings = useCallback((next: AnimatorSettings) => { setSettingsState(next); setResult(null); }, []);
  const setGrid = (patch: Partial<SplitOptions>) => setSettings({ ...settings, grid: { ...settings.grid, ...patch } });

  // Decode the sheet on the main thread for the live preview; the export decodes again in its worker.
  useEffect(() => {
    if (!file) return;
    let cancelled = false, bitmap: ImageBitmap | null = null;
    setLoadError("");
    readSheet(file).then((decoded) => {
      if (cancelled) { decoded.close(); return; }
      bitmap = decoded;
      const guess = guessGrid(decoded.width, decoded.height);
      setSettingsState((current) => ({ ...current, grid: guess.grid }));
      setNote(guess.note);
      setSheet(decoded);
    }).catch((error: unknown) => { if (!cancelled) setLoadError(error instanceof Error ? error.message : "This image could not be read."); });
    return () => { cancelled = true; bitmap?.close(); setSheet(null); };
  }, [file]);

  const plan = useMemo(() => {
    if (!sheet) return null;
    try {
      const grid = splitGrid(sheet.width, sheet.height, { ...settings.grid, padding: 0 });
      const order = playOrder(grid.cells.length, settings.reverse, settings.pingPong);
      const warnings = checkSettings(settings, grid.cellWidth, grid.cellHeight, order.length);
      return { grid, order, delays: frameDelays(order.length, settings.fps), warnings, error: "" };
    } catch (error) {
      return { grid: null, order: [], delays: [], warnings: [], error: error instanceof Error ? error.message : "Check the grid settings." };
    }
  }, [sheet, settings]);

  const exportGif = useCallback(async () => {
    if (!file || !plan?.grid || job.busy) return;
    setResult(null);
    const output = await job.run({ file, settings }, "Preparing frames");
    if (output) setResult(output);
  }, [file, plan, job, settings]);
  useToolShortcuts(exportGif, job.cancel, job.busy);

  const clear = () => { job.cancel(); setFile(null); setResult(null); setNote(""); setLoadError(""); setSettingsState(ANIMATOR_DEFAULTS); };

  return (
    <div className="grid gap-4">
      <DropZone
        accept={ACCEPT}
        multiple={false}
        disabled={job.busy}
        compact={!!file}
        onFiles={(files) => { setResult(null); setFile(files[0] ?? null); }}
        title="Drop a sprite sheet to watch it move"
        hint={file ? "Drop another sheet to replace this one" : "PNG, WebP or JPEG strips and grids · up to 16 megapixels"}
        icon={<CirclePlay aria-hidden />}
        buttonLabel="Choose a sprite sheet"
        footer={<span className="text-muted-foreground">Preview instantly, then export a looping GIF. Files never leave your device.</span>}
      />

      {file && <FileBar name={file.name} detail={`${formatBytes(file.size)}${sheet ? ` · ${sheet.width} × ${sheet.height} px` : loadError ? "" : " · Reading…"}`} busy={!sheet && !loadError} onRemove={clear} />}
      {loadError && <ErrorNote>{loadError}</ErrorNote>}

      {sheet && plan && (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(320px,1.05fr)]">
          <div className="grid gap-4">
            <Panel title="Frames" actions={<button type="button" className="text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground" onClick={() => { const guess = guessGrid(sheet.width, sheet.height); setSettings({ ...settings, grid: guess.grid }); setNote(guess.note); }}>Detect again</button>}>
              <fieldset disabled={job.busy} className="grid gap-4">
                <PresetPicker size="sm" label="Grid sizing" value={settings.grid.sizing} onChange={(sizing) => sizing && setGrid({ sizing })} options={[{ value: "grid", label: "Rows & columns" }, { value: "cell", label: "Frame size" }]} />
                <div className="grid grid-cols-2 gap-3">
                  {settings.grid.sizing === "grid" ? <>
                    <NumberField label="Columns" value={settings.grid.columns} min={1} max={1024} onChange={(columns) => setGrid({ columns })} />
                    <NumberField label="Rows" value={settings.grid.rows} min={1} max={1024} onChange={(rows) => setGrid({ rows })} />
                  </> : <>
                    <NumberField label="Frame width" suffix="px" value={settings.grid.cellWidth} min={1} max={2048} onChange={(cellWidth) => setGrid({ cellWidth })} />
                    <NumberField label="Frame height" suffix="px" value={settings.grid.cellHeight} min={1} max={2048} onChange={(cellHeight) => setGrid({ cellHeight })} />
                  </>}
                </div>
                {plan.grid ? <p className="text-xs leading-relaxed text-muted-foreground">{plan.grid.cells.length} frames · {plan.grid.cellWidth} × {plan.grid.cellHeight} px each{note ? ` · ${note}` : ""}</p> : <p role="status" className="text-xs leading-relaxed text-danger">{plan.error}</p>}
                <AdvancedPanel title="Sheet layout" summary={`${settings.grid.margin}px margin · ${settings.grid.gutter}px gap`}>
                  <div className="grid grid-cols-2 gap-3">
                    <NumberField label="Outer margin" suffix="px" value={settings.grid.margin} max={4096} onChange={(margin) => setGrid({ margin })} />
                    <NumberField label="Gap between frames" suffix="px" value={settings.grid.gutter} max={4096} onChange={(gutter) => setGrid({ gutter })} />
                    <NumberField label="First frame" value={settings.grid.start} min={1} max={1024} onChange={(start) => setGrid({ start })} />
                    <NumberField label="Frame count" value={settings.grid.count} max={1024} hint="0 plays to the last frame" onChange={(count) => setGrid({ count })} />
                    <NumberField label="Left offset" suffix="px" value={settings.grid.offsetX} max={sheet.width - 1} onChange={(offsetX) => setGrid({ offsetX })} />
                    <NumberField label="Top offset" suffix="px" value={settings.grid.offsetY} max={sheet.height - 1} onChange={(offsetY) => setGrid({ offsetY })} />
                  </div>
                  <div className="mt-3">
                    <SelectField label="Reading order" value={settings.grid.order} onChange={(order) => setGrid({ order })} options={[{ value: "row", label: "Rows, left to right" }, { value: "column", label: "Columns, top to bottom" }]} />
                  </div>
                </AdvancedPanel>
              </fieldset>
            </Panel>

            <Panel title="Playback">
              <fieldset disabled={job.busy} className="grid gap-4">
                <div className="grid gap-2">
                  <NumberField label="Frame rate" suffix="fps" value={settings.fps} min={1} max={ANIMATOR_LIMITS.fps} onChange={(fps) => setSettings({ ...settings, fps })} />
                  <PresetPicker size="sm" label="Common frame rates" value={settings.fps} onChange={(fps) => fps && setSettings({ ...settings, fps })} options={[6, 8, 10, 12, 15, 24].map((fps) => ({ value: fps, label: `${fps} fps` }))} />
                </div>
                <SwitchField label="Ping-pong" hint="Play forward, then backward, for smooth idle and breathing loops." checked={settings.pingPong} onChange={(pingPong) => setSettings({ ...settings, pingPong })} />
                <SwitchField label="Reverse" checked={settings.reverse} onChange={(reverse) => setSettings({ ...settings, reverse })} />
                <div className="grid grid-cols-2 gap-3">
                  <SelectField<LoopMode> label="Loop" value={settings.loop} onChange={(loop) => setSettings({ ...settings, loop })} options={[{ value: "forever", label: "Forever" }, { value: "once", label: "Play once" }, { value: "count", label: "Set number of plays" }]} />
                  {settings.loop === "count" && <NumberField label="Plays" value={settings.plays} min={2} max={100} onChange={(plays) => setSettings({ ...settings, plays })} />}
                </div>
              </fieldset>
            </Panel>

            <Panel title="GIF output">
              <fieldset disabled={job.busy} className="grid gap-4">
                <div className="grid gap-1.5">
                  <p className="text-[13px] font-medium text-foreground/85">Scale · pixel perfect</p>
                  <PresetPicker size="sm" label="Scale" value={settings.scale} onChange={(scale) => scale && setSettings({ ...settings, scale })} options={[1, 2, 3, 4, 6, 8].map((scale) => ({ value: scale, label: `${scale}×` }))} />
                  {plan.grid && <p className="text-xs text-muted-foreground tabular-nums">GIF size {plan.grid.cellWidth * settings.scale} × {plan.grid.cellHeight * settings.scale} px</p>}
                </div>
                <div className="grid gap-1.5">
                  <p className="text-[13px] font-medium text-foreground/85">Background</p>
                  <PresetPicker size="sm" label="Background" value={settings.background} onChange={(background) => background && setSettings({ ...settings, background })} options={[{ value: "transparent", label: "Transparent" }, { value: "solid", label: "Solid color" }]} />
                </div>
                {settings.background === "solid" && <ColorField label="Background color" value={settings.backgroundColor} onChange={(backgroundColor) => setSettings({ ...settings, backgroundColor })} />}
                <AdvancedPanel title="Transparency" summary={`Cut-off ${Math.round(settings.alphaThreshold / 2.55)}% opacity`}>
                  <NumberField label="Transparency cut-off" value={settings.alphaThreshold} min={1} max={255} onChange={(alphaThreshold) => setSettings({ ...settings, alphaThreshold })} hint="GIF pixels are either fully transparent or fully opaque. Pixels with alpha below this value (1–255) become transparent; soft edges look best on a solid background." />
                </AdvancedPanel>
              </fieldset>
            </Panel>

            <div>
              <button type="button" className={buttonClass("primary", "lg", "w-full")} disabled={job.busy || !plan.grid} onClick={() => void exportGif()}>
                <CirclePlay className="h-4 w-4" aria-hidden />Export GIF
              </button>
              <ShortcutHint action="export" />
            </div>
          </div>

          <div className="grid gap-4 lg:sticky lg:top-24">
            <Panel title="Live preview" bodyClassName="p-0">
              {plan.grid ? <Player sheet={sheet} cells={plan.grid.cells} order={plan.order} delays={plan.delays} background={settings.background === "solid" ? settings.backgroundColor : null} /> : <p className="p-6 text-sm text-muted-foreground">{plan.error}</p>}
            </Panel>
            {plan.grid && sheetUrl && (
              <Panel title="Frames on the sheet">
                <svg viewBox={`0 0 ${sheet.width} ${sheet.height}`} className="checker block max-h-56 w-full rounded-xl border-2 border-border [image-rendering:pixelated]" role="img" aria-label={`Sprite sheet with ${plan.grid.cells.length} frames outlined`}>
                  <image href={sheetUrl} width={sheet.width} height={sheet.height} />
                  {plan.grid.cells.map((cell) => <rect key={cell.index} x={cell.x} y={cell.y} width={cell.width} height={cell.height} fill="var(--accent)" fillOpacity={0.08} stroke="var(--accent-text)" strokeWidth={1} vectorEffect="non-scaling-stroke" />)}
                </svg>
              </Panel>
            )}
          </div>
        </div>
      )}

      {plan?.warnings.map((warning) => <p key={warning} className="text-xs text-muted-foreground">{warning}</p>)}
      {job.busy && <JobProgressBar progress={job.progress} onCancel={job.cancel} />}
      {job.error && <ErrorNote>{job.error}</ErrorNote>}

      {result && (
        <div className="grid gap-4">
          {gifUrl && (
            <div className="checker flex justify-center rounded-2xl border-2 border-border p-6">
              {/* eslint-disable-next-line @next/next/no-img-element -- a local blob URL, not an optimizable asset */}
              <img src={gifUrl} alt="The exported GIF, playing" width={result.width} height={result.height} className="h-auto max-h-80 w-auto max-w-full [image-rendering:pixelated]" />
            </div>
          )}
          <ResultList
            title="GIF ready"
            compare={false}
            items={[{
              id: result.name,
              name: result.name,
              before: file?.size ?? 0,
              after: result.blob.size,
              detail: `${result.width} × ${result.height} · ${result.frames} frames · ${(result.durationMs / 1000).toFixed(2)} s · ${result.colors} colors${result.exact ? " (exact)" : ""}`,
              warnings: result.warnings,
              onDownload: () => downloadBlob(result.blob, result.name),
            }]}
          />
        </div>
      )}
    </div>
  );
}

/**
 * Plays the selected frames with the same timing the GIF will use, with
 * stepping and onion skin for checking a cycle frame by frame.
 */
function Player({ sheet, cells, order, delays, background }: { sheet: ImageBitmap; cells: readonly { x: number; y: number; width: number; height: number }[]; order: readonly number[]; delays: readonly number[]; background: string | null }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(() => typeof window === "undefined" || !window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [onion, setOnion] = useState(false);
  const [backdrop, setBackdrop] = useState<"checker" | "light" | "dark">("checker");
  const width = cells[0]?.width ?? 1, height = cells[0]?.height ?? 1;
  const zoom = Math.max(1, Math.floor(Math.min(PREVIEW_BOX / width, PREVIEW_BOX / height)));
  const fit = Math.min(1, PREVIEW_BOX / (width * zoom), PREVIEW_BOX / (height * zoom));
  const current = order.length ? step % order.length : 0;

  useEffect(() => { setStep(0); }, [order.length]);

  useEffect(() => {
    if (!playing || order.length < 2) return;
    let frame = 0, last = performance.now(), elapsed = 0, at = current;
    const tick = (now: number) => {
      elapsed += now - last; last = now;
      while (elapsed >= delays[at % delays.length]) { elapsed -= delays[at % delays.length]; at = (at + 1) % order.length; }
      setStep(at);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
    // Restart timing only when playback settings change, not on every frame.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, order, delays]);

  useEffect(() => {
    const ctx = canvas.current?.getContext("2d");
    if (!ctx || !order.length) return;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, width, height);
    if (background) { ctx.fillStyle = background; ctx.fillRect(0, 0, width, height); }
    const draw = (position: number, alpha: number) => {
      const cell = cells[order[(position + order.length) % order.length]];
      if (!cell) return;
      ctx.globalAlpha = alpha;
      ctx.drawImage(sheet, cell.x, cell.y, cell.width, cell.height, 0, 0, width, height);
    };
    if (onion && order.length > 1) draw(current - 1, 0.3);
    draw(current, 1);
    ctx.globalAlpha = 1;
  }, [sheet, cells, order, current, onion, background, width, height]);

  return (
    <div>
      <div className={cn("flex min-h-[340px] items-center justify-center p-4", backdrop === "checker" ? "checker" : backdrop === "light" ? "bg-[#f4f1ea]" : "bg-[#141019]")}>
        <canvas ref={canvas} width={width} height={height} aria-label={`Animation preview, frame ${current + 1} of ${order.length}`} role="img" className="[image-rendering:pixelated]" style={{ width: width * zoom * fit, height: height * zoom * fit }} />
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t-2 border-dashed border-border px-4 py-3">
        <button type="button" className={buttonClass("secondary", "sm")} aria-label="Previous frame" onClick={() => { setPlaying(false); setStep((value) => (value - 1 + order.length) % order.length); }}><ChevronLeft className="h-4 w-4" aria-hidden /></button>
        <button type="button" className={buttonClass("primary", "sm", "w-24")} onClick={() => setPlaying((value) => !value)}>
          {playing ? <><Pause className="h-4 w-4" aria-hidden />Pause</> : <><Play className="h-4 w-4" aria-hidden />Play</>}
        </button>
        <button type="button" className={buttonClass("secondary", "sm")} aria-label="Next frame" onClick={() => { setPlaying(false); setStep((value) => (value + 1) % order.length); }}><ChevronRight className="h-4 w-4" aria-hidden /></button>
        <span className="ml-1 text-xs tabular-nums text-muted-foreground" aria-live="off">Frame {current + 1} / {order.length} · {zoom * fit >= 1 ? `${Math.round(zoom * fit)}×` : `${Math.round(zoom * fit * 100)}%`}</span>
        <div className="ml-auto flex items-center gap-3">
          <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground"><input type="checkbox" checked={onion} onChange={(event) => setOnion(event.target.checked)} />Onion skin</label>
          <PresetPicker size="sm" label="Preview background" value={backdrop} onChange={(value) => value && setBackdrop(value)} options={[{ value: "checker", label: "Grid" }, { value: "light", label: "Light" }, { value: "dark", label: "Dark" }]} />
        </div>
      </div>
    </div>
  );
}
