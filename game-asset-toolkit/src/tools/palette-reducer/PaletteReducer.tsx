"use client";
/* eslint-disable @next/next/no-img-element */

import { useEffect, useRef, useState } from "react";
import { Check, Copy, Download, FileUp, SwatchBook } from "lucide-react";
import { DropZone } from "@/components/tool/DropZone";
import { PresetPicker } from "@/components/tool/PresetPicker";
import { ResultList } from "@/components/tool/ResultList";
import { buttonClass } from "@/components/tool/buttons";
import { formatBytes } from "@/lib/format";
import { useObjectUrl } from "@/lib/useObjectUrl";
import { cn } from "@/lib/utils";
import { createZip, downloadBlob, type DownloadFile } from "@/tools/local-files/download";
import { ErrorNote, FileBar, JobProgressBar, Panel, SwitchField } from "@/tools/game-kit/ui";
import { useWorkerJob } from "@/tools/game-kit/useWorkerJob";
import {
  PALETTE_DEFAULTS, PALETTE_LIMITS, PRESETS, paletteFromPixels, paletteStripPng, parsePaletteText, parseRiffPalette, toHex, visibleHex, writeGpl, writeHex,
  type PaletteOutput, type PaletteRequest, type PaletteResult, type PaletteSettings,
} from "./palette";

const ACCEPT = "image/png,image/webp,image/jpeg,.png,.webp,.jpg,.jpeg";
const PALETTE_ACCEPT = ".hex,.gpl,.pal,.txt,.png,.gif,image/png,image/gif";
const COLOR_CHIPS = [2, 4, 8, 16, 32, 64, 256] as const;

