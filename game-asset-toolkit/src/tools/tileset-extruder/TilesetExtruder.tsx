"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, Copy, Expand } from "lucide-react";
import { DropZone } from "@/components/tool/DropZone";
import { PresetPicker } from "@/components/tool/PresetPicker";
import { ResultList } from "@/components/tool/ResultList";
import { buttonClass } from "@/components/tool/buttons";
import { formatBytes } from "@/lib/format";
import { useObjectUrl } from "@/lib/useObjectUrl";
import { createZip, downloadBlob } from "@/tools/local-files/download";
import { readSheet } from "@/tools/sprite-utilities/canvas";
import { ErrorNote, FileBar, JobProgressBar, NumberField, Panel, ShortcutHint, SwitchField, useToolShortcuts } from "@/tools/game-kit/ui";
import { useWorkerJob } from "@/tools/game-kit/useWorkerJob";
import { EXTRUDER_DEFAULTS, extrudedLayout, guessTiles, tileLayout, type ExtruderRequest, type ExtruderResult, type ExtruderSettings } from "./extrude";

const ACCEPT = "image/png,image/webp,.png,.webp";

export default function TilesetExtruder() {
  const [file, setFile] = useState<File | null>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [loadError, setLoadError] = useState("");
  const [note, setNote] = useState("");
  const [settings, setSettingsState] = useState<ExtruderSettings>(EXTRUDER_DEFAULTS);
  const [result, setResult] = useState<ExtruderResult | null>(null);
  const [zipping, setZipping] = useState(false);
  const job = useWorkerJob<ExtruderRequest, ExtruderResult>(() => new Worker(new URL("./extruder.worker.ts", import.meta.url), { type: "module" }), "The extruder stopped. Try a smaller tileset or reload the page.");
  const sourceUrl = useObjectUrl(file);
  const resultUrl = useObjectUrl(result?.png);

  const setSettings = useCallback((patch: Partial<ExtruderSettings>) => { setSettingsState((current) => ({ ...current, ...patch })); setResult(null); }, []);

  useEffect(() => {
    if (!file) return;
    let cancelled = false;
    setLoadError("");
    readSheet(file).then((bitmap) => {
      const dimensions = { width: bitmap.width, height: bitmap.height };
      bitmap.close();
      if (cancelled) return;
      setSize(dimensions);
      const guess = guessTiles(dimensions.width, dimensions.height);
      if (guess) { setSettingsState(guess.settings); setNote(guess.note); }
      else { setSettingsState(EXTRUDER_DEFAULTS); setNote("Set your tile size, margin and spacing."); }
    }).catch((error: unknown) => { if (!cancelled) setLoadError(error instanceof Error ? error.message : "This image could not be read."); });
    return () => { cancelled = true; setSize(null); };
  }, [file]);

  const plan = useMemo(() => {
    if (!size) return null;
    try {
      const layout = tileLayout(size.width, size.height, settings);
      return { layout, extruded: extrudedLayout(layout, settings.extrusion), error: "" };
    } catch (error) {
      return { layout: null, extruded: null, error: error instanceof Error ? error.message : "Check the tile settings." };
    }
  }, [size, settings]);

  const run = useCallback(async () => {
    if (!file || !plan?.layout || job.busy) return;
    setResult(null);
    const output = await job.run({ file, settings }, "Preparing tileset");
    if (output) setResult(output);
  }, [file, plan, job, settings]);
  useToolShortcuts(run, job.cancel, job.busy);

  const clear = () => { job.cancel(); setFile(null); setResult(null); setNote(""); setLoadError(""); };

  const downloadAll = async () => {
    if (!result) return;
    setZipping(true);
    try { downloadBlob(await createZip([{ name: result.pngName, blob: result.png }, { name: result.tsxName, blob: result.tsx }]), result.pngName.replace(/\.png$/, ".zip")); }
    catch (error) { job.setError(error instanceof Error ? error.message : "The ZIP could not be created. Download the files one by one."); }
    finally { setZipping(false); }
  };

  return (
    <div className="grid gap-4">
      <DropZone
        accept={ACCEPT}
        multiple={false}
        disabled={job.busy}
        compact={!!file}
        onFiles={(files) => { setResult(null); setFile(files[0] ?? null); }}
        title="Drop a tileset to fix tile seams"
        hint={file ? "Drop another tileset to replace this one" : "PNG or WebP tilesets · up to 8192 px per side"}
        icon={<Expand aria-hidden />}
        buttonLabel="Choose a tileset"
        footer={<span className="text-muted-foreground">Removes the thin lines between tiles in Tiled, LDtk, Godot, Unity and Phaser maps.</span>}
      />

      {file && <FileBar name={file.name} detail={`${formatBytes(file.size)}${size ? ` · ${size.width} × ${size.height} px` : loadError ? "" : " · Reading…"}`} busy={!size && !loadError} onRemove={clear} />}
      {loadError && <ErrorNote>{loadError}</ErrorNote>}

      {size && plan && (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(320px,1.1fr)]">
          <div className="grid gap-4">
            <Panel title="Your tileset" actions={<button type="button" className="text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground" onClick={() => { const guess = guessTiles(size.width, size.height); if (guess) { setSettings(guess.settings); setNote(guess.note); } }}>Detect again</button>}>
              <fieldset disabled={job.busy} className="grid gap-4">
                <div className="grid gap-1.5">
                  <p className="text-[13px] font-medium text-foreground/85">Tile size</p>
                  <PresetPicker size="sm" label="Tile size" value={settings.tileWidth === settings.tileHeight ? settings.tileWidth : null} onChange={(tile) => tile && setSettings({ tileWidth: tile, tileHeight: tile })} options={[8, 16, 24, 32, 48, 64].map((tile) => ({ value: tile, label: `${tile} px` }))} />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <NumberField label="Tile width" suffix="px" value={settings.tileWidth} min={1} max={8192} onChange={(tileWidth) => setSettings({ tileWidth })} />
                  <NumberField label="Tile height" suffix="px" value={settings.tileHeight} min={1} max={8192} onChange={(tileHeight) => setSettings({ tileHeight })} />
                  <NumberField label="Margin" suffix="px" value={settings.margin} max={1024} hint="Border around the whole sheet" onChange={(margin) => setSettings({ margin })} />
                  <NumberField label="Spacing" suffix="px" value={settings.spacing} max={1024} hint="Gap between tiles" onChange={(spacing) => setSettings({ spacing })} />
                </div>
                {plan.layout
                  ? <p className="text-xs leading-relaxed text-muted-foreground">{plan.layout.columns} × {plan.layout.rows} tiles ({plan.layout.columns * plan.layout.rows}){note ? ` · ${note}` : ""}</p>
                  : <p role="status" className="text-xs leading-relaxed text-danger">{plan.error}</p>}
              </fieldset>
            </Panel>

            <Panel title="Extrusion">
              <fieldset disabled={job.busy} className="grid gap-3">
                <PresetPicker size="sm" label="Extrusion" value={settings.extrusion} onChange={(extrusion) => extrusion && setSettings({ extrusion })} options={[1, 2, 3, 4].map((pixels) => ({ value: pixels, label: `${pixels} px` }))} />
                <p className="text-xs leading-relaxed text-muted-foreground">1 px fixes seams from sub-pixel camera movement. Use 2–4 px when the map is scaled down or uses mipmaps.</p>
                {plan.extruded && <p className="text-xs text-muted-foreground tabular-nums">New tileset: {plan.extruded.width} × {plan.extruded.height} px · margin {plan.extruded.margin} px · spacing {plan.extruded.spacing} px</p>}
              </fieldset>
            </Panel>

            <div>
              <button type="button" className={buttonClass("primary", "lg", "w-full")} disabled={job.busy || !plan.layout} onClick={() => void run()}>
                <Expand className="h-4 w-4" aria-hidden />Extrude tileset
              </button>
              <ShortcutHint action="extrude" />
            </div>
          </div>

          <div className="lg:sticky lg:top-24">
            {plan.layout && sourceUrl && <Preview sourceUrl={sourceUrl} resultUrl={resultUrl} source={size} settings={settings} layout={plan.layout} result={result} />}
          </div>
        </div>
      )}

      {job.busy && <JobProgressBar progress={job.progress} onCancel={job.cancel} />}
      {job.error && <ErrorNote>{job.error}</ErrorNote>}

      {result && (
        <div className="grid gap-4">
          <EngineSettings result={result} />
          <ResultList
            title="Tileset ready"
            compare={false}
            onDownloadAll={() => void downloadAll()}
            downloadAllBusy={zipping}
            items={[
              { id: "png", name: result.pngName, before: file?.size ?? 0, after: result.png.size, detail: `${result.extruded.width} × ${result.extruded.height} px · ${result.layout.columns * result.layout.rows} tiles`, warnings: result.warnings, onDownload: () => downloadBlob(result.png, result.pngName) },
              { id: "tsx", name: result.tsxName, before: 0, after: result.tsx.size, detail: "Tiled tileset · open it in Tiled or point your map at it", onDownload: () => downloadBlob(result.tsx, result.tsxName) },
            ]}
          />
        </div>
      )}
    </div>
  );
}

