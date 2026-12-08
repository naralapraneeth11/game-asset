"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Lightbulb, Mountain } from "lucide-react";
import { AdvancedPanel } from "@/components/tool/AdvancedPanel";
import { DropZone } from "@/components/tool/DropZone";
import { PresetPicker } from "@/components/tool/PresetPicker";
import { ResultList } from "@/components/tool/ResultList";
import { buttonClass } from "@/components/tool/buttons";
import { formatBytes } from "@/lib/format";
import { useObjectUrl } from "@/lib/useObjectUrl";
import { cn } from "@/lib/utils";
import { createZip, downloadBlob } from "@/tools/local-files/download";
import { ErrorNote, FileBar, JobProgressBar, Panel, SwitchField } from "@/tools/game-kit/ui";
import { useWorkerJob } from "@/tools/game-kit/useWorkerJob";
import { NORMAL_DEFAULTS, NORMAL_LIMITS, shade, type Convention, type HeightSource, type NormalRequest, type NormalResult, type NormalSettings } from "./normal";

const ACCEPT = "image/png,image/webp,image/jpeg,.png,.webp,.jpg,.jpeg";
const PREVIEW_MAX = 512;

function Slider({ id, label, value, min, max, step, format, onChange }: { id: string; label: string; value: number; min: number; max: number; step: number; format: (value: number) => string; onChange: (value: number) => void }) {
  return (
    <div className="grid gap-1">
      <div className="flex justify-between text-xs"><label htmlFor={id} className="font-medium text-foreground/85">{label}</label><span className="tabular-nums text-muted-foreground">{format(value)}</span></div>
      <input id={id} type="range" min={min} max={max} step={step} value={value} onChange={(event) => onChange(Number(event.target.value))} />
    </div>
  );
}

