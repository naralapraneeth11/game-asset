"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Box, Download, Grid3X3, Pause, Play, RotateCcw, Rotate3d, Shapes } from "lucide-react";
import { AdvancedPanel } from "@/components/tool/AdvancedPanel";
import { DropZone } from "@/components/tool/DropZone";
import { PresetPicker } from "@/components/tool/PresetPicker";
import { ResultList } from "@/components/tool/ResultList";
import { buttonClass } from "@/components/tool/buttons";
import { formatBytes } from "@/lib/format";
import { useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";
import { downloadBlob } from "@/tools/local-files/download";
import { ErrorNote, FileBar, JobProgressBar, Panel, SelectField, SwitchField } from "@/tools/game-kit/ui";
import { useWorkerJob } from "@/tools/game-kit/useWorkerJob";
import { ACCEPT, MODEL_LIMITS, OPTIMIZE_DEFAULTS, OPTIMIZE_PRESETS, formatCount, formatSize, webOnly, type ModelKind, type ModelStats, type OptimizePreset, type OptimizeRequest, type OptimizeResult, type OptimizeSettings } from "./model";
import type { ExportFormat, LoadedModel, Viewer } from "./viewer";

type ViewerModule = typeof import("./viewer");
let viewerModule: Promise<ViewerModule> | null = null;
/** three.js loads only once a model is dropped. */
const loadViewerModule = () => (viewerModule ??= import("./viewer").catch((error: unknown) => { viewerModule = null; throw error; }));

function StatsTable({ before, after, kind, bytes }: { before: ModelStats; after?: ModelStats; kind: ModelKind | null; bytes: [number, number?] }) {
  const rows: [string, (stats: ModelStats) => string][] = [
    ["Triangles", (s) => formatCount(s.triangles)],
    ["Vertices", (s) => formatCount(s.vertices)],
    ["Meshes", (s) => `${s.meshes}`],
    ["Materials", (s) => `${s.materials}`],
    ["Textures", (s) => (s.textures ? `${s.textures}${s.maxTexture ? ` · up to ${s.maxTexture} px` : ""}` : "None")],
    ["Animations", (s) => `${s.animations}`],
    ["Size", (s) => formatSize(s.size, kind)],
  ];
  return (
    <table className="w-full text-sm">
      {after && <thead><tr className="text-left text-xs text-muted-foreground"><th className="pb-2 font-medium"><span className="sr-only">Property</span></th><th className="pb-2 font-medium">Original</th><th className="pb-2 font-medium">Optimized</th></tr></thead>}
      <tbody className="divide-y divide-border">
        {rows.map(([label, value]) => (
          <tr key={label}>
            <th scope="row" className="py-1.5 pr-3 text-left font-normal text-muted-foreground">{label}</th>
            <td className="py-1.5 pr-3 tabular-nums">{value(before)}</td>
            {after && <td className={cn("py-1.5 tabular-nums", value(after) !== value(before) && "font-semibold text-accent-text")}>{value(after)}</td>}
          </tr>
        ))}
        <tr>
          <th scope="row" className="py-1.5 pr-3 text-left font-normal text-muted-foreground">File size</th>
          <td className="py-1.5 pr-3 tabular-nums">{formatBytes(bytes[0])}</td>
          {after && bytes[1] !== undefined && <td className="py-1.5 font-semibold tabular-nums text-accent-text">{formatBytes(bytes[1])}</td>}
        </tr>
      </tbody>
    </table>
  );
}

function ToggleIcon({ label, pressed, onClick, children }: { label: string; pressed?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} aria-pressed={pressed} onClick={onClick} className={cn("flex h-8 w-8 items-center justify-center rounded-lg border-2 transition-colors", pressed ? "border-pop-ink bg-accent text-accent-foreground" : "border-transparent text-muted-foreground hover:bg-hover hover:text-foreground")}>
      {children}
    </button>
  );
}

