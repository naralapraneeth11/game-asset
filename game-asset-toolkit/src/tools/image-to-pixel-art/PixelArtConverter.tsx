"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { FileUp, Joystick, Sparkles } from "lucide-react";
import { DropZone } from "@/components/tool/DropZone";
import { PresetPicker } from "@/components/tool/PresetPicker";
import { ResultList } from "@/components/tool/ResultList";
import { buttonClass } from "@/components/tool/buttons";
import { formatBytes } from "@/lib/format";
import { cn } from "@/lib/utils";
import { createZip, downloadBlob, type DownloadFile } from "@/tools/local-files/download";
import { ErrorNote, FileBar, Panel, SelectField, SwitchField } from "@/tools/game-kit/ui";
import { useWorkerJob } from "@/tools/game-kit/useWorkerJob";
import { PRESETS, paletteStripPng, parsePaletteText, visibleHex, writeGpl, writeHex, type PresetId } from "@/tools/palette-reducer/palette";
import { Compare, Slider, Strip, Swatches, readPaletteFile } from "@/tools/palette-reducer/views";
import { PIXEL_DEFAULTS, PIXEL_LIMITS, STYLES, type PixelArtRequest, type PixelArtResult, type PixelArtSettings, type StyleId } from "./pixelart";
import { sampleLandscape } from "./sample";

const ACCEPT = "image/png,image/webp,image/jpeg,.png,.webp,.jpg,.jpeg";
const PALETTE_ACCEPT = ".hex,.gpl,.pal,.txt,.png,.gif,image/png,image/gif";
const WIDTHS = [32, 48, 64, 96, 128, 160, 256] as const;

