"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Box, Circle, Layers, LoaderCircle, Pause, Play, Square } from "lucide-react";
import { DropZone } from "@/components/tool/DropZone";
import { PresetPicker } from "@/components/tool/PresetPicker";
import { ResultList } from "@/components/tool/ResultList";
import { buttonClass } from "@/components/tool/buttons";
import { cn } from "@/lib/utils";
import { createZip, downloadBlob } from "@/tools/local-files/download";
import { ErrorNote, FileBar, JobProgressBar, Panel, SelectField, ShortcutHint, SwitchField, useToolShortcuts } from "@/tools/game-kit/ui";
import type { JobProgress } from "@/tools/game-kit/job";
import { ENGINES, MATERIAL_DEFAULTS, type Engine, type MaterialSettings } from "./material";
import { MaterialEngine, type ExportFile, type Loaded, type PreviewMaps } from "./engine";
import type { MaterialPreview, PreviewTextures, Shape } from "./preview3d";

const ACCEPT = "image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp";
/** At or below this seam ratio (the step across the wrapped edges over the photo's own sharpest steps) a photo already tiles. */
const SEAMLESS = 1.1;
type View = "material" | "baseColor" | "heightMap" | "normal" | "roughness" | "occlusion";
const VIEWS: { value: View; label: string }[] = [
  { value: "material", label: "Material" }, { value: "baseColor", label: "Base color" }, { value: "heightMap", label: "Height" },
  { value: "normal", label: "Normal" }, { value: "roughness", label: "Roughness" }, { value: "occlusion", label: "Shadow detail" },
];
const percent = (value: number) => `${Math.round(value * 100)}%`;

function Slider({ id, label, value, min, max, step, format, onChange, disabled }: { id: string; label: string; value: number; min: number; max: number; step: number; format: (value: number) => string; onChange: (value: number) => void; disabled?: boolean }) {
  return (
    <div className="grid gap-1">
      <div className="flex justify-between gap-3 text-xs"><label htmlFor={id} className="font-medium text-foreground/85">{label}</label><span className="tabular-nums text-muted-foreground">{format(value)}</span></div>
      <input id={id} type="range" min={min} max={max} step={step} value={value} disabled={disabled} aria-valuetext={format(value)} onChange={(event) => onChange(Number(event.target.value))} />
    </div>
  );
}

const toCanvas = (rgba: Uint8ClampedArray, width: number, height: number) => {
  const canvas = document.createElement("canvas");
  canvas.width = width; canvas.height = height;
  canvas.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(rgba.buffer as ArrayBuffer, rgba.byteOffset, rgba.length), width, height), 0, 0);
  return canvas;
};

function texturesOf(maps: PreviewMaps): PreviewTextures {
  const { width, height } = maps;
  return { width, height, baseColor: toCanvas(maps.baseColor, width, height), normal: toCanvas(maps.normal, width, height), heightMap: toCanvas(maps.height_, width, height), roughness: toCanvas(maps.roughness, width, height), occlusion: toCanvas(maps.occlusion, width, height) };
}

/** One map, flat, repeated 2 × 2 when tileable so seams would show. */
function FlatView({ source, tiled, label }: { source: HTMLCanvasElement; tiled: boolean; label: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const target = canvas.current;
    if (!target) return;
    const copies = tiled ? 2 : 1;
    target.width = source.width * copies; target.height = source.height * copies;
    const context = target.getContext("2d")!;
    for (let y = 0; y < copies; y++) for (let x = 0; x < copies; x++) context.drawImage(source, x * source.width, y * source.height);
  }, [source, tiled]);
  return <canvas ref={canvas} role="img" aria-label={`${label} map${tiled ? ", repeated 2 by 2" : ""}`} className="mx-auto block max-h-[520px] w-auto max-w-full rounded-xl border-2 border-border bg-muted" />;
}