/**
 * Zoomed views of the top-left tiles. Before export it checks the grid
 * against the source; afterwards it shows the source and extruded tiles side
 * by side so the extra edge pixels are easy to see.
 */
function Preview({ sourceUrl, resultUrl, source, settings, layout, result }: { sourceUrl: string; resultUrl: string; source: { width: number; height: number }; settings: ExtruderSettings; layout: NonNullable<ReturnType<typeof tileLayout>>; result: ExtruderResult | null }) {
  const [outline, setOutline] = useState(true);
  const tiles = Math.min(3, layout.columns, layout.rows);
  const crop = (margin: number, spacing: number, tile: number) => margin + tiles * tile + (tiles - 1) * spacing + Math.min(margin, spacing);
  const before = { width: Math.min(source.width, crop(layout.margin, layout.spacing, layout.tileWidth)), height: Math.min(source.height, crop(layout.margin, layout.spacing, layout.tileHeight)) };
  const view = (url: string, width: number, height: number, margin: number, spacing: number, full: { width: number; height: number }, label: string) => (
    <svg viewBox={`0 0 ${width} ${height}`} className="checker block aspect-square w-full rounded-xl border-2 border-border [image-rendering:pixelated]" role="img" aria-label={label}>
      <image href={url} width={full.width} height={full.height} />
      {outline && Array.from({ length: tiles * tiles }, (_, index) => {
        const column = index % tiles, row = Math.floor(index / tiles);
        return <rect key={index} x={margin + column * (layout.tileWidth + spacing)} y={margin + row * (layout.tileHeight + spacing)} width={layout.tileWidth} height={layout.tileHeight} fill="none" stroke="var(--accent-text)" strokeWidth={1.5} strokeDasharray="3 2" vectorEffect="non-scaling-stroke" />;
      })}
    </svg>
  );

  return (
    <Panel title={result ? "Before and after" : "Grid check"} actions={<span className="text-xs text-muted-foreground">Top-left {tiles} × {tiles} tiles</span>}>
      <div className={result ? "grid grid-cols-2 gap-3" : "grid gap-3"}>
        <figure className="grid gap-1.5">
          {view(sourceUrl, before.width, before.height, layout.margin, layout.spacing, source, "Source tiles with the tile grid outlined")}
          <figcaption className="text-xs text-muted-foreground">{result ? "Before" : "Dashed boxes should sit exactly on your tiles."}</figcaption>
        </figure>
        {result && resultUrl && (
          <figure className="grid gap-1.5">
            {view(resultUrl, Math.min(result.extruded.width, crop(result.extruded.margin, result.extruded.spacing, layout.tileWidth)), Math.min(result.extruded.height, crop(result.extruded.margin, result.extruded.spacing, layout.tileHeight)), result.extruded.margin, result.extruded.spacing, result.extruded, "Extruded tiles, with repeated edge pixels around each tile")}
            <figcaption className="text-xs text-muted-foreground">After · {settings.extrusion} px of edge pixels around each tile</figcaption>
          </figure>
        )}
      </div>
      <div className="mt-4"><SwitchField label="Outline tiles" checked={outline} onChange={setOutline} /></div>
    </Panel>
  );
}

