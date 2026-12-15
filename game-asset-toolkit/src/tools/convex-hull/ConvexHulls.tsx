"use client";

import { useEffect, useRef, useState } from "react";
import { Box, Download, FolderOpen, RotateCcw } from "lucide-react";
import { DropZone } from "@/components/tool/DropZone";
import { buttonClass } from "@/components/tool/buttons";
import { formatBytes } from "@/lib/format";
import { useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";
import { downloadBlob } from "@/tools/local-files/download";
import { ErrorNote, FileBar, JobProgressBar, Panel, SelectField } from "@/tools/game-kit/ui";
import { useWorkerJob } from "@/tools/game-kit/useWorkerJob";
import { droppedFiles } from "@/tools/image-compressor/input";
import { Slider } from "@/tools/palette-reducer/views";
import { ACCEPT, MODEL_LIMITS } from "@/tools/3d-converter/model";
import type { LoadedModel, Viewer } from "@/tools/3d-converter/viewer";
import { godotName } from "@/tools/collision/exports";
import { HULL_DEFAULTS, MAX_POINTS_LIMIT, hullTotals, type HullMode, type HullSettings } from "./hulls";
import { HULL_EXPORT_DEFAULTS, godotScene, godotSnippet, hullsJson, hullsObj, unityHullsClass, unityScript, unitySnippet, webSnippet, type HullBody, type HullExportSettings, type HullModel, type HullTarget } from "./exports";
import type { HullRequest, HullResult } from "./hull.worker";
import type { MeshData, ModelLook } from "./scene";

/** Which page this is, which picks the export target to start with. */
export type HullPageMode = "auto" | "unity" | "godot";

type Libraries = [typeof import("@/tools/3d-converter/viewer"), typeof import("./scene")];
let libraries: Promise<Libraries> | null = null;
const loadLibraries = () => (libraries ??= Promise.all([import("@/tools/3d-converter/viewer"), import("./scene")]).catch((error: unknown) => { libraries = null; throw error; }));

const workerFactory = () => new Worker(new URL("./hull.worker.ts", import.meta.url), { type: "module" });

const MODES: { value: HullMode; label: string }[] = [{ value: "decompose", label: "Several convex hulls (V-HACD)" }, { value: "single", label: "One convex hull" }];
const CONCAVITY = [0.0025, 0.005, 0.01, 0.02, 0.04, 0.08];
const RESOLUTIONS = [{ value: 32, label: "Fast (32 voxels)" }, { value: 64, label: "Balanced (64 voxels)" }, { value: 128, label: "Fine (128 voxels, slower)" }];
const TARGETS: { value: HullTarget; label: string }[] = [
  { value: "godot", label: "Godot 4 (scene)" },
  { value: "unity", label: "Unity (C# component)" },
  { value: "json", label: "Rapier · cannon-es · web (JSON)" },
  { value: "obj", label: "OBJ (one object per hull)" },
];
const LOOKS: { value: ModelLook; label: string }[] = [{ value: "ghost", label: "Hulls and model" }, { value: "hidden", label: "Hulls" }, { value: "solid", label: "Model" }];
const percent = (value: number) => `${(value * 100).toFixed(value < 0.1 ? 1 : 0)}%`;

export default function ConvexHulls({ mode = "auto" }: { mode?: HullPageMode }) {
  const { resolvedTheme } = useTheme();
  const dark = resolvedTheme === "dark";
  const [files, setFiles] = useState<File[]>([]);
  const [model, setModel] = useState<LoadedModel | null>(null);
  const [mesh, setMesh] = useState<MeshData | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [settings, setSettings] = useState<HullSettings>(HULL_DEFAULTS);
  const [result, setResult] = useState<HullResult | null>(null);
  const [look, setLook] = useState<ModelLook>("ghost");
  const [target, setTarget] = useState<HullTarget>(mode === "unity" ? "unity" : "godot");
  const [exportSettings, setExportSettings] = useState<HullExportSettings>(HULL_EXPORT_DEFAULTS);
  const viewer = useRef<Viewer | null>(null);
  const container = useRef<HTMLDivElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const held = useRef<LoadedModel | null>(null);
  const job = useWorkerJob<HullRequest, HullResult>(workerFactory, "The hulls couldn’t be computed. Reload the page and retry.");
  const { run: runJob, cancel: cancelJob } = job;

  useEffect(() => () => {
    viewer.current?.dispose();
    const model = held.current;
    if (model) void loadLibraries().then(([viewerLib]) => viewerLib.disposeModel(model));
  }, []);

  const open = async (dropped: File[]) => {
    if (!dropped.length) return;
    const all = [...files, ...dropped].slice(0, MODEL_LIMITS.files);
    setFiles(all);
    setLoading(true); setLoadError(null); setResult(null); cancelJob();
    try {
      const [viewerLib, sceneLib] = await loadLibraries();
      const next = await viewerLib.loadFiles(all);
      const data = sceneLib.collectTriangles(next);
      if (!data.triangles) throw new Error("This model has no triangles to wrap. Lines and point clouds can’t become collision hulls.");
      if (!viewer.current && container.current) viewer.current = new viewerLib.Viewer(container.current);
      viewer.current?.setTheme(dark);
      viewer.current?.setOverlay(null);
      viewer.current?.show(next);
      sceneLib.setModelLook(next, look);
      viewerLib.disposeModel(held.current);
      held.current = next;
      setModel(next);
      setMesh(data);
      // FBX files often store centimeters; Unity and Godot import them as meters.
      setExportSettings((current) => ({ ...current, scale: next.kind === "fbx" && next.metersPerUnit ? next.metersPerUnit : 1 }));
    } catch (problem) {
      setLoadError(problem instanceof Error ? problem.message : "This model could not be opened.");
    } finally { setLoading(false); }
  };

  const reset = () => {
    cancelJob();
    const old = held.current;
    held.current = null;
    if (old) void loadLibraries().then(([viewerLib]) => viewerLib.disposeModel(old));
    viewer.current?.dispose();
    viewer.current = null;
    setFiles([]); setModel(null); setMesh(null); setResult(null); setLoadError(null);
  };

  // Recompute whenever the mesh or the settings change, after a short pause for sliders.
  const settingsKey = JSON.stringify(settings);
  useEffect(() => {
    if (!mesh) return;
    let live = true;
    const timer = setTimeout(async () => {
      const next = await runJob({ positions: mesh.positions, indices: mesh.indices, settings }, "Computing hulls");
      if (live && next) setResult(next);
    }, 200);
    return () => { live = false; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- settingsKey stands for settings
  }, [mesh, settingsKey, runJob]);

  // Draw the hulls over the model, in the theme's colors.
  useEffect(() => {
    let live = true;
    void loadLibraries().then(([, sceneLib]) => {
      if (!live || !viewer.current) return;
      viewer.current.setTheme(dark);
      viewer.current.setOverlay(result && look !== "solid" ? sceneLib.hullOverlay(result, dark) : null);
      if (held.current) sceneLib.setModelLook(held.current, result ? look : "solid");
    });
    return () => { live = false; };
  }, [result, look, dark]);

  const update = <K extends keyof HullSettings>(key: K, value: HullSettings[K]) => setSettings((current) => ({ ...current, [key]: value }));
  const setExport = <K extends keyof HullExportSettings>(key: K, value: HullExportSettings[K]) => setExportSettings((current) => ({ ...current, [key]: value }));

  const hullModel: HullModel | null = model && mesh && result ? { name: model.name, fileName: `${model.name}.${model.kind}`, set: result, size: mesh.size } : null;
  const totals = result ? hullTotals(result) : null;
  const most = result ? Math.max(...result.hulls.map((hull) => hull.points.length / 3)) : 0;
  const bodyChoices: { value: HullBody; label: string }[] = target === "godot"
    ? [{ value: "dynamic", label: "RigidBody3D (falls and tumbles)" }, { value: "static", label: "StaticBody3D (walls, props)" }, { value: "kinematic", label: "CharacterBody3D (moved by code)" }, { value: "sensor", label: "Area3D (detects overlaps)" }]
    : [{ value: "dynamic", label: "Solid colliders" }, { value: "sensor", label: "Triggers (isTrigger)" }];
  const body = bodyChoices.some((choice) => choice.value === exportSettings.body) ? exportSettings.body : "dynamic";
  const exportWith: HullExportSettings = { ...exportSettings, body };
  const fileName = !hullModel ? "" : target === "godot" ? `${godotName(hullModel.name)}.tscn` : target === "unity" ? `${unityHullsClass(hullModel.name)}.cs` : target === "json" ? `${hullModel.name}-hulls.json` : `${hullModel.name}-hulls.obj`;
  const download = () => {
    if (!hullModel) return;
    const text = target === "godot" ? godotScene(hullModel, exportWith) : target === "unity" ? unityScript(hullModel, exportWith) : target === "json" ? hullsJson(hullModel, exportWith) : hullsObj(hullModel, exportWith);
    downloadBlob(new Blob([text], { type: target === "json" ? "application/json" : "text/plain" }), fileName);
  };
  const snippet = !hullModel ? "" : target === "godot" ? godotSnippet(hullModel) : target === "unity" ? unitySnippet(hullModel) : target === "json" ? webSnippet(fileName) : `# ${fileName}: Blender, Maya and other editors open it with one object per hull.`;
  const scaleOptions = [...new Set([1, 0.01, 100, exportSettings.scale])].map((value) => ({ value, label: value === 1 ? "1 (the file’s units)" : value === 0.01 ? "0.01 (centimeters to meters)" : value === 100 ? "100 (meters to centimeters)" : String(value) }));
  const title = mode === "unity" ? "Drop a model to make convex Mesh Colliders for Unity" : mode === "godot" ? "Drop a model to make Godot convex collision shapes" : "Drop a 3D model to wrap it in convex collision hulls";

  return (
    <div className="grid gap-4">
      <DropZone
        accept={ACCEPT}
        compact={files.length > 0}
        disabled={loading}
        onFiles={(incoming) => void open(incoming)}
        onDropTransfer={async (transfer) => { const items = await droppedFiles(transfer); await open(items.map((item) => item.file)); }}
        title={files.length ? "Drop another model" : title}
        hint={files.length ? "GLB, glTF, FBX, OBJ, STL or PLY" : "GLB, glTF, FBX, OBJ, STL or PLY · add the .bin with a .gltf"}
        icon={<Box aria-hidden />}
        buttonLabel="Choose files"
        actions={<>
          <button type="button" className={buttonClass("secondary", "md")} disabled={loading} onClick={() => folderInput.current?.click()}><FolderOpen className="h-4 w-4" aria-hidden />Choose folder</button>
          <input ref={folderInput} type="file" multiple className="sr-only" tabIndex={-1} aria-label="Model folder" onChange={(event) => { void open(Array.from(event.target.files ?? [])); event.target.value = ""; }} />
        </>}
        footer={<span className="text-muted-foreground">Everything runs on your device. Nothing is uploaded.</span>}
      />
      {files.length > 0 && <FileBar name={model ? `${model.name}.${model.kind}` : files[0].name} detail={`${mesh ? `${mesh.triangles.toLocaleString("en-US")} triangles · ` : ""}${formatBytes(files.reduce((sum, item) => sum + item.size, 0))}`} busy={loading} onRemove={reset} />}
      {loadError && <ErrorNote>{loadError}</ErrorNote>}
      {job.busy && <JobProgressBar progress={job.progress} onCancel={cancelJob} />}
      {job.error && <ErrorNote>{job.error}</ErrorNote>}

      <div className={cn("grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_360px]", !files.length && "hidden")}>
        <div className="grid min-w-0 gap-5">
          <Panel title="Preview" bodyClassName="p-0" actions={model && (
            <button type="button" aria-label="Reset view" title="Reset view" onClick={() => viewer.current?.resetView()} className="flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-hover hover:text-foreground"><RotateCcw className="h-4 w-4" aria-hidden /></button>
          )}>
            <div className="relative h-[min(62vh,520px)] bg-[radial-gradient(circle_at_50%_35%,var(--surface-elevated),var(--muted))]">
              <div ref={container} className="absolute inset-0" role="img" aria-label={model ? `3D preview of ${model.name}${result ? ` with ${result.hulls.length} convex ${result.hulls.length === 1 ? "hull" : "hulls"}` : ""}. Drag to orbit, scroll to zoom.` : "3D preview"} />
              {(loading || !model) && <p className="absolute inset-0 flex items-center justify-center text-sm text-muted-foreground">{loading ? "Opening the model…" : loadError ? "Nothing to show yet" : "Drop a model to preview it"}</p>}
            </div>
            {model && (
              <div className="grid gap-3 border-t-2 border-dashed border-border px-4 py-3">
                <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="Show">
                  {LOOKS.map((choice) => (
                    <button key={choice.value} type="button" role="radio" aria-checked={look === choice.value} onClick={() => setLook(choice.value)} className={cn("h-8 rounded-full border-2 px-3 text-xs font-semibold", look === choice.value ? "border-pop-ink bg-accent text-accent-foreground" : "border-border bg-surface-elevated")}>{choice.label}</button>
                  ))}
                </div>
                {result && totals ? (
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-4" aria-label="Hull statistics">
                    <div><dt className="text-xs text-muted-foreground">Hulls</dt><dd className="font-semibold tabular-nums">{result.hulls.length}{result.parts > result.hulls.length ? <span className="font-normal text-muted-foreground"> (merged from {result.parts})</span> : null}</dd></div>
                    <div><dt className="text-xs text-muted-foreground">Points</dt><dd className="font-semibold tabular-nums">{totals.points} <span className="font-normal text-muted-foreground">(≤ {most} each)</span></dd></div>
                    <div><dt className="text-xs text-muted-foreground" title="Share of the model’s surface inside a hull or within 1% of its size from one">Surface covered</dt><dd className="font-semibold tabular-nums">{percent(result.fit)}</dd></div>
                    <div><dt className="text-xs text-muted-foreground" title="Hull volume outside the model, as a share of the model’s volume">Extra volume</dt><dd className="font-semibold tabular-nums">{result.excess === null ? <span className="font-normal text-muted-foreground">open mesh</span> : percent(result.excess)}</dd></div>
                  </dl>
                ) : <p className="text-sm text-muted-foreground">{job.busy ? "Computing hulls…" : "…"}</p>}
                {result && (
                  <p className="text-xs text-muted-foreground">
                    {result.cut > 0 && mesh ? `Capping points trims hulls by up to ${percent(result.cut / mesh.size)} of the model’s size, inward, so nothing floats above the surface. ` : "No hull needed trimming to fit the point limit. "}
                    Computed in {result.ms < 1000 ? `${Math.max(1, Math.round(result.ms))} ms` : `${(result.ms / 1000).toFixed(1)} s`}.
                  </p>
                )}
                {result && result.excess === null && <p className="text-xs text-muted-foreground">The mesh has holes or no thickness, so its inside can’t be measured; hulls fill whatever the open surface encloses.</p>}
                {result && settings.mode === "single" && result.excess !== null && result.excess > 0.25 && (
                  <p className="rounded-xl bg-muted px-3 py-2 text-sm" role="note">One hull adds {percent(result.excess)} extra volume here, filling every dent. <button type="button" className="font-medium text-accent-text underline underline-offset-2" onClick={() => update("mode", "decompose")}>Use several hulls</button> to follow the shape.</p>
                )}
                {result && settings.mode === "decompose" && result.fit < 0.95 && (
                  <p className="rounded-xl bg-muted px-3 py-2 text-sm" role="note">Some of the surface sits outside the hulls. Allow more points per hull, or more hulls, to follow it closely.</p>
                )}
              </div>
            )}
          </Panel>
        </div>

        <div className="grid min-w-0 gap-5">
          <Panel title="Hulls">
            <div className="grid gap-4">
              <SelectField<HullMode> label="Shape" value={settings.mode} onChange={(value) => update("mode", value)} options={MODES} hint={settings.mode === "decompose" ? "Concave models are split into convex parts, so dents and holes stay open." : "One hull wraps everything, like shrink wrap. Cheapest, but fills dents."} />
              {settings.mode === "decompose" && (
                <>
                  <Slider id="hull-max" label="Hull limit" value={settings.maxHulls} min={1} max={64} step={1} format={(value) => `${value} ${value === 1 ? "hull" : "hulls"}`} onChange={(value) => update("maxHulls", value)} hint="At most this many. Fewer are cheaper for the physics engine." />
                  <Slider id="hull-concavity" label="Detail" value={CONCAVITY.length - 1 - Math.max(0, CONCAVITY.indexOf(settings.concavity))} min={0} max={CONCAVITY.length - 1} step={1} format={(index) => `Dents over ${(CONCAVITY[CONCAVITY.length - 1 - index] * 100).toFixed(2).replace(/\.?0+$/, "")}%`} onChange={(index) => update("concavity", CONCAVITY[CONCAVITY.length - 1 - index])} hint="Splitting stops once every dent is shallower than this share of the model’s size." />
                  <SelectField label="Voxel resolution" value={settings.resolution} onChange={(value) => update("resolution", value)} options={RESOLUTIONS} />
                </>
              )}
              <Slider id="hull-points" label="Points per hull" value={settings.maxPoints} min={8} max={MAX_POINTS_LIMIT} step={4} format={(value) => `up to ${value}`} onChange={(value) => update("maxPoints", value)} hint="Unity’s convex Mesh Collider takes up to 255 triangles, which 128 points always fit. Fewer points collide faster." />
            </div>
          </Panel>
          <Panel title="Export">
            <div className="grid gap-4">
              <SelectField<HullTarget> label="Engine" value={target} onChange={setTarget} options={TARGETS} />
              {(target === "godot" || target === "unity") && <SelectField<HullBody> label="Body" value={body} onChange={(value) => setExport("body", value)} options={bodyChoices} />}
              <SelectField label="Scale" value={exportSettings.scale} onChange={(value) => setExport("scale", value)} options={scaleOptions} hint={model?.kind === "fbx" ? "FBX files often store centimeters, which Unity and Godot import as meters." : "Coordinates are the model’s own, Y up."} />
              <div>
                <button type="button" className={buttonClass("primary", "lg", "w-full")} disabled={!hullModel || job.busy} onClick={download}>
                  <Download className="h-4 w-4" aria-hidden />
                  {hullModel ? `Download ${fileName}` : "Download"}
                </button>
              </div>
              {snippet && <pre className={cn("overflow-x-auto rounded-xl bg-muted p-3 text-[12px] leading-relaxed", target !== "json" && "whitespace-pre-wrap")} aria-label="How to use it"><code>{snippet}</code></pre>}
            </div>
          </Panel>
        </div>
      </div>
    </div>
  );
}
