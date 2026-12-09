"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { Box, Download, FileArchive, FolderOpen, Grid3X3, Pause, Play, Printer, RotateCcw, Rotate3d, Shapes, Smartphone } from "lucide-react";
import { AdvancedPanel } from "@/components/tool/AdvancedPanel";
import { DropZone } from "@/components/tool/DropZone";
import { PresetPicker } from "@/components/tool/PresetPicker";
import { ResultList } from "@/components/tool/ResultList";
import { buttonClass } from "@/components/tool/buttons";
import { formatBytes } from "@/lib/format";
import { useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";
import { downloadBlob } from "@/tools/local-files/download";
import { ColorField, ErrorNote, FileBar, JobProgressBar, Panel, SelectField, SwitchField } from "@/tools/game-kit/ui";
import { useWorkerJob } from "@/tools/game-kit/useWorkerJob";
import { droppedFiles } from "@/tools/image-compressor/input";
import { ACCEPT, MESH_COLOR, MODEL_LIMITS, MODEL_TASKS, OPTIMIZE_DEFAULTS, OPTIMIZE_PRESETS, UNIT_SCALES, USDZ_DEFAULTS, defaultScale, exportFileName, formatCount, formatSize, unitOptions, webOnly, type ModelKind, type ModelStats, type ModelTarget, type ModelTaskId, type OptimizePreset, type OptimizeRequest, type OptimizeResult, type OptimizeSettings, type UsdzSettings } from "./model";
import type { ExportFormat, LoadedModel, Viewer } from "./viewer";

type ViewerModule = typeof import("./viewer");
let viewerModule: Promise<ViewerModule> | null = null;
/** three.js loads only once a model is dropped. */
const loadViewerModule = () => (viewerModule ??= import("./viewer").catch((error: unknown) => { viewerModule = null; throw error; }));

/** The other single-purpose converter pages, for linking between them. */
const CONVERTER_LINKS: readonly { href: string; label: string }[] = [
  { href: "/fbx-to-glb", label: "FBX to GLB" },
  { href: "/obj-to-glb", label: "OBJ to GLB" },
  { href: "/gltf-to-glb", label: "glTF to GLB" },
  { href: "/glb-to-usdz", label: "GLB to USDZ" },
  { href: "/stl-to-glb", label: "STL to GLB" },
  { href: "/glb-to-stl", label: "GLB to STL" },
  { href: "/glb-to-obj", label: "GLB to OBJ" },
  { href: "/3d-model-converter", label: "3D Model Converter" },
];

const UNIT_NAMES: Record<string, string> = { "0.01": "centimeters", "0.001": "millimeters", "0.0254": "inches", "1": "meters" };
const FORMAT_NOTES: Record<ExportFormat, string> = { stl: "STL for printing", obj: "OBJ with materials", usdz: "USDZ for iPhone AR" };

/** Why the model starts at the size it does, shown under the units menu; worded as a suggestion once another unit is picked. */
function unitNote(model: LoadedModel, target: ModelTarget, current: number, task?: ModelTaskId): string | null {
  const known = model.metersPerUnit, scale = defaultScale(known, model.kind, task), kept = current === scale;
  const unit = known ? UNIT_NAMES[String(known)] : undefined;
  const label = model.kind === "fbx" ? "FBX" : "glTF model";
  const unknown = `${model.kind.toUpperCase()} files do not record their units.`;
  if (target === "stl") {
    if (!known) return `${unknown} Slicers read millimeters; pick the model's unit if it prints at the wrong size.`;
    if (known === 0.001) return "Already in millimeters, the unit slicers read.";
    if (scale !== 1 && unit) return `This ${label} is in ${unit}, and slicers read STL in millimeters, so ${kept ? `it is scaled × ${scale}` : `× ${scale} is suggested`}.`;
    return `This ${label} uses its own unit. Slicers read millimeters; pick another size if it prints wrong.`;
  }
  if (model.kind === "stl" && task === "stl-to-glb") return `${unknown} Most are in millimeters, so ${kept ? "this one is scaled to meters for glTF. Pick another unit if it comes out the wrong size." : "Millimeters to meters is suggested."}`;
  if (known && scale !== 1 && unit) return `This ${label} is in ${unit}, so ${kept ? `it is scaled to meters${target === "glb" ? ", the unit glTF uses" : target === "usdz" ? ", the unit USDZ uses" : ""}` : `${UNIT_SCALES.find((option) => option.value === scale)?.label ?? "scaling to meters"} is suggested`}.`;
  if (!known) return `${unknown} 3D-printing models are usually in millimeters.`;
  return null;
}

/** A model's size after scaling, in the given unit. */
function scaledSize(size: [number, number, number] | null, scale: number, unit: string): string {
  return size ? `${formatSize([size[0] * scale, size[1] * scale, size[2] * scale], null)} ${unit}` : "—";
}

interface Converted { format: ExportFormat; blob: Blob; detail: string }

function StatsTable({ before, after, kind, bytes }: { before: ModelStats; after?: ModelStats; kind: ModelKind | null; bytes: [number, number?] }) {
  const rows: [string, (stats: ModelStats, unitsKind: ModelKind | null) => string][] = [
    ["Triangles", (s) => formatCount(s.triangles)],
    ["Vertices", (s) => formatCount(s.vertices)],
    ["Meshes", (s) => `${s.meshes}`],
    ["Materials", (s) => `${s.materials}`],
    ["Textures", (s) => (s.textures ? `${s.textures}${s.maxTexture ? ` · up to ${s.maxTexture} px` : ""}` : "None")],
    ["Animations", (s) => `${s.animations}`],
    ["Size", (s, unitsKind) => formatSize(s.size, unitsKind)],
  ];
  return (
    <table className="w-full text-sm">
      {after && <thead><tr className="text-left text-xs text-muted-foreground"><th className="pb-2 font-medium"><span className="sr-only">Property</span></th><th className="pb-2 font-medium">Original</th><th className="pb-2 font-medium">Optimized</th></tr></thead>}
      <tbody className="divide-y divide-border">
        {rows.map(([label, value]) => (
          <tr key={label}>
            <th scope="row" className="py-1.5 pr-3 text-left font-normal text-muted-foreground">{label}</th>
            <td className="py-1.5 pr-3 tabular-nums">{value(before, kind)}</td>
            {after && <td className={cn("py-1.5 tabular-nums", value(after, "glb") !== value(before, kind) && "font-semibold text-accent-text")}>{value(after, "glb")}</td>}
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

export default function ModelConverter({ task }: { task?: ModelTaskId }) {
  const { resolvedTheme } = useTheme();
  const taskInfo = task ? MODEL_TASKS[task] : null;
  const target: ModelTarget = taskInfo?.to ?? "glb";
  const [usdz, setUsdz] = useState<UsdzSettings>(USDZ_DEFAULTS);
  const [converted, setConverted] = useState<Converted | null>(null);
  const [look, setLook] = useState({ color: MESH_COLOR, smooth: true });
  const [vertexColors, setVertexColors] = useState(false);
  const [sameFrame, setSameFrame] = useState(true);
  const folderInput = useRef<HTMLInputElement>(null);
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
  const setScale = (scale: number) => { setSettingsState((current) => ({ ...current, scale })); setConverted(null); };

  // React has no prop for folder pickers.
  useEffect(() => { folderInput.current?.setAttribute("webkitdirectory", ""); }, []);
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
    setLoading(true); setLoadError(null); setResult(null); setConverted(null); job.cancel();
    try {
      const lib = await loadViewerModule();
      const next = await lib.loadFiles(all);
      lib.styleMesh(next, look.color, look.smooth);
      setVertexColors(lib.hasVertexColors(next));
      if (!viewer.current && container.current) viewer.current = new lib.Viewer(container.current);
      viewer.current?.setTheme(resolvedTheme === "dark");
      viewer.current?.show(next);
      lib.disposeModel(models.current.model);
      models.current.model = next;
      await replaceOptimized(null);
      setModel(next);
      setStats(lib.modelStats(next));
      // Start in the output's unit when the file's is known (or, for STL to GLB, assumed).
      setSettingsState((current) => ({ ...current, scale: defaultScale(next.metersPerUnit, next.kind, task) }));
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
    setFiles([]); setModel(null); setOptimized(null); setStats(null); setResult(null); setConverted(null); setLoadError(null); setClip(-1);
  };

  const show = (which: "original" | "optimized") => {
    const target = which === "optimized" ? optimized : model;
    if (!target || !viewer.current) return;
    viewer.current.show(target, sameFrame);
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
      // A new scale or pivot moves the model, so frame it again.
      const keep = settings.scale === 1 && !settings.pivot;
      setSameFrame(keep);
      viewer.current?.show(preview, keep);
      setShowing("optimized");
    } catch { setShowing("original"); }
  };

  const exportFormat = async (format: ExportFormat) => {
    const shown = showing === "optimized" && optimized ? optimized : model;
    if (!shown) return;
    setExporting(format);
    // The optimized GLB already carries the unit scale.
    try { downloadBlob(await (await loadViewerModule()).exportAs(shown, format, shown === optimized ? 1 : settings.scale, usdz), exportFileName(shown.name, format)); }
    catch { job.setError(`The model could not be saved as ${format.toUpperCase()}.`); }
    finally { setExporting(null); }
  };

  /** The page's own conversion, when it is not to GLB: shown as a result to download. */
  const convert = async (format: ExportFormat) => {
    if (!model || !stats) return;
    setConverted(null); job.setError("");
    setExporting(format);
    try {
      const blob = await (await loadViewerModule()).exportAs(model, format, settings.scale, usdz);
      const detail = format === "usdz" ? `${usdz.alignment === "vertical" ? "Wall" : "Floor"} placement · opens in AR Quick Look on iPhone and iPad`
        : format === "stl" ? `${formatCount(stats.triangles)} triangles · ${scaledSize(stats.size, settings.scale, "mm")}`
        : `${formatCount(stats.triangles)} triangles · ${stats.materials} ${stats.materials === 1 ? "material" : "materials"} · ${stats.textures} ${stats.textures === 1 ? "texture" : "textures"}`;
      setConverted({ format, blob, detail });
    } catch { job.setError(`The model could not be converted to ${format.toUpperCase()}.`); }
    finally { setExporting(null); }
  };

  /** A new color or shading changes what every output holds, so earlier results go. */
  const restyle = (patch: Partial<typeof look>) => {
    const next = { ...look, ...patch };
    setLook(next);
    if (!model) return;
    void loadViewerModule().then((lib) => lib.styleMesh(model, next.color, next.smooth));
    setResult(null); setConverted(null); job.cancel();
    if (optimized) { void replaceOptimized(null); if (showing === "optimized") viewer.current?.show(model, true); setShowing("original"); }
  };

  const note = model ? unitNote(model, target, settings.scale, task) : null;
  const unitsField = <SelectField label="Units" value={settings.scale} onChange={(value) => setScale(Number(value))} options={unitOptions(target)} hint={note ?? undefined} />;
  const meshOptions = model?.kind === "stl" && target !== "stl";
  const outName = model ? `${model.name}${model.kind === "glb" ? "-optimized" : ""}.glb` : "model.glb";
  const alsoFormats = (["stl", "obj", "usdz"] as const).filter((format) => format !== target);
  const compat = webOnly(settings);
  const busy = job.busy || preparing;

  return (
    <div className="grid gap-4">
      <DropZone
        accept={ACCEPT}
        compact={files.length > 0}
        disabled={busy || loading}
        onFiles={(incoming) => void open(incoming)}
        onDropTransfer={async (transfer) => { const items = await droppedFiles(transfer); await open(items.map((item) => item.file)); }}
        title={taskInfo?.title ?? "Drop a 3D model to view and convert it"}
        hint={files.length ? "Drop missing textures or another model" : taskInfo?.hint ?? "GLB, glTF, FBX, OBJ, STL or PLY · add textures, .bin and .mtl files with it"}
        icon={target === "usdz" ? <Smartphone aria-hidden /> : target === "stl" ? <Printer aria-hidden /> : <Box aria-hidden />}
        buttonLabel="Choose files"
        actions={<>
          <button type="button" className={buttonClass("secondary", "md")} disabled={busy || loading} onClick={() => folderInput.current?.click()}><FolderOpen className="h-4 w-4" aria-hidden />Choose folder</button>
          <input ref={folderInput} type="file" multiple className="sr-only" tabIndex={-1} aria-label="Model folder" onChange={(event) => { void open(Array.from(event.target.files ?? [])); event.target.value = ""; }} />
        </>}
        footer={<span className="text-muted-foreground">{taskInfo?.footer ?? "Everything stays on your device, including textures."}</span>}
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
              </div>
            </Panel>
          )}

          {meshOptions && (
            <Panel title="Color and shading">
              <div className="grid gap-4">
                {vertexColors
                  ? <p className="text-xs text-muted-foreground">This STL has its own colors, which are kept.</p>
                  : <ColorField label="Color" value={look.color} disabled={!!exporting || busy} onChange={(color) => restyle({ color })} />}
                <SwitchField label="Smooth shading" hint="Rounds curved surfaces and keeps edges sharper than 40° crisp. STL files store flat faces only." checked={look.smooth} disabled={!!exporting || busy} onChange={(smooth) => restyle({ smooth })} />
              </div>
            </Panel>
          )}

          {model && target === "stl" && stats && (
            <Panel title="STL for 3D printing">
              <div className="grid gap-4">
                {unitsField}
                <p className="text-sm"><span className="text-muted-foreground">Printed size</span> <strong className="font-semibold tabular-nums">{scaledSize(stats.size, settings.scale, "mm")}</strong></p>
                <p className="text-xs text-muted-foreground">STL keeps only the shape: colors, textures{model.animations.length ? ", animation" : ""} and materials are left out.{model.animations.length ? " The model is saved in its rest pose." : ""}</p>
                <button type="button" className={buttonClass("primary", "lg", "w-full")} disabled={!!exporting || loading} onClick={() => void convert("stl")}>
                  <Printer className="h-4 w-4" aria-hidden />{exporting === "stl" ? "Converting…" : "Convert to STL"}
                </button>
              </div>
            </Panel>
          )}

          {model && target === "obj" && (
            <Panel title="OBJ with materials">
              <div className="grid gap-4">
                {unitsField}
                <p className="text-xs text-muted-foreground">One ZIP with the .obj, its .mtl{stats?.textures ? " and a textures folder of PNGs" : ""}. Material colors, roughness and metalness carry over, along with color, normal and emission textures.{model.animations.length ? " OBJ stores still meshes, so the animation is left out and the model is saved in its rest pose." : ""}</p>
                <button type="button" className={buttonClass("primary", "lg", "w-full")} disabled={!!exporting || loading} onClick={() => void convert("obj")}>
                  <FileArchive className="h-4 w-4" aria-hidden />{exporting === "obj" ? "Converting…" : "Convert to OBJ"}
                </button>
              </div>
            </Panel>
          )}

          {model && target === "usdz" && (
            <Panel title="USDZ for AR Quick Look">
              <div className="grid gap-4">
                <PresetPicker label="Place on" value={usdz.alignment} onChange={(alignment) => { if (alignment) { setUsdz((current) => ({ ...current, alignment })); setConverted(null); } }} className="sm:!grid-cols-2" options={[
                  { value: "horizontal", label: "Floor or table", hint: "Furniture, props, characters" },
                  { value: "vertical", label: "Wall", hint: "Paintings, signs, shelves" },
                ]} />
                <div className="grid grid-cols-2 gap-3">
                  <SelectField label="Largest texture" value={usdz.textureSize} onChange={(value) => { setUsdz((current) => ({ ...current, textureSize: Number(value) as UsdzSettings["textureSize"] })); setConverted(null); }} options={([1024, 2048, 4096] as const).map((size) => ({ value: size, label: `${size} px` }))} />
                  {unitsField}
                </div>
                {model.animations.length > 0 && <SwitchField label="Play the animation" hint="Quick Look loops the first animation. Animations that move whole parts work; skinned character animation is not converted yet." checked={usdz.animation} onChange={(animation) => { setUsdz((current) => ({ ...current, animation })); setConverted(null); }} />}
                <p className="text-xs text-muted-foreground">AR shows models at their real size, so check the units: a 2-meter statue should read about 2 m above.</p>
                <button type="button" className={buttonClass("primary", "lg", "w-full")} disabled={!!exporting || loading} onClick={() => void convert("usdz")}>
                  <Smartphone className="h-4 w-4" aria-hidden />{exporting === "usdz" ? "Converting…" : "Convert to USDZ"}
                </button>
              </div>
            </Panel>
          )}

          {model && target === "glb" && (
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
                {unitsField}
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
                  {alsoFormats.map((format) => (
                    <button key={format} type="button" className={buttonClass("secondary", "sm")} disabled={!!exporting} onClick={() => void exportFormat(format)}>
                      <Download className="h-3.5 w-3.5" aria-hidden />{exporting === format ? "Saving…" : format.toUpperCase()}
                    </button>
                  ))}
                  <span className="text-[11px] text-muted-foreground">{alsoFormats.map((format) => FORMAT_NOTES[format]).join(" · ")}</span>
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
      {converted && model && (
        <ResultList
          title={`${converted.format.toUpperCase()} ready`}
          compare={false}
          items={[{
            id: converted.format, name: exportFileName(model.name, converted.format), before: model.bytes, after: converted.blob.size,
            detail: converted.detail,
            onDownload: () => downloadBlob(converted.blob, exportFileName(model.name, converted.format)),
          }]}
        />
      )}
      <nav aria-label="Other 3D converters" className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span>More 3D converters:</span>
        {CONVERTER_LINKS.filter((link) => link.href !== `/${task ?? "3d-model-converter"}`).map((link) => (
          <Link key={link.href} href={link.href} className="rounded-full border-2 border-border bg-surface-elevated px-3 py-1 font-semibold text-foreground hover:border-border-strong">{link.label}</Link>
        ))}
      </nav>
    </div>
  );
}