function Slider({ id, label, value, min, max, step, format, onChange, hint }: { id: string; label: string; value: number; min: number; max: number; step: number; format: (value: number) => string; onChange: (value: number) => void; hint?: string }) {
  return (
    <div className="grid gap-1">
      <div className="flex justify-between text-xs"><label htmlFor={id} className="font-medium text-foreground/85">{label}</label><span className="tabular-nums text-muted-foreground">{format(value)}</span></div>
      <input id={id} type="range" min={min} max={max} step={step} value={value} onChange={(event) => onChange(Number(event.target.value))} />
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

/** A palette as a row of swatches. */
function Strip({ colors, className }: { colors: readonly string[]; className?: string }) {
  return <span aria-hidden className={cn("flex h-3 overflow-hidden rounded-full border border-pop-ink/40", className)}>{colors.map((color, index) => <span key={`${color}-${index}`} className="h-full flex-1" style={{ background: color }} />)}</span>;
}

async function readPaletteFile(file: File): Promise<string[]> {
  if (!file.size || file.size > PALETTE_LIMITS.paletteBytes) throw new Error("That file is too large to be a palette.");
  const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const tag = String.fromCharCode(...head.subarray(0, 4));
  if (tag === "RIFF") return parseRiffPalette(new Uint8Array(await file.arrayBuffer()));
  const isImage = (head[0] === 137 && tag.slice(1) === "PNG") || tag.startsWith("GIF8");
  if (isImage) {
    const bitmap = await createImageBitmap(file);
    try {
      if (bitmap.width * bitmap.height > 512 * 512) throw new Error("This image is too large to be a palette swatch. Use a small swatch image, like Lospec's PNG download.");
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width; canvas.height = bitmap.height;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) throw new Error("The browser could not read this image.");
      ctx.drawImage(bitmap, 0, 0);
      return paletteFromPixels(ctx.getImageData(0, 0, bitmap.width, bitmap.height).data);
    } finally { bitmap.close(); }
  }
  return parsePaletteText(await file.text());
}

export default function PaletteReducer() {
  const [files, setFiles] = useState<File[]>([]);
  const [selected, setSelected] = useState(0);
  const [settings, setSettingsState] = useState<PaletteSettings>(PALETTE_DEFAULTS);
  const [customText, setCustomText] = useState("");
  const [customError, setCustomError] = useState<string | null>(null);
  const [preview, setPreview] = useState<PaletteResult | null>(null);
  const [exported, setExported] = useState<PaletteResult | null>(null);
  const [zipping, setZipping] = useState(false);
  const paletteInput = useRef<HTMLInputElement>(null);
  const makeWorker = () => new Worker(new URL("./palette.worker.ts", import.meta.url), { type: "module" });
  const previewJob = useWorkerJob<PaletteRequest, PaletteResult>(makeWorker, "The palette worker stopped. Try a smaller image.");
  const exportJob = useWorkerJob<PaletteRequest, PaletteResult>(makeWorker, "The palette worker stopped. Try fewer or smaller images.");
  const set = (patch: Partial<PaletteSettings>) => { setSettingsState((current) => ({ ...current, ...patch })); setExported(null); };
  const file = files[selected] ?? null;
  const { run: runPreview, cancel: cancelPreview } = previewJob;
  const waitingForPalette = settings.source === "custom" && !settings.custom.length;
  // Hide the last preview at once when a palette is still needed, not one render later.
  const output = waitingForPalette ? null : preview?.outputs[0] ?? null;
  const generation = useRef(0);

  // The selected image is rebuilt live; a batch is processed on export.
  // Results from superseded settings are dropped, even if they finish late.
  useEffect(() => {
    const current = ++generation.current;
    if (!file || waitingForPalette) { cancelPreview(); setPreview(null); return; }
    const timer = setTimeout(async () => {
      const next = await runPreview({ files, settings, only: selected }, "Reducing colors");
      if (next && current === generation.current) setPreview(next);
    }, 200);
    return () => clearTimeout(timer);
  }, [file, files, selected, settings, runPreview, cancelPreview, waitingForPalette]);

  const applyCustom = (text: string) => {
    setCustomText(text);
    if (!text.trim()) { setCustomError(null); set({ custom: [] }); return; }
    try { set({ custom: parsePaletteText(text) }); setCustomError(null); }
    catch (problem) { setCustomError(problem instanceof Error ? problem.message : "These colors could not be read."); }
  };

  const loadPaletteFile = async (picked: File | undefined) => {
    if (!picked) return;
    try {
      const colors = await readPaletteFile(picked);
      setCustomText(colors.join(" "));
      setCustomError(null);
      set({ source: "custom", custom: colors });
    } catch (problem) { setCustomError(problem instanceof Error ? problem.message : "This palette file could not be read."); }
  };

  const paletteName = settings.source === "preset" ? settings.preset : settings.source === "custom" ? "custom-palette" : `palette-${output?.visible ?? settings.colors}`;
  const paletteColors = output ? visibleHex(output.palette) : [];
  const paletteFiles = (colors: string[], name: string): DownloadFile[] => [
    { name: `${name}.hex`, blob: new Blob([writeHex(colors)], { type: "text/plain" }) },
    { name: `${name}.gpl`, blob: new Blob([writeGpl(colors, name)], { type: "text/plain" }) },
    { name: `${name}.png`, blob: new Blob([paletteStripPng(colors) as BlobPart], { type: "image/png" }) },
  ];

  const results = waitingForPalette ? null : files.length === 1 ? preview : exported;
  const sharedPalette = settings.source !== "auto" || settings.shared || files.length === 1;

  const exportAll = async () => {
    setExported(null);
    const next = await exportJob.run({ files, settings }, "Reducing colors");
    if (next) setExported(next);
  };

  const downloadZip = async () => {
    if (!results) return;
    setZipping(true);
    try {
      const entries: DownloadFile[] = results.outputs.map((item) => ({ name: `${item.name}.png`, blob: item.png }));
      if (sharedPalette && results.outputs[0]) entries.push(...paletteFiles(visibleHex(results.outputs[0].palette), paletteName));
      downloadBlob(await createZip(entries), "reduced-colors.zip");
    } catch (problem) { exportJob.setError(problem instanceof Error ? problem.message : "The ZIP could not be created."); }
    finally { setZipping(false); }
  };

  const itemFor = (item: PaletteOutput, index: number) => ({
    id: `${item.name}-${index}`,
    name: `${item.name}.png`,
    before: files[files.length === 1 ? selected : index]?.size ?? 0,
    after: item.png.size,
    detail: `${item.width} × ${item.height} px · ${item.visible} ${item.visible === 1 ? "color" : "colors"} · indexed PNG`,
    warnings: settings.source === "auto" && item.visible < settings.colors ? [`Already had only ${item.visible} colors, so they were kept exactly.`] : undefined,
    onDownload: () => downloadBlob(item.png, `${item.name}.png`),
  });

  return (
    <div className="grid gap-4">
      <DropZone
        accept={ACCEPT}
        compact={files.length > 0}
        disabled={exportJob.busy}
        onFiles={(incoming) => { setFiles((current) => [...current, ...incoming].slice(0, PALETTE_LIMITS.files)); setExported(null); }}
        title="Drop images to reduce their colors"
        hint={files.length ? "Drop more images to add them" : `PNG, WebP or JPEG · up to ${PALETTE_LIMITS.files} at once`}
        icon={<SwatchBook aria-hidden />}
        buttonLabel="Choose images"
        footer={<span className="text-muted-foreground">Sprites, tiles and photos. Saves true indexed PNGs that pixel-art editors and engines read as palettes.</span>}
      />
      {files.length > 0 && <FileBar name={files.length === 1 ? files[0].name : `${files.length} images`} detail={formatBytes(files.reduce((sum, item) => sum + item.size, 0))} busy={previewJob.busy} onRemove={() => { previewJob.cancel(); exportJob.cancel(); setFiles([]); setSelected(0); setPreview(null); setExported(null); }} />}
      {files.length > 1 && (
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Image to preview">
          {files.slice(0, 24).map((item, index) => (
            <button key={`${item.name}-${index}`} type="button" role="radio" aria-checked={index === selected} onClick={() => setSelected(index)} className={cn("h-8 max-w-[180px] truncate rounded-full border-2 px-3 text-xs font-semibold", index === selected ? "border-pop-ink bg-accent text-accent-foreground" : "border-border bg-surface-elevated")}>{item.name}</button>
          ))}
        </div>
      )}

      {file && (
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,0.9fr)_minmax(340px,1.1fr)]">
          <div className="grid min-w-0 gap-4">
            <Panel title="Palette">
              <div className="grid gap-4">
                <PresetPicker label="Palette source" value={settings.source} onChange={(source) => source && set({ source })} options={[
                  { value: "auto", label: "Best colors", hint: "Picked from your image" },
                  { value: "preset", label: "Classic palette", hint: "PICO-8, Game Boy and more" },
                  { value: "custom", label: "Your palette", hint: "Lospec file or hex codes" },
                ]} />

                {settings.source === "auto" && (
                  <>
                    <div className="grid gap-1.5">
                      <Slider id="colors" label="Colors" value={settings.colors} min={2} max={256} step={1} format={(value) => `${value}`} onChange={(colors) => set({ colors })} />
                      <PresetPicker size="sm" label="Color count" value={COLOR_CHIPS.includes(settings.colors as (typeof COLOR_CHIPS)[number]) ? settings.colors : null} onChange={(colors) => colors && set({ colors })} options={COLOR_CHIPS.map((count) => ({ value: count, label: `${count}` }))} />
                    </div>
                    {files.length > 1 && <SwitchField label="One palette for all images" hint="Sprites that appear together share exactly the same colors." checked={settings.shared} onChange={(shared) => set({ shared })} />}
                    <SwitchField label="Keep soft transparency" hint="Keeps semi-transparent pixels such as glows and shadows. Off cuts transparency at 50 %, which suits pixel art." checked={settings.softAlpha} onChange={(softAlpha) => set({ softAlpha })} />
                  </>
                )}

                {settings.source === "preset" && (
                  <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Classic palette">
                    {PRESETS.map((preset) => (
                      <button key={preset.id} type="button" role="radio" aria-checked={settings.preset === preset.id} onClick={() => set({ preset: preset.id })} className={cn("grid gap-2 rounded-xl border-2 p-3 text-left transition-colors", settings.preset === preset.id ? "border-pop-ink bg-tone-butter shadow-pop" : "border-border bg-surface-elevated hover:border-border-strong")}>
                        <span className="flex items-baseline justify-between gap-2"><span className="text-sm font-semibold">{preset.name}</span><span className="text-xs tabular-nums text-muted-foreground">{preset.colors.length}</span></span>
                        <Strip colors={preset.colors} />
                        <span className="truncate text-[11px] text-muted-foreground">{preset.credit}</span>
                      </button>
                    ))}
                  </div>
                )}

                {settings.source === "custom" && (
                  <div className="grid gap-2">
                    <label htmlFor="custom-palette" className="text-[13px] font-medium text-foreground/85">Hex codes or palette text</label>
                    <textarea id="custom-palette" rows={3} value={customText} onChange={(event) => applyCustom(event.target.value)} placeholder="#1a1c2c #5d275d #b13e53 …" className="min-h-[84px] w-full rounded-xl border-2 border-border bg-background px-3 py-2 font-mono text-xs leading-relaxed text-foreground placeholder:text-muted-foreground focus:border-line focus:outline-none" />
                    <div className="flex flex-wrap items-center gap-2">
                      <button type="button" className={buttonClass("secondary", "sm")} onClick={() => paletteInput.current?.click()}><FileUp className="h-3.5 w-3.5" aria-hidden />Load palette file</button>
                      <input ref={paletteInput} type="file" accept={PALETTE_ACCEPT} className="sr-only" tabIndex={-1} aria-label="Palette file" onChange={(event) => { void loadPaletteFile(event.target.files?.[0]); event.target.value = ""; }} />
                      {settings.custom.length > 0 && <span className="text-xs text-muted-foreground">{settings.custom.length} colors</span>}
                    </div>
                    {settings.custom.length > 0 && <Strip colors={settings.custom} className="h-4" />}
                    {customError && <p role="alert" className="text-xs font-medium text-danger">{customError}</p>}
                    <p className="text-xs text-muted-foreground">Download any palette from Lospec as HEX, GPL, PAL or PNG and load it here, or paste colors from anywhere.</p>
                  </div>
                )}
              </div>
            </Panel>

            <Panel title="Dithering">
              <div className="grid gap-4">
                <PresetPicker label="Dithering" value={settings.dither} onChange={(dither) => dither && set({ dither })} options={[
                  { value: "none", label: "None", hint: "Flat areas of color" },
                  { value: "ordered", label: "Pattern", hint: "Classic pixel-art look" },
                  { value: "diffusion", label: "Smooth", hint: "Floyd–Steinberg" },
                ]} />
                {settings.dither === "ordered" && (
                  <div className="grid gap-1.5">
                    <p className="text-[13px] font-medium text-foreground/85">Pattern size</p>
                    <PresetPicker size="sm" label="Pattern size" value={settings.pattern} onChange={(pattern) => pattern && set({ pattern })} options={[{ value: 2 as const, label: "2 × 2" }, { value: 4 as const, label: "4 × 4" }, { value: 8 as const, label: "8 × 8" }]} />
                    <p className="text-xs text-muted-foreground">Patterns stay put from frame to frame, so animations do not shimmer.</p>
                  </div>
                )}
                {settings.dither !== "none" && <Slider id="strength" label="Strength" value={settings.strength} min={0.1} max={1} step={0.05} format={(value) => `${Math.round(value * 100)}%`} onChange={(strength) => set({ strength })} />}
              </div>
            </Panel>

            <Panel title="Pixelate">
              <div className="grid gap-4">
                <Slider id="pixel-size" label="Pixel size" value={settings.pixelSize} min={1} max={16} step={1} format={(value) => (value === 1 ? "Off" : `${value} px`)} onChange={(pixelSize) => set({ pixelSize })} hint="Turns photos and high-resolution art into chunky pixels before the colors are reduced." />
                {settings.pixelSize > 1 && <SwitchField label="Keep the original size" hint={`Off saves one pixel per block, ${settings.pixelSize}× smaller, ready to scale up in your engine.`} checked={settings.keepSize} onChange={(keepSize) => set({ keepSize })} />}
              </div>
            </Panel>

            {files.length > 1 && (
              <button type="button" className={buttonClass("primary", "lg", "w-full")} disabled={exportJob.busy || waitingForPalette} onClick={() => void exportAll()}>
                <SwatchBook className="h-4 w-4" aria-hidden />Reduce {files.length} images
              </button>
            )}
          </div>

          <div className="grid min-w-0 gap-4 lg:sticky lg:top-24">
            <Panel title="Before and after" actions={previewJob.busy ? <span className="text-xs text-muted-foreground">Updating…</span> : undefined} bodyClassName="p-0">
              {output ? <Compare beforeFile={file} after={output.png} /> : <p className="p-5 text-sm text-muted-foreground">{waitingForPalette ? "Add your palette to see the result." : previewJob.error ? "The preview could not be built." : "Reducing colors…"}</p>}
            </Panel>
            {output && <Swatches palette={output.palette} usage={output.usage} downloads={paletteFiles(paletteColors, paletteName)} />}
          </div>
        </div>
      )}

      {exportJob.busy && <JobProgressBar progress={exportJob.progress} onCancel={exportJob.cancel} />}
      {(exportJob.error || previewJob.error) && <ErrorNote>{exportJob.error || previewJob.error}</ErrorNote>}
      {results?.warnings.map((warning) => <p key={warning} className="text-xs text-muted-foreground">{warning}</p>)}

      {results && (
        <ResultList
          title={results.outputs.length === 1 ? "Colors reduced" : `${results.outputs.length} images reduced`}
          onDownloadAll={results.outputs.length > 1 ? () => void downloadZip() : undefined}
          downloadAllBusy={zipping}
          items={results.outputs.map(itemFor)}
        />
      )}
    </div>
  );
}