function EngineSettings({ result }: { result: ExtruderResult }) {
  const { margin, spacing } = result.extruded;
  const { tileWidth: tw, tileHeight: th } = result.layout;
  const key = result.pngName.replace(/-extruded\.png$/, "");
  const rows = [
    { engine: "Tiled", value: `Margin ${margin} px · Spacing ${spacing} px (or open the .tsx file)` },
    { engine: "LDtk", value: `Padding ${margin} px · Spacing ${spacing} px` },
    { engine: "Godot 4", value: `Atlas: Margins ${margin}, ${margin} · Separation ${spacing}, ${spacing} · Texture Region Size ${tw}, ${th}` },
    { engine: "Unity", value: `Sprite Editor › Slice › Grid By Cell Size: Pixel Size ${tw}, ${th} · Offset ${margin}, ${margin} · Padding ${spacing}, ${spacing}` },
    { engine: "GameMaker", value: `Tile Set: ${tw} × ${th} · Offset ${margin}, ${margin} · Separation ${spacing}, ${spacing}` },
    { engine: "Phaser 3", value: `map.addTilesetImage("${key}", "${key}", ${tw}, ${th}, ${margin}, ${spacing});`, code: true },
  ];
  return (
    <Panel title="Enter these in your engine">
      <dl className="divide-y-2 divide-dashed divide-border">
        {rows.map((row) => (
          <div key={row.engine} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5 first:pt-0 last:pb-0">
            <dt className="w-24 shrink-0 font-display text-sm font-bold">{row.engine}</dt>
            <dd className={row.code ? "min-w-0 flex-1 break-all font-mono text-[13px]" : "min-w-0 flex-1 text-sm text-muted-foreground"}>{row.value}</dd>
            <CopyButton text={row.value} label={`Copy ${row.engine} settings`} />
          </div>
        ))}
      </dl>
      <p className="mt-3 text-xs leading-relaxed text-muted-foreground">Point your maps at the new PNG. Tile IDs do not change: every tile keeps its row and column.</p>
    </Panel>
  );
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => { if (!copied) return; const timer = setTimeout(() => setCopied(false), 1500); return () => clearTimeout(timer); }, [copied]);
  return (
    <button type="button" className={buttonClass("ghost", "sm")} aria-label={label} onClick={() => { void navigator.clipboard?.writeText(text).then(() => setCopied(true)).catch(() => undefined); }}>
      {copied ? <Check className="h-4 w-4" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />}
    </button>
  );
}