export default function PixelArtConverter() {
  const [file, setFile] = useState<File | null>(null);
  const [settings, setSettings] = useState<PixelArtSettings>({ ...PIXEL_DEFAULTS, ...STYLES[0].patch });
  const [style, setStyle] = useState<StyleId | null>("classic");
  const [grid, setGrid] = useState(false);
  const [customText, setCustomText] = useState("");
  const [customError, setCustomError] = useState<string | null>(null);
  const [result, setResult] = useState<PixelArtResult | null>(null);
  const [zipping, setZipping] = useState(false);
  const paletteInput = useRef<HTMLInputElement>(null);
  const generation = useRef(0);
  const job = useWorkerJob<PixelArtRequest, PixelArtResult>(() => new Worker(new URL("./pixelart.worker.ts", import.meta.url), { type: "module" }), "The converter stopped. Try a smaller image.");
  const { run, cancel } = job;
  const waiting = settings.source === "custom" && !settings.custom.length;
  const shown = waiting ? null : result;

  const set = (patch: Partial<PixelArtSettings>) => { setSettings((current) => ({ ...current, ...patch })); setStyle(null); };
  const chooseStyle = (id: StyleId) => { setSettings((current) => ({ ...current, ...STYLES.find((item) => item.id === id)!.patch })); setStyle(id); };

  // Rebuild shortly after every change; results from older settings are dropped.
  useEffect(() => {
    const current = ++generation.current;
    if (!file || waiting) { cancel(); return; }
    const timer = setTimeout(async () => {
      const next = await run({ file, settings }, "Making pixel art");
      if (next && current === generation.current) setResult(next);
    }, 200);
    return () => clearTimeout(timer);
  }, [file, settings, waiting, run, cancel]);

  const open = (picked: File | null) => { setResult(null); setFile(picked); };

  const applyCustom = (text: string) => {
    setCustomText(text);
    if (!text.trim()) { setCustomError(null); set({ custom: [] }); return; }
    try { set({ custom: parsePaletteText(text) }); setCustomError(null); }
    catch (problem) { setCustomError(problem instanceof Error ? problem.message : "These colors could not be read."); }
  };

  const loadPaletteFile = async (picked: File | undefined) => {
    if (!picked) return;
    try { const colors = await readPaletteFile(picked); setCustomText(colors.join(" ")); setCustomError(null); set({ source: "custom", custom: colors }); }
    catch (problem) { setCustomError(problem instanceof Error ? problem.message : "This palette file could not be read."); }
  };

  const base = (file?.name.replace(/\.[^.]+$/, "") ?? "image").replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "") || "image";
  const paletteName = settings.source === "preset" ? settings.preset : `${base}-palette`;
  const colors = shown ? visibleHex(shown.palette) : [];
  const paletteFiles: DownloadFile[] = shown ? [
    { name: `${paletteName}.hex`, blob: new Blob([writeHex(colors)], { type: "text/plain" }) },
    { name: `${paletteName}.gpl`, blob: new Blob([writeGpl(colors, paletteName)], { type: "text/plain" }) },
    { name: `${paletteName}.png`, blob: new Blob([paletteStripPng(colors) as BlobPart], { type: "image/png" }) },
  ] : [];
  const outputs: DownloadFile[] = shown ? [
    { name: `${base}-pixel.png`, blob: shown.small },
    { name: `${base}-pixel-${shown.scale}x.png`, blob: shown.large },
  ] : [];

  const downloadZip = async () => {
    setZipping(true);
    try { downloadBlob(await createZip([...outputs, ...paletteFiles]), `${base}-pixel-art.zip`); }
    catch { job.setError("The ZIP could not be created."); }
    finally { setZipping(false); }
  };

  return (
    <div className="grid gap-4">
      <DropZone
        accept={ACCEPT}
        multiple={false}
        compact={!!file}
        onFiles={(picked) => open(picked[0] ?? null)}
        title="Drop an image to turn it into pixel art"
        hint={file ? "Drop another image to replace this one" : "Photos, drawings, logos or renders · PNG, JPEG or WebP"}
        icon={<Joystick aria-hidden />}
        buttonLabel="Choose an image"
        actions={<button type="button" className={buttonClass("secondary", "md")} onClick={() => void sampleLandscape().then(open)}><Sparkles className="h-4 w-4" aria-hidden />Try a sample</button>}
        footer={<span className="text-muted-foreground">Your image never leaves your device.</span>}
      />
      {file && <FileBar name={file.name} detail={formatBytes(file.size)} busy={job.busy} onRemove={() => { cancel(); setFile(null); setResult(null); }} />}

      {file && (
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,0.9fr)_minmax(360px,1.1fr)]">
          <div className="grid min-w-0 gap-4">
            <Panel title="Style">
              <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Style">
                {STYLES.map((item) => (
                  <button key={item.id} type="button" role="radio" aria-checked={style === item.id} onClick={() => chooseStyle(item.id)} className={cn("grid gap-0.5 rounded-xl border-2 p-3 text-left transition-colors", style === item.id ? "border-pop-ink bg-tone-butter shadow-pop" : "border-border bg-surface-elevated hover:border-border-strong")}>
                    <span className="text-sm font-semibold">{item.name}</span>
                    <span className="text-xs text-muted-foreground">{item.hint}</span>
                  </button>
                ))}
              </div>
            </Panel>

            <Panel title="Size and colors">
              <div className="grid gap-4">
                <div className="grid gap-1.5">
                  <Slider id="width" label="Width" value={settings.width} min={PIXEL_LIMITS.minWidth} max={256} step={1} format={(value) => `${value} px`} onChange={(width) => set({ width })} />
                  <PresetPicker size="sm" label="Common widths" value={(WIDTHS as readonly number[]).includes(settings.width) ? settings.width : null} onChange={(width) => width && set({ width })} options={WIDTHS.map((width) => ({ value: width, label: `${width}` }))} />
                </div>
                <PresetPicker label="Palette" value={settings.source} onChange={(source) => source && set({ source })} options={[
                  { value: "auto", label: "Best colors", hint: "Picked from the image" },
                  { value: "preset", label: "Classic", hint: "PICO-8, Game Boy…" },
                  { value: "custom", label: "Yours", hint: "Lospec or hex codes" },
                ]} />
                {settings.source === "auto" && <Slider id="colors" label="Colors" value={settings.colors} min={2} max={64} step={1} format={(value) => `${value}`} onChange={(colors) => set({ colors })} />}
                {settings.source === "preset" && (
                  <div className="grid gap-2">
                    <SelectField label="Classic palette" value={settings.preset} onChange={(preset) => set({ preset: preset as PresetId })} options={PRESETS.map((preset) => ({ value: preset.id, label: `${preset.name} · ${preset.colors.length} colors` }))} />
                    <Strip colors={PRESETS.find((preset) => preset.id === settings.preset)?.colors ?? []} className="h-4" />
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
                  </div>
                )}
              </div>
            </Panel>

            <Panel title="Look">
              <div className="grid gap-4">
                <PresetPicker label="Dithering" value={settings.dither} onChange={(dither) => dither && set({ dither })} options={[
                  { value: "none", label: "None", hint: "Clean, flat color" },
                  { value: "ordered", label: "Pattern", hint: "Retro checkers" },
                  { value: "diffusion", label: "Smooth", hint: "Soft gradients" },
                ]} />
                {settings.dither !== "none" && <Slider id="strength" label="Dither strength" value={settings.strength} min={0.1} max={1} step={0.05} format={(value) => `${Math.round(value * 100)}%`} onChange={(strength) => set({ strength })} />}
                <Slider id="saturation" label="Saturation" value={settings.saturation} min={0} max={2} step={0.05} format={(value) => `${Math.round(value * 100)}%`} onChange={(saturation) => set({ saturation })} />
                <Slider id="contrast" label="Contrast" value={settings.contrast} min={0.5} max={2} step={0.05} format={(value) => `${Math.round(value * 100)}%`} onChange={(contrast) => set({ contrast })} />
                <Slider id="brightness" label="Brightness" value={settings.brightness} min={-0.3} max={0.3} step={0.01} format={(value) => `${value > 0 ? "+" : ""}${Math.round(value * 100)}`} onChange={(brightness) => set({ brightness })} />
                <SwitchField label="Outline" hint="A 1-pixel outline in the darkest color around transparent edges, for sprites and logos." checked={settings.outline} onChange={(outline) => set({ outline })} />
                <SelectField label="Large copy" value={settings.scale} onChange={(scale) => set({ scale: Number(scale) })} options={[{ value: 0, label: "About 1024 px" }, ...[4, 8, 12, 16].map((scale) => ({ value: scale, label: `${scale}× enlarged` }))]} />
              </div>
            </Panel>
          </div>

          <div className="grid min-w-0 gap-4 lg:sticky lg:top-24">
            <Panel title="Before and after" actions={<div className="flex items-center gap-3">{job.busy && <span className="text-xs text-muted-foreground">Updating…</span>}<label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground"><input type="checkbox" checked={grid} onChange={(event) => setGrid(event.target.checked)} />Pixel grid</label></div>} bodyClassName="p-0">
              {shown ? <Compare beforeFile={file} after={shown.large} grid={grid ? { columns: shown.width, rows: shown.height } : null} afterLabel="As pixel art" /> : <p className="p-5 text-sm text-muted-foreground">{waiting ? "Add your palette to see the result." : job.error ? "The preview could not be made." : "Making pixel art…"}</p>}
            </Panel>
            {shown && <Swatches palette={shown.palette} usage={shown.usage} downloads={paletteFiles} />}
          </div>
        </div>
      )}

      {job.error && <ErrorNote>{job.error}</ErrorNote>}
      {shown?.warnings.map((warning) => <p key={warning} className="text-xs text-muted-foreground">{warning}</p>)}
      {shown && file && (
        <ResultList
          title="Pixel art ready"
          onDownloadAll={() => void downloadZip()}
          downloadAllBusy={zipping}
          items={[
            { id: "small", name: outputs[0].name, before: file.size, after: shown.small.size, detail: `${shown.width} × ${shown.height} px · ${shown.visible} colors · for games and editors`, onDownload: () => downloadBlob(shown.small, outputs[0].name) },
            { id: "large", name: outputs[1].name, before: file.size, after: shown.large.size, detail: `${shown.width * shown.scale} × ${shown.height * shown.scale} px · ${shown.scale}× with hard edges · for sharing`, onDownload: () => downloadBlob(shown.large, outputs[1].name) },
          ]}
        />
      )}
      {file && <p className="text-xs text-muted-foreground">Already have pixel art? Enlarge it cleanly with the <Link href="/pixel-art-scaler" className="font-medium text-accent-text underline underline-offset-2">Pixel Art Scaler</Link>, or limit a batch of sprites to one palette with the <Link href="/reduce-image-colors" className="font-medium text-accent-text underline underline-offset-2">Palette Reducer</Link>.</p>}
    </div>
  );
}