/** Original and result on top of each other, split by a draggable line. */
function Compare({ beforeFile, after }: { beforeFile: File; after: Blob }) {
  const beforeUrl = useObjectUrl(beforeFile), afterUrl = useObjectUrl(after);
  const box = useRef<HTMLDivElement>(null);
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null);
  const [split, setSplit] = useState(50);
  const [zoom, setZoom] = useState<number | null>(null);
  const [available, setAvailable] = useState({ width: 600, height: 420 });

  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setAvailable({ width: element.clientWidth, height: element.clientHeight }));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => { setNatural(null); setZoom(null); }, [beforeFile]);

  const fit = natural ? Math.min((available.width - 24) / natural.width, (available.height - 24) / natural.height) : 1;
  // Pixel art looks best at whole-number zoom, so fitting rounds down when it can.
  const scale = zoom ?? (fit >= 1 ? Math.max(1, Math.floor(fit)) : fit);
  const width = natural ? Math.round(natural.width * scale) : 0, height = natural ? Math.round(natural.height * scale) : 0;
  const crisp = scale >= 1 ? "[image-rendering:pixelated]" : "";

  return (
    <div>
      <div ref={box} className="checker relative h-[min(60vh,440px)] overflow-auto">
        <div className="flex min-h-full min-w-full items-center justify-center p-3" style={{ width: width ? width + 24 : undefined }}>
          <div className="relative shrink-0" style={{ width, height }}>
            {beforeUrl && <img src={beforeUrl} alt="Original" draggable={false} onLoad={(event) => setNatural({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })} className={cn("absolute inset-0 h-full w-full select-none", crisp)} />}
            {afterUrl && natural && <img src={afterUrl} alt="With the reduced palette" draggable={false} className={cn("absolute inset-0 h-full w-full select-none", crisp)} style={{ clipPath: `inset(0 0 0 ${split}%)` }} />}
            {natural && <span aria-hidden className="pointer-events-none absolute inset-y-0 w-0.5 bg-pop-carrot shadow-[0_0_0_1px_rgba(0,0,0,0.35)]" style={{ left: `${split}%` }} />}
          </div>
        </div>
      </div>
      <div className="grid gap-3 border-t-2 border-dashed border-border px-4 py-3">
        <div className="flex items-center gap-3 text-xs text-muted-foreground">
          <span className="w-14 shrink-0">Original</span>
          <input type="range" min={0} max={100} step={1} value={split} onChange={(event) => setSplit(Number(event.target.value))} aria-label="Split between original and result" className="min-w-0 flex-1" />
          <span className="w-14 shrink-0 text-right">Result</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {[null, 1, 2, 4, 8].map((value) => (
            <button key={value ?? "fit"} type="button" aria-pressed={zoom === value} onClick={() => setZoom(value)} className={cn("h-8 rounded-full border-2 px-3 text-xs font-semibold", zoom === value ? "border-pop-ink bg-accent text-accent-foreground" : "border-border bg-surface-elevated")}>{value === null ? "Fit" : `${value}×`}</button>
          ))}
          <span className="ml-auto text-xs tabular-nums text-muted-foreground">{Math.round(scale * 100)}%</span>
        </div>
      </div>
    </div>
  );
}