export default function PbrTexture() {
  const engine = useRef<MaterialEngine | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loading, setLoading] = useState(false);
  const [settings, setSettings] = useState<MaterialSettings>(MATERIAL_DEFAULTS);
  const [textures, setTextures] = useState<PreviewTextures | null>(null);
  const [lighterRaised, setLighterRaised] = useState(true);
  const [building, setBuilding] = useState(false);
  const [error, setError] = useState("");
  const [view, setView] = useState<View>("material");
  const [shape, setShape] = useState<Shape>("sphere");
  const [depth, setDepth] = useState(true);
  const [orbit, setOrbit] = useState(true);
  const [height16, setHeight16] = useState(true);
  const [progress, setProgress] = useState<JobProgress | null>(null);
  const [exported, setExported] = useState<ExportFile[] | null>(null);
  const [zipping, setZipping] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const preview = useRef<MaterialPreview | null>(null);
  const [previewError, setPreviewError] = useState("");

  const set = (patch: Partial<MaterialSettings>) => { setSettings((current) => ({ ...current, ...patch })); setExported(null); };
  useEffect(() => () => { engine.current?.dispose(); preview.current?.dispose(); }, []);

  const open = async (files: File[]) => {
    const next = files.find((candidate) => /^image\//.test(candidate.type) || /\.(jpe?g|png|webp)$/i.test(candidate.name));
    if (!next) { setError("Choose a JPEG, PNG or WebP photo of a surface."); return; }
    setError(""); setExported(null); setTextures(null); setLoaded(null); setFile(next); setLoading(true);
    try {
      const result = await (engine.current ??= new MaterialEngine()).load(next);
      setLoaded(result);
      setSettings((current) => ({ ...current, tileable: result.seam < SEAMLESS }));
    } catch (cause) {
      if (!(cause instanceof DOMException && cause.name === "AbortError")) setError(cause instanceof Error ? cause.message : "This photo couldn't be read.");
      setFile(null);
    } finally { setLoading(false); }
  };

  const remove = () => { engine.current?.dispose(); engine.current = null; setFile(null); setLoaded(null); setTextures(null); setExported(null); setError(""); setProgress(null); };

  // Rebuild the preview maps shortly after each change; the worker only redoes the stages a change touches.
  useEffect(() => {
    if (!loaded || !engine.current) return;
    let stale = false;
    const timer = setTimeout(async () => {
      setBuilding(true);
      try {
        const maps = await engine.current!.preview(settings);
        if (stale) return;
        setTextures(texturesOf(maps));
        setLighterRaised(maps.lighterRaised);
      } catch (cause) {
        if (!stale && !(cause instanceof DOMException && cause.name === "AbortError")) setError(cause instanceof Error ? cause.message : "The preview couldn't be built.");
      } finally { if (!stale) setBuilding(false); }
    }, 120);
    return () => { stale = true; clearTimeout(timer); };
  }, [loaded, settings]);

  // The 3D preview loads with its first maps and follows every update.
  useEffect(() => {
    if (!textures || view !== "material" || !canvas.current) return;
    let cancelled = false;
    (async () => {
      try {
        if (!preview.current) {
          const { MaterialPreview } = await import("./preview3d");
          if (cancelled || !canvas.current) return;
          preview.current = new MaterialPreview(canvas.current);
        }
        preview.current.orbiting = orbit;
        preview.current.setShape(shape);
        preview.current.setMaps(textures, ENGINES[settings.engine].convention, depth ? 1 : 0, settings.tileable ? 2 : 1);
      } catch { if (!cancelled) setPreviewError("This browser can’t show the 3D preview (WebGL is off or unavailable). The maps below and the export still work."); }
    })();
    return () => { cancelled = true; };
  }, [textures, view, shape, depth, orbit, settings.engine, settings.tileable]);

  // Leaving the 3D tab removes its canvas, so the renderer goes with it.
  useEffect(() => { if (view !== "material") { preview.current?.dispose(); preview.current = null; } }, [view]);

  const exportAll = useCallback(async () => {
    if (!engine.current || !loaded || progress) return;
    setError(""); setExported(null); setProgress({ value: 0, label: "Building full-size maps" });
    try {
      const result = await engine.current.export(settings, height16, (value, label) => setProgress({ value, label }));
      setExported(result.files);
    } catch (cause) {
      if (!(cause instanceof DOMException && cause.name === "AbortError")) setError(cause instanceof Error ? cause.message : "The maps couldn't be exported.");
    } finally { setProgress(null); }
  }, [loaded, progress, settings, height16]);

  const cancel = useCallback(() => { if (progress) { setProgress(null); void engine.current?.cancel(); } }, [progress]);
  useToolShortcuts(() => void exportAll(), cancel, Boolean(progress));

  const downloadZip = async () => {
    if (!exported || !loaded) return;
    setZipping(true);
    try { downloadBlob(await createZip(exported.map(({ name, blob }) => ({ name, blob }))), `${loaded.name}_material.zip`); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "The ZIP couldn't be made. Download the files one by one."); }
    finally { setZipping(false); }
  };

  const busy = Boolean(progress);
  const engineInfo = ENGINES[settings.engine];
  const current = textures && view !== "material" ? textures[view] : null;

  return (
    <div className="space-y-5">
      {!file ? (
        <DropZone accept={ACCEPT} title="Drop a photo of a surface" hint="Stone, brick, wood, fabric, ground… JPEG, PNG or WebP. A seamless photo gives maps that tile." icon={<Layers className="h-6 w-6" aria-hidden />} buttonLabel="Choose a photo" onFiles={(files) => void open(files)} />
      ) : (
        <FileBar name={file.name} busy={loading || building} detail={loaded ? `${loaded.width} × ${loaded.height} px${loaded.original.width !== loaded.width ? ` (scaled from ${loaded.original.width} × ${loaded.original.height})` : ""} · ${loaded.seam < SEAMLESS ? "tiles already" : "doesn’t tile on its own"}` : "Reading the photo…"} onRemove={remove} />
      )}
      {error && <ErrorNote>{error}</ErrorNote>}

      {loaded && (
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
          <Panel title="Preview" className="lg:sticky lg:top-24" actions={building ? <span className="flex items-center gap-1.5 text-xs text-muted-foreground"><LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden />Updating</span> : null}>
            <div className="grid gap-4">
              <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Map to show">
                {VIEWS.map((option) => <button key={option.value} type="button" role="tab" aria-selected={view === option.value} onClick={() => setView(option.value)} className={cn(buttonClass(view === option.value ? "secondary" : "ghost", "sm"), view === option.value && "border-line bg-accent-soft")}>{option.label}</button>)}
              </div>
              {view === "material" ? (
                <div className="grid gap-3">
                  {previewError ? <p className="rounded-xl border-2 border-border bg-muted px-4 py-6 text-sm text-muted-foreground">{previewError}</p>
                    : <div className="relative aspect-square w-full overflow-hidden rounded-xl border-2 border-border bg-[radial-gradient(circle_at_50%_40%,var(--surface-elevated),var(--muted))] sm:aspect-[4/3]">
                        <canvas ref={canvas} className="h-full w-full cursor-grab touch-none active:cursor-grabbing" aria-label="3D preview of the material. Drag to turn it." />
                        {!textures && <span className="absolute inset-0 flex items-center justify-center text-sm text-muted-foreground"><LoaderCircle className="mr-2 h-4 w-4 animate-spin" aria-hidden />Building the material…</span>}
                      </div>}
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex gap-1" role="group" aria-label="Preview shape">
                      {([["sphere", Circle, "Sphere"], ["cube", Box, "Cube"], ["plane", Square, "Flat"]] as const).map(([value, Icon, label]) => <button key={value} type="button" aria-pressed={shape === value} onClick={() => setShape(value)} className={cn(buttonClass("ghost", "sm"), shape === value && "border-line bg-accent-soft")}><Icon className="h-3.5 w-3.5" aria-hidden />{label}</button>)}
                    </div>
                    <button type="button" className={buttonClass("ghost", "sm")} aria-pressed={orbit} onClick={() => setOrbit((value) => !value)}>{orbit ? <Pause className="h-3.5 w-3.5" aria-hidden /> : <Play className="h-3.5 w-3.5" aria-hidden />}{orbit ? "Stop light" : "Move light"}</button>
                    <label className="ml-auto flex cursor-pointer items-center gap-2 text-xs text-muted-foreground"><input type="checkbox" checked={depth} onChange={(event) => setDepth(event.target.checked)} className="accent-[var(--accent)]" />Depth from height</label>
                  </div>
                  <p className="text-xs text-muted-foreground">Drag to turn, scroll to zoom. {settings.tileable ? "The material repeats 2 × 2 so seams would show." : ""} Lit by a soft room and a moving light, as a game engine would.</p>
                </div>
              ) : current ? <FlatView source={current} tiled={settings.tileable} label={VIEWS.find((option) => option.value === view)!.label} /> : <p className="text-sm text-muted-foreground">Building the maps…</p>}
            </div>
          </Panel>

          <fieldset disabled={busy} className="grid min-w-0 gap-5">
            <legend className="sr-only">Material settings</legend>
            <Panel title="Surface">
              <div className="grid gap-4">
                <SwitchField label="Tileable" checked={settings.tileable} onChange={(tileable) => set({ tileable })} hint={loaded.seam < SEAMLESS ? "This photo already tiles, so every map wraps around its edges and tiles too." : <>This photo doesn’t tile on its own. Make it seamless with the <Link href="/seamless-texture-maker" className="underline underline-offset-2">Seamless Texture Maker</Link> first, then bring it back.</>} />
                <SelectField label="Raised parts" value={settings.raised} onChange={(raised) => set({ raised })} options={[{ value: "auto", label: `Auto (${lighterRaised ? "lighter" : "darker"} parts)` }, { value: "lighter", label: "Lighter parts" }, { value: "darker", label: "Darker parts" }]} hint="Auto reads grooves as the thin minority tone: dark cracks in stone, or light mortar between darker bricks." />
                <Slider id="detail" label="Height from" value={settings.detail} min={0} max={1} step={0.05} format={(value) => (value < 0.35 ? "Broad shapes" : value > 0.65 ? "Fine grain" : "Balanced")} onChange={(detail) => set({ detail })} />
                <Slider id="strength" label="Normal strength" value={settings.strength} min={0.2} max={8} step={0.1} format={(value) => value.toFixed(1)} onChange={(strength) => set({ strength })} />
              </div>
            </Panel>
            <Panel title="Base color">
              <Slider id="delight" label="Remove lighting" value={settings.delight} min={0} max={1} step={0.05} format={percent} onChange={(delight) => set({ delight })} />
              <p className="mt-2 text-xs text-muted-foreground">Evens out soft shadows and vignetting, so the engine’s lights do the shading.</p>
            </Panel>
            <Panel title="Shadow detail (AO)">
              <div className="grid gap-4">
                <Slider id="occlusion" label="Strength" value={settings.occlusion} min={0} max={1} step={0.05} format={percent} onChange={(occlusion) => set({ occlusion })} />
                <Slider id="reach" label="Reach" value={settings.reach} min={0.005} max={0.08} step={0.005} format={(value) => `${(value * 100).toFixed(1)}% of the size`} onChange={(reach) => set({ reach })} />
              </div>
            </Panel>
            <Panel title="Roughness">
              <div className="grid gap-4">
                <Slider id="roughness" label="Overall" value={settings.roughness} min={0} max={1} step={0.05} format={(value) => (value < 0.3 ? `${value.toFixed(2)} · glossy` : value > 0.7 ? `${value.toFixed(2)} · matte` : value.toFixed(2))} onChange={(roughness) => set({ roughness })} />
                <Slider id="variation" label="Variation from the photo" value={settings.variation} min={0} max={1} step={0.05} format={percent} onChange={(variation) => set({ variation })} />
                <SelectField label="Brighter parts are" value={settings.brighter} onChange={(brighter) => set({ brighter })} options={[{ value: "smoother", label: "Smoother (worn, polished tops)" }, { value: "rougher", label: "Rougher (dusty, chalky tops)" }]} />
                <p className="text-xs text-muted-foreground">A photo can’t record shininess, so roughness is an estimate from brightness. Tune it by eye in the preview.</p>
              </div>
            </Panel>
            <Panel title="Export">
              <div className="grid gap-4">
                <PresetPicker size="sm" label="Game engine" value={settings.engine} onChange={(engine) => engine && set({ engine: engine as Engine })} options={(Object.keys(ENGINES) as Engine[]).map((value) => ({ value, label: ENGINES[value].label }))} />
                <p className="text-xs leading-relaxed text-muted-foreground">{engineInfo.note}</p>
                <SwitchField label="16-bit height map" hint="65,536 levels instead of 256, so displacement doesn’t step." checked={height16} onChange={setHeight16} />
                <div>
                  <button type="button" className={buttonClass("primary", "lg", "w-full")} disabled={busy || !textures} onClick={() => void exportAll()}><Layers className="h-4 w-4" aria-hidden />Export full-size maps</button>
                  <ShortcutHint action="export" />
                </div>
              </div>
            </Panel>
          </fieldset>
        </div>
      )}

      {progress && <JobProgressBar progress={progress} onCancel={cancel} />}

      {exported && loaded && (
        <ResultList
          title="Material ready"
          compare={false}
          onDownloadAll={() => void downloadZip()}
          downloadAllBusy={zipping}
          items={exported.map((output) => ({ id: output.name, name: output.name, before: 0, after: output.blob.size, detail: output.name.endsWith(".tres") ? output.label : `${output.label} · ${loaded.width} × ${loaded.height} px`, onDownload: () => downloadBlob(output.blob, output.name) }))}
          footer={`${engineInfo.label}: ${engineInfo.note}`}
        />
      )}
    </div>
  );
}