export default function ModelConverter() {
  const { resolvedTheme } = useTheme();
  const [files, setFiles] = useState<File[]>([]);
  const [model, setModel] = useState<LoadedModel | null>(null);
  const [optimized, setOptimized] = useState<LoadedModel | null>(null);
  const [stats, setStats] = useState<ModelStats | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [settings, setSettingsState] = useState<OptimizeSettings>(OPTIMIZE_DEFAULTS);
  const [result, setResult] = useState<OptimizeResult | null>(null);
  const [showing, setShowing] = useState<"original" | "optimized">("original");
  const [grid, setGrid] = useState(true);
  const [wireframe, setWireframe] = useState(false);
  const [spin, setSpin] = useState(false);
  const [clip, setClip] = useState(-1);
  const [exporting, setExporting] = useState<ExportFormat | null>(null);
  const [preparing, setPreparing] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const viewer = useRef<Viewer | null>(null);
  const models = useRef<{ model: LoadedModel | null; optimized: LoadedModel | null }>({ model: null, optimized: null });
  const job = useWorkerJob<OptimizeRequest, OptimizeResult>(() => new Worker(new URL("./optimize.worker.ts", import.meta.url), { type: "module" }), "The optimizer stopped. The model may be too large for this device.");
  const set = (patch: Partial<OptimizeSettings>) => setSettingsState((current) => ({ ...current, preset: "custom", ...patch }));
  const choosePreset = (preset: OptimizePreset) => setSettingsState((current) => ({ ...current, preset, ...OPTIMIZE_PRESETS[preset] }));

  // Free GPU memory and textures when the page goes away.
  useEffect(() => () => {
    viewer.current?.dispose();
    const held = models.current;
    void loadViewerModule().then((lib) => { lib.disposeModel(held.model); lib.disposeModel(held.optimized); }).catch(() => {});
  }, []);

  useEffect(() => { viewer.current?.setTheme(resolvedTheme === "dark"); }, [resolvedTheme, model]);
  useEffect(() => { viewer.current?.setGrid(grid); }, [grid]);
  useEffect(() => { viewer.current?.setWireframe(wireframe); }, [wireframe]);
  useEffect(() => { viewer.current?.setAutoRotate(spin); }, [spin]);
  useEffect(() => { viewer.current?.play(clip); }, [clip, showing, model]);

  const replaceOptimized = useCallback(async (next: LoadedModel | null) => {
    const lib = await loadViewerModule();
    lib.disposeModel(models.current.optimized);
    models.current.optimized = next;
    setOptimized(next);
  }, []);

  const open = async (dropped: File[]) => {
    if (!dropped.length) return;
    const all = [...files, ...dropped].slice(0, MODEL_LIMITS.files);
    setFiles(all);
    setLoading(true); setLoadError(null); setResult(null); job.cancel();
    try {
      const lib = await loadViewerModule();
      const next = await lib.loadFiles(all);
      if (!viewer.current && container.current) viewer.current = new lib.Viewer(container.current);
      viewer.current?.setTheme(resolvedTheme === "dark");
      viewer.current?.show(next);
      lib.disposeModel(models.current.model);
      models.current.model = next;
      await replaceOptimized(null);
      setModel(next);
      setStats(lib.modelStats(next));
      setShowing("original");
      setClip(next.animations.length ? 0 : -1);
    } catch (problem) {
      setLoadError(problem instanceof Error ? problem.message : "This model could not be opened.");
    } finally { setLoading(false); }
  };

  const reset = () => {
    job.cancel();
    const held = models.current;
    models.current = { model: null, optimized: null };
    void loadViewerModule().then((lib) => { lib.disposeModel(held.model); lib.disposeModel(held.optimized); });
    viewer.current?.dispose();
    viewer.current = null;
    setFiles([]); setModel(null); setOptimized(null); setStats(null); setResult(null); setLoadError(null); setClip(-1);
  };

  const show = (which: "original" | "optimized") => {
    const target = which === "optimized" ? optimized : model;
    if (!target || !viewer.current) return;
    viewer.current.show(target, true);
    setShowing(which);
  };

  const runOptimize = async () => {
    if (!model) return;
    setResult(null);
    let source = model.source;
    if (!source) {
      // FBX, OBJ, STL, PLY and Draco files are first written as GLB by three.js.
      setPreparing(true);
      try { source = { kind: "glb", bytes: await (await loadViewerModule()).toGlb(model) }; }
      catch { job.setError("This model could not be converted to GLB."); return; }
      finally { setPreparing(false); }
    }
    const next = await job.run({ source, settings, name: model.name }, "Optimizing");
    if (!next) return;
    setResult(next);
    try {
      const lib = await loadViewerModule();
      const preview = await lib.loadGlb(await next.glb.arrayBuffer(), model.name);
      await replaceOptimized(preview);
      viewer.current?.show(preview, true);
      setShowing("optimized");
    } catch { setShowing("original"); }
  };

  const exportFormat = async (format: ExportFormat) => {
    const target = showing === "optimized" && optimized ? optimized : model;
    if (!target) return;
    setExporting(format);
    try { downloadBlob(await (await loadViewerModule()).exportAs(target, format), `${target.name}.${format}`); }
    catch { job.setError(`The model could not be saved as ${format.toUpperCase()}.`); }
    finally { setExporting(null); }
  };

  const outName = model ? `${model.name}${model.kind === "glb" ? "-optimized" : ""}.glb` : "model.glb";
  const compat = webOnly(settings);
  const busy = job.busy || preparing;

  return (
    <div className="grid gap-4">
      <DropZone
        accept={ACCEPT}
        compact={files.length > 0}
        disabled={busy || loading}
        onFiles={(incoming) => void open(incoming)}
        title="Drop a 3D model to view and convert it"
        hint={files.length ? "Drop missing textures or another model" : "GLB, glTF, FBX, OBJ, STL or PLY · add textures, .bin and .mtl files with it"}
        icon={<Box aria-hidden />}
        buttonLabel="Choose files"
        footer={<span className="text-muted-foreground">Everything stays on your device, including textures.</span>}
      />
      {files.length > 0 && <FileBar name={model ? `${model.name}.${model.kind}` : files[0].name} detail={`${files.length} ${files.length === 1 ? "file" : "files"} · ${formatBytes(files.reduce((sum, item) => sum + item.size, 0))}`} busy={loading} onRemove={reset} />}
      {loadError && <ErrorNote>{loadError}</ErrorNote>}

      <div className={cn("grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,0.85fr)_minmax(360px,1.15fr)]", !files.length && "hidden")}>
        <div className="grid min-w-0 gap-4">
          {model && stats && (
            <Panel title={result ? "Before and after" : "Model"} actions={<span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{model.kind}</span>}>
              <div className="grid gap-3">
                <StatsTable before={result?.before ?? stats} after={result?.after} kind={model.kind} bytes={[model.bytes, result?.glb.size]} />
                {model.missing.length > 0 && <p className="rounded-xl border-2 border-dashed border-border px-3 py-2 text-xs text-muted-foreground"><strong className="font-semibold text-foreground">Missing textures:</strong> {model.missing.slice(0, 8).join(", ")}{model.missing.length > 8 ? ` and ${model.missing.length - 8} more` : ""}. Drop them here to add them.</p>}
                {model.kind === "fbx" && <p className="text-xs text-muted-foreground">FBX files are often in centimeters, so sizes can read 100 times larger than in meters.</p>}
              </div>
            </Panel>
          )}

          {model && (
            <Panel title="Export GLB">
              <div className="grid gap-4">
                <PresetPicker label="Optimization" value={settings.preset === "custom" ? null : settings.preset} onChange={(preset) => preset && choosePreset(preset)} options={[
                  { value: "lossless", label: "Lossless", hint: "Clean-up only; opens anywhere" },
                  { value: "balanced", label: "Game-ready", hint: "Fewer triangles, 2K textures" },
                  { value: "smallest", label: "Smallest", hint: "For the web: WebP, compressed" },
                ]} />
                <AdvancedPanel title="Fine-tune" summary={`${Math.round(settings.simplify * 100)}% triangles · ${settings.textureSize ? `${settings.textureSize} px` : "full-size"} textures${settings.meshopt ? " · compressed" : settings.quantize ? " · quantized" : ""}`}>
                  <div className="grid gap-4">
                    <div className="grid gap-1">
                      <div className="flex justify-between text-xs"><label htmlFor="simplify" className="font-medium text-foreground/85">Keep triangles</label><span className="tabular-nums text-muted-foreground">{Math.round(settings.simplify * 100)}%</span></div>
                      <input id="simplify" type="range" min={0.05} max={1} step={0.05} value={settings.simplify} onChange={(event) => set({ simplify: Number(event.target.value) })} />
                      <p className="text-xs text-muted-foreground">Stops early rather than changing the shape by more than 1 % of its size.</p>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <SelectField label="Largest texture" value={settings.textureSize} onChange={(textureSize) => set({ textureSize: Number(textureSize) as OptimizeSettings["textureSize"] })} options={[{ value: 0, label: "Keep size" }, ...([4096, 2048, 1024, 512, 256] as const).map((size) => ({ value: size, label: `${size} px` }))]} />
                      <SelectField label="Texture format" value={settings.textureFormat} onChange={(textureFormat) => set({ textureFormat: textureFormat as OptimizeSettings["textureFormat"] })} options={[{ value: "keep", label: "Keep PNG / JPEG" }, { value: "webp", label: "WebP" }]} />
                    </div>
                    <SwitchField label="Quantize geometry" hint="Stores positions and normals in smaller numbers. Most engines read it." checked={settings.quantize || settings.meshopt} disabled={settings.meshopt} onChange={(quantize) => set({ quantize })} />
                    <SwitchField label="Meshopt compression" hint="Much smaller files for three.js, Babylon.js and PlayCanvas." checked={settings.meshopt} onChange={(meshopt) => set({ meshopt })} />
                    <SwitchField label="Pivot at bottom center" hint="Moves the origin under the model, so it stands on the ground when placed." checked={settings.pivot} onChange={(pivot) => set({ pivot })} />
                  </div>
                </AdvancedPanel>
                {compat.length > 0 && <p className="rounded-xl bg-tone-butter px-3 py-2 text-xs text-foreground/85">Uses {compat.join(" and ")}: right for web engines such as three.js, Babylon.js and PlayCanvas. For Godot, Unity or Unreal, pick Lossless or Game-ready.</p>}
                <button type="button" className={buttonClass("primary", "lg", "w-full")} disabled={busy || loading} onClick={() => void runOptimize()}>
                  <Download className="h-4 w-4" aria-hidden />{settings.preset === "lossless" ? "Export GLB" : "Optimize and export GLB"}
                </button>
              </div>
            </Panel>
          )}
        </div>

        <div className="order-first grid min-w-0 gap-4 lg:sticky lg:top-24 lg:order-none">
          <Panel title="Preview" bodyClassName="p-0" actions={model && (
            <div className="flex items-center gap-1">
              <ToggleIcon label="Floor grid" pressed={grid} onClick={() => setGrid((value) => !value)}><Grid3X3 className="h-4 w-4" aria-hidden /></ToggleIcon>
              <ToggleIcon label="Wireframe" pressed={wireframe} onClick={() => setWireframe((value) => !value)}><Shapes className="h-4 w-4" aria-hidden /></ToggleIcon>
              <ToggleIcon label="Spin" pressed={spin} onClick={() => setSpin((value) => !value)}><Rotate3d className="h-4 w-4" aria-hidden /></ToggleIcon>
              <ToggleIcon label="Reset view" onClick={() => viewer.current?.resetView()}><RotateCcw className="h-4 w-4" aria-hidden /></ToggleIcon>
            </div>
          )}>
            <div className="relative h-[min(62vh,520px)] bg-[radial-gradient(circle_at_50%_35%,var(--surface-elevated),var(--muted))]">
              <div ref={container} className="absolute inset-0" role="img" aria-label={model ? `3D preview of ${model.name}. Drag to orbit, scroll to zoom.` : "3D preview"} />
              {(loading || !model) && <p className="absolute inset-0 flex items-center justify-center text-sm text-muted-foreground">{loading ? "Opening the model…" : loadError ? "Nothing to show yet" : "Drop a model to preview it"}</p>}
            </div>
            {model && (
              <div className="grid gap-3 border-t-2 border-dashed border-border px-4 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  {optimized && (
                    <div className="flex gap-1" role="radiogroup" aria-label="Model to show">
                      {(["original", "optimized"] as const).map((which) => (
                        <button key={which} type="button" role="radio" aria-checked={showing === which} onClick={() => show(which)} className={cn("h-8 rounded-full border-2 px-3 text-xs font-semibold capitalize", showing === which ? "border-pop-ink bg-accent text-accent-foreground" : "border-border bg-surface-elevated")}>{which}</button>
                      ))}
                    </div>
                  )}
                  {model.animations.length > 0 && (
                    <div className="flex min-w-0 items-center gap-1.5">
                      <ToggleIcon label={clip >= 0 ? "Pause animation" : "Play animation"} onClick={() => setClip((value) => (value >= 0 ? -1 : 0))}>{clip >= 0 ? <Pause className="h-4 w-4" aria-hidden /> : <Play className="h-4 w-4" aria-hidden />}</ToggleIcon>
                      {model.animations.length > 1 && (
                        <select aria-label="Animation" value={Math.max(0, clip)} onChange={(event) => setClip(Number(event.target.value))} className="h-8 max-w-[180px] truncate rounded-full border-2 border-border bg-surface-elevated px-2 text-xs">
                          {model.animations.map((animation, index) => <option key={`${animation.name}-${index}`} value={index}>{animation.name || `Animation ${index + 1}`}</option>)}
                        </select>
                      )}
                    </div>
                  )}
                  <span className="ml-auto text-xs text-muted-foreground">Drag to orbit · scroll to zoom</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-muted-foreground">Also save as</span>
                  {(["stl", "obj", "usdz"] as const).map((format) => (
                    <button key={format} type="button" className={buttonClass("secondary", "sm")} disabled={!!exporting} onClick={() => void exportFormat(format)}>
                      <Download className="h-3.5 w-3.5" aria-hidden />{exporting === format ? "Saving…" : format.toUpperCase()}
                    </button>
                  ))}
                  <span className="text-[11px] text-muted-foreground">STL for printing · OBJ geometry · USDZ for iPhone AR</span>
                </div>
              </div>
            )}
          </Panel>
        </div>
      </div>

      {busy && <JobProgressBar progress={preparing ? { value: 0.05, label: "Converting to GLB" } : job.progress} onCancel={job.cancel} />}
      {job.error && <ErrorNote>{job.error}</ErrorNote>}
      {result && model && (
        <ResultList
          title={settings.preset === "lossless" ? "GLB ready" : "Optimized GLB ready"}
          items={[{
            id: "glb", name: outName, before: model.bytes, after: result.glb.size,
            detail: `${formatCount(result.after.triangles)} triangles · ${result.after.textures} ${result.after.textures === 1 ? "texture" : "textures"}`,
            warnings: result.warnings,
            onDownload: () => downloadBlob(result.glb, outName),
          }]}
        />
      )}
    </div>
  );
}