export default function NormalMap() {
  const [files, setFiles] = useState<File[]>([]);
  const [selected, setSelected] = useState(0);
  const [settings, setSettingsState] = useState<NormalSettings>(NORMAL_DEFAULTS);
  const [preview, setPreview] = useState<NormalResult | null>(null);
  const [exported, setExported] = useState<NormalResult | null>(null);
  const [zipping, setZipping] = useState(false);
  const previewJob = useWorkerJob<NormalRequest, NormalResult>(() => new Worker(new URL("./normal.worker.ts", import.meta.url), { type: "module" }), "The normal map worker stopped. Try a smaller image.");
  const exportJob = useWorkerJob<NormalRequest, NormalResult>(() => new Worker(new URL("./normal.worker.ts", import.meta.url), { type: "module" }), "The normal map worker stopped. Try fewer or smaller images.");
  const set = (patch: Partial<NormalSettings>) => { setSettingsState((current) => ({ ...current, ...patch })); setExported(null); };
  const file = files[selected] ?? null;
  const albedoUrl = useObjectUrl(file);
  const normalUrl = useObjectUrl(preview?.outputs[0]?.normal);
  const { run: runPreview } = previewJob;

  // The selected image is rebuilt live; the full batch only on export.
  useEffect(() => {
    if (!file) { setPreview(null); return; }
    const timer = setTimeout(async () => {
      const next = await runPreview({ files: [file], settings: { ...settings, exportHeight: false } }, "Building normals");
      if (next) setPreview(next);
    }, 250);
    return () => clearTimeout(timer);
  }, [file, settings, runPreview]);

  const exportAll = async () => {
    if (!files.length) return;
    setExported(null);
    const next = await exportJob.run({ files, settings }, "Building normal maps");
    if (next) setExported(next);
  };

  const downloadZip = async () => {
    if (!exported) return;
    setZipping(true);
    try {
      const entries = exported.outputs.flatMap((output) => [{ name: `${output.name}_normal.png`, blob: output.normal }, ...(output.height ? [{ name: `${output.name}_height.png`, blob: output.height }] : [])]);
      downloadBlob(await createZip(entries), "normal-maps.zip");
    } catch (problem) { exportJob.setError(problem instanceof Error ? problem.message : "The ZIP could not be created."); }
    finally { setZipping(false); }
  };

  return (
    <div className="grid gap-4">
      <DropZone
        accept={ACCEPT}
        compact={files.length > 0}
        disabled={exportJob.busy}
        onFiles={(incoming) => { setFiles((current) => [...current, ...incoming].slice(0, NORMAL_LIMITS.files)); setExported(null); }}
        title="Drop sprites or textures for normal maps"
        hint={files.length ? "Drop more images to add them" : `PNG, WebP or JPEG · up to ${NORMAL_LIMITS.files} at once`}
        icon={<Mountain aria-hidden />}
        buttonLabel="Choose images"
        footer={<span className="text-muted-foreground">For 2D lights in Godot, Unity and other engines. Sprites keep their transparency.</span>}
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
          <div className="grid gap-4">
            <Panel title="Height">
              <div className="grid gap-4">
                <PresetPicker label="Height from" value={settings.source} onChange={(source) => source && set({ source: source as HeightSource })} options={[{ value: "brightness", label: "Brightness", hint: "Textures and detail" }, { value: "bevel", label: "Edge bevel", hint: "Rounded sprite edges" }, { value: "both", label: "Both", hint: "Best for most sprites" }]} />
                <Slider id="strength" label="Strength" value={settings.strength} min={0.1} max={10} step={0.1} format={(value) => value.toFixed(1)} onChange={(strength) => set({ strength })} />
                {settings.source !== "brightness" && <Slider id="bevel" label="Bevel width" value={settings.bevel} min={1} max={32} step={1} format={(value) => `${value} px`} onChange={(bevel) => set({ bevel })} />}
                {settings.source === "both" && <Slider id="mix" label="Bevel share" value={settings.bevelMix} min={0} max={1} step={0.05} format={(value) => `${Math.round(value * 100)}%`} onChange={(bevelMix) => set({ bevelMix })} />}
                <Slider id="blur" label="Smoothing" value={settings.blur} min={0} max={8} step={1} format={(value) => (value ? `${value} px` : "Off")} onChange={(blur) => set({ blur })} />
                {settings.source !== "bevel" && <SwitchField label="Dark areas are higher" hint="For engraved or stamped textures." checked={settings.invert} onChange={(invert) => set({ invert })} />}
              </div>
            </Panel>
            <Panel title="Output">
              <div className="grid gap-4">
                <div className="grid gap-1.5">
                  <p className="text-[13px] font-medium text-foreground/85">Normal map convention</p>
                  <PresetPicker size="sm" label="Normal map convention" value={settings.convention} onChange={(convention) => convention && set({ convention: convention as Convention })} options={[{ value: "opengl", label: "OpenGL · Godot, Unity" }, { value: "directx", label: "DirectX · Unreal" }]} />
                </div>
                <AdvancedPanel title="More options" summary={[settings.wrap && "Tileable", settings.exportHeight && "Height map"].filter(Boolean).join(" · ") || "Defaults"}>
                  <div className="grid gap-4">
                    <SwitchField label="Tileable" hint="Wraps around the edges so a seamless texture's normal map tiles too." checked={settings.wrap} onChange={(wrap) => set({ wrap })} />
                    <SwitchField label="Also export the height map" checked={settings.exportHeight} onChange={(exportHeight) => set({ exportHeight })} />
                  </div>
                </AdvancedPanel>
                <button type="button" className={buttonClass("primary", "lg", "w-full")} disabled={exportJob.busy} onClick={() => void exportAll()}>
                  <Mountain className="h-4 w-4" aria-hidden />{files.length > 1 ? `Export ${files.length} normal maps` : "Export normal map"}
                </button>
              </div>
            </Panel>
          </div>

          <div className="lg:sticky lg:top-24">
            {albedoUrl && normalUrl ? <LightPreview albedoUrl={albedoUrl} normalUrl={normalUrl} convention={settings.convention} busy={previewJob.busy} /> : <Panel title="Preview"><p className="text-sm text-muted-foreground">{previewJob.error || "Building the normal map…"}</p></Panel>}
          </div>
        </div>
      )}

      {preview?.outputs[0]?.warning && <p className="text-xs text-muted-foreground">{preview.outputs[0].warning}</p>}
      {exportJob.busy && <JobProgressBar progress={exportJob.progress} onCancel={exportJob.cancel} />}
      {(exportJob.error || previewJob.error) && <ErrorNote>{exportJob.error || previewJob.error}</ErrorNote>}

      {exported && (
        <ResultList
          title={exported.outputs.length === 1 ? "Normal map ready" : `${exported.outputs.length} normal maps ready`}
          compare={false}
          onDownloadAll={() => void downloadZip()}
          downloadAllBusy={zipping}
          items={exported.outputs.flatMap((output) => [
            { id: `${output.name}-n`, name: `${output.name}_normal.png`, before: 0, after: output.normal.size, detail: `${output.width} × ${output.heightPx} px · ${exported.convention === "opengl" ? "OpenGL" : "DirectX"}`, warnings: output.warning ? [output.warning] : undefined, onDownload: () => downloadBlob(output.normal, `${output.name}_normal.png`) },
            ...(output.height ? [{ id: `${output.name}-h`, name: `${output.name}_height.png`, before: 0, after: output.height.size, detail: "Height map", onDownload: () => downloadBlob(output.height!, `${output.name}_height.png`) }] : []),
          ])}
        />
      )}
    </div>
  );
}

/**
 * Lights the sprite with its new normal map. The light follows the pointer
 * and orbits on its own otherwise (it stays put with reduced motion).
 */