/** The palette in use: click a color to copy it; download it for your editor. */
function Swatches({ palette, usage, downloads }: { palette: Uint8Array; usage: number[]; downloads: DownloadFile[] }) {
  const [copied, setCopied] = useState<string | null>(null);
  const total = usage.reduce((sum, count, index) => sum + (palette[index * 4 + 3] ? count : 0), 0) || 1;
  const entries = Array.from({ length: palette.length / 4 }, (_, index) => ({ index, hex: toHex(palette[index * 4], palette[index * 4 + 1], palette[index * 4 + 2]), alpha: palette[index * 4 + 3], count: usage[index] ?? 0 })).filter((entry) => entry.alpha > 0);
  const copy = async (hex: string) => {
    try { await navigator.clipboard.writeText(hex); setCopied(hex); setTimeout(() => setCopied((current) => (current === hex ? null : current)), 1500); }
    catch { setCopied(null); }
  };
  return (
    <Panel title={`Palette · ${entries.length} ${entries.length === 1 ? "color" : "colors"}`} actions={<span aria-live="polite" className="text-xs text-muted-foreground">{copied ? <span className="inline-flex items-center gap-1"><Check className="h-3.5 w-3.5" aria-hidden />Copied {copied}</span> : "Click a color to copy it"}</span>}>
      <div className="grid gap-4">
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(36px,1fr))] gap-1.5">
          {entries.map((entry) => (
            <li key={entry.index}>
              <button type="button" onClick={() => void copy(entry.hex)} title={`${entry.hex}${entry.alpha < 255 ? ` · ${Math.round((entry.alpha / 255) * 100)}% opaque` : ""} · ${((entry.count / total) * 100).toFixed(1)}% of pixels`} aria-label={`Copy ${entry.hex}`} className="group relative block aspect-square w-full overflow-hidden rounded-lg border-2 border-pop-ink/50 transition-transform hover:-translate-y-0.5 focus-visible:-translate-y-0.5">
                <span className="checker absolute inset-0" />
                <span className="absolute inset-0" style={{ background: entry.hex, opacity: entry.alpha / 255 }} />
                <Copy className="absolute left-1/2 top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 text-white opacity-0 mix-blend-difference group-hover:opacity-100" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap gap-2">
          {downloads.map((download) => (
            <button key={download.name} type="button" className={buttonClass("secondary", "sm")} onClick={() => downloadBlob(download.blob, download.name)}>
              <Download className="h-3.5 w-3.5" aria-hidden />{download.name.slice(download.name.lastIndexOf(".")).toUpperCase().slice(1)}
            </button>
          ))}
          <span className="self-center text-xs text-muted-foreground">for Aseprite, GIMP, Krita or Lospec</span>
        </div>
      </div>
    </Panel>
  );
}