function LightPreview({ albedoUrl, normalUrl, convention, busy }: { albedoUrl: string; normalUrl: string; convention: Convention; busy: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const data = useRef<{ albedo: Uint8ClampedArray; normals: Uint8ClampedArray; image: ImageData; width: number; height: number } | null>(null);
  const light = useRef<{ x: number; y: number } | null>(null);
  const hovering = useRef(false);
  const dirty = useRef(true);
  const [view, setView] = useState<"lit" | "normal" | "original">("lit");
  const [lightZ, setLightZ] = useState(0.35);
  const [ambient, setAmbient] = useState(0.25);
  const [size, setSize] = useState({ width: 1, height: 1 });

  // Load both images at preview size.
  useEffect(() => {
    let cancelled = false;
    const load = (url: string) => new Promise<HTMLImageElement>((resolve, reject) => { const image = new Image(); image.onload = () => resolve(image); image.onerror = reject; image.src = url; });
    Promise.all([load(albedoUrl), load(normalUrl)]).then(([albedo, normal]) => {
      if (cancelled) return;
      const scale = Math.min(1, PREVIEW_MAX / Math.max(albedo.naturalWidth, albedo.naturalHeight));
      const width = Math.max(1, Math.round(albedo.naturalWidth * scale)), height = Math.max(1, Math.round(albedo.naturalHeight * scale));
      const scratch = document.createElement("canvas");
      scratch.width = width; scratch.height = height;
      const ctx = scratch.getContext("2d", { willReadFrequently: true })!;
      ctx.imageSmoothingEnabled = scale < 1;
      ctx.drawImage(albedo, 0, 0, width, height);
      const albedoData = ctx.getImageData(0, 0, width, height).data;
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(normal, 0, 0, width, height);
      const normalData = ctx.getImageData(0, 0, width, height).data;
      data.current = { albedo: albedoData, normals: normalData, image: new ImageData(width, height), width, height };
      setSize({ width, height });
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [albedoUrl, normalUrl]);

  const draw = useCallback(() => {
    const ctx = canvas.current?.getContext("2d");
    const current = data.current;
    if (!ctx || !current) return;
    if (view === "lit") {
      const spot = light.current ?? { x: current.width * 0.25, y: current.height * 0.25 };
      shade(current.albedo, current.normals, current.width, current.height, spot.x, spot.y, lightZ * Math.max(current.width, current.height), ambient, convention, current.image.data);
    } else current.image.data.set(view === "normal" ? current.normals : current.albedo);
    ctx.putImageData(current.image, 0, 0);
  }, [view, lightZ, ambient, convention]);

  useEffect(() => {
    let frame = 0, angle = 0;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    dirty.current = true;
    const tick = () => {
      const current = data.current;
      if (current && view === "lit" && !hovering.current && !still) {
        angle += 0.012;
        light.current = { x: current.width / 2 + Math.cos(angle) * current.width * 0.45, y: current.height / 2 + Math.sin(angle) * current.height * 0.45 };
        dirty.current = true;
      }
      // Shade only when the light or the settings changed.
      if (dirty.current) { dirty.current = false; draw(); }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [draw, view, size]);

  const zoom = Math.max(1, Math.floor(Math.min(360 / size.width, 360 / size.height)));
  return (
    <Panel title="Live lighting" actions={<span className="text-xs text-muted-foreground">{busy ? "Updating…" : view === "lit" ? "Move the pointer to move the light" : ""}</span>} bodyClassName="p-0">
      <div className="flex min-h-[380px] items-center justify-center bg-[#100c16] p-4">
        <canvas
          ref={canvas}
          width={size.width}
          height={size.height}
          role="img"
          aria-label={view === "lit" ? "The sprite lit by a moving light using the generated normal map" : view === "normal" ? "The generated normal map" : "The original image"}
          className="max-h-[360px] max-w-full touch-none [image-rendering:pixelated]"
          style={{ width: size.width * zoom, height: "auto" }}
          onPointerMove={(event) => {
            const rect = event.currentTarget.getBoundingClientRect();
            hovering.current = true;
            light.current = { x: ((event.clientX - rect.left) / rect.width) * size.width, y: ((event.clientY - rect.top) / rect.height) * size.height };
            dirty.current = true;
          }}
          onPointerLeave={() => { hovering.current = false; }}
        />
      </div>
      <div className="grid gap-3 border-t-2 border-dashed border-border px-4 py-3">
        <PresetPicker size="sm" label="Preview" value={view} onChange={(value) => value && setView(value)} options={[{ value: "lit", label: "Lit" }, { value: "normal", label: "Normal map" }, { value: "original", label: "Original" }]} />
        {view === "lit" && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Slider id="light-height" label="Light height" value={lightZ} min={0.05} max={1.5} step={0.05} format={(value) => value.toFixed(2)} onChange={setLightZ} />
            <Slider id="ambient" label="Ambient light" value={ambient} min={0} max={0.8} step={0.05} format={(value) => `${Math.round(value * 100)}%`} onChange={setAmbient} />
          </div>
        )}
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Lightbulb className="h-3.5 w-3.5" aria-hidden />A preview of 2D lighting; engines add their own falloff and color.</p>
      </div>
    </Panel>
  );
}
