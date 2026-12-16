"use client";

import { useEffect, useRef, useState } from "react";
import { Download, LoaderCircle } from "lucide-react";
import { buttonClass } from "@/components/tool/buttons";
import { formatBytes } from "@/lib/format";
import { useTheme } from "@/lib/theme";
import { createZip, downloadBlob } from "@/tools/local-files/download";
import { ErrorNote, JobProgressBar, SelectField, SwitchField } from "@/tools/game-kit/ui";
import type { Viewer } from "@/tools/3d-converter/viewer";
import type { Converted, UnityConverter } from "./unity-convert";
import { extensionOf, safePath, type PackageAsset } from "./unitypackage";
import type { UnitypackageRequest, UnitypackageResult } from "./unitypackage.worker";

type Libraries = [typeof import("@/tools/3d-converter/viewer"), typeof import("./unity-convert")];
let libraries: Promise<Libraries> | null = null;
const loadLibraries = () => (libraries ??= Promise.all([import("@/tools/3d-converter/viewer"), import("./unity-convert")]).catch((error: unknown) => { libraries = null; throw error; }));

const CONVERTIBLE_MODELS = new Set(["fbx", "obj", "gltf", "glb", "stl", "ply"]);

/** Whether an asset can become a GLB: a model, a prefab or a scene. */
export function convertible(asset: PackageAsset): "model" | "prefab" | null {
  const ext = extensionOf(asset.name);
  if (!asset.data || asset.folder) return null;
  if (CONVERTIBLE_MODELS.has(ext)) return "model";
  if (ext === "prefab" || ext === "unity") return "prefab";
  return null;
}

/** Decodes TGA, PSD and TIFF in the package worker. */
function workerDecoder(factory: () => Worker) {
  return async (blob: Blob, name: string): Promise<ImageBitmap | null> => {
    const worker = factory();
    try {
      const result = await new Promise<UnitypackageResult | null>((resolve) => {
        worker.onmessage = (event: MessageEvent<{ kind: string; result?: UnitypackageResult }>) => { if (event.data.kind === "result") resolve(event.data.result ?? null); else if (event.data.kind === "error") resolve(null); };
        worker.onerror = () => resolve(null);
        worker.postMessage({ mode: "image", blob, name } satisfies UnitypackageRequest);
      });
      return result?.mode === "image" ? result.bitmap : null;
    } finally { worker.terminate(); }
  };
}

/** One converter per package, so materials, textures and models are read once. */
export function useConverter(assets: readonly PackageAsset[] | null, factory: () => Worker, lod0Only: boolean) {
  const [converter, setConverter] = useState<UnityConverter | null>(null);
  useEffect(() => {
    if (!assets) return;
    let live = true, made: UnityConverter | null = null;
    void loadLibraries().then(([, lib]) => {
      if (!live) return;
      made = new lib.UnityConverter(assets, workerDecoder(factory), { lod0Only });
      setConverter(made);
    });
    return () => { live = false; made?.dispose(); setConverter(null); };
  }, [assets, factory, lod0Only]);
  return converter;
}

export const glbName = (asset: PackageAsset) => `${asset.name.replace(/\.[^.]+$/, "")}.glb`;

async function convert(converter: UnityConverter, asset: PackageAsset): Promise<Converted> {
  return convertible(asset) === "model" ? converter.convertModel(asset) : converter.convertPrefab(asset);
}

/** A model, prefab or scene converted with Unity's materials, shown in 3D and offered as a GLB. */
export function GlbPreview({ asset, converter }: { asset: PackageAsset; converter: UnityConverter | null }) {
  const container = useRef<HTMLDivElement>(null);
  const viewer = useRef<Viewer | null>(null);
  const [state, setState] = useState<{ status: "loading" | "ready" | "error"; message?: string; converted?: Converted }>({ status: "loading" });
  const [clip, setClip] = useState(-1);
  const [saving, setSaving] = useState(false);
  const { resolvedTheme } = useTheme();
  const dark = resolvedTheme === "dark";
  const darkRef = useRef(dark);
  darkRef.current = dark;

  useEffect(() => {
    if (!converter) return;
    let live = true;
    setState({ status: "loading" }); setClip(-1);
    void (async () => {
      try {
        const [lib] = await loadLibraries();
        const converted = await convert(converter, asset);
        if (!live || !container.current) return;
        viewer.current ??= new lib.Viewer(container.current);
        viewer.current.setTheme(darkRef.current);
        viewer.current.show(lib.asLoadedModel(converted.root, asset.name, converted.animations));
        setState({ status: "ready", converted });
      } catch (error) {
        if (live) setState({ status: "error", message: error instanceof Error ? error.message : "This couldn’t be converted." });
      }
    })();
    return () => { live = false; };
  }, [asset, converter]);

  useEffect(() => () => { viewer.current?.dispose(); viewer.current = null; }, []);
  useEffect(() => { viewer.current?.setTheme(dark); }, [dark, state.status]);
  useEffect(() => { viewer.current?.play(clip); }, [clip]);

  const download = async () => {
    if (!state.converted) return;
    setSaving(true);
    try {
      const [, lib] = await loadLibraries();
      const bytes = await lib.exportGlb(state.converted);
      downloadBlob(new Blob([bytes as BlobPart], { type: "model/gltf-binary" }), glbName(asset));
    } finally { setSaving(false); }
  };

  const converted = state.converted;
  const clips = converted?.animations ?? [];
  return (
    <div className="grid gap-2">
      <div className="relative h-[300px] overflow-hidden rounded-xl border-2 border-border bg-muted/40 sm:h-[340px]">
        <div ref={container} className="absolute inset-0" aria-label={`3D preview of ${asset.name} with its Unity materials`} role="img" />
        {state.status === "loading" && <span className="absolute inset-0 flex items-center justify-center gap-2 text-sm text-muted-foreground"><LoaderCircle className="h-4 w-4 animate-spin" aria-hidden />Converting with Unity’s materials</span>}
      </div>
      {state.status === "error" && <ErrorNote>{state.message}</ErrorNote>}
      {converted && clips.length > 0 && <SelectField label="Animation" value={clip} onChange={setClip} options={[{ value: -1, label: "None (rest pose)" }, ...clips.map((item, index) => ({ value: index, label: item.name || `Clip ${index + 1}` }))]} />}
      {converted && (
        <>
          <p className="text-xs leading-relaxed text-muted-foreground" aria-label="Conversion summary">
            {converted.meshes} {converted.meshes === 1 ? "mesh" : "meshes"} · {converted.materials} {converted.materials === 1 ? "material" : "materials"} · in meters, Y up. Drag to orbit, scroll to zoom.
          </p>
          {converted.notes.length > 0 && <ul className="grid list-disc gap-1 pl-4 text-xs leading-relaxed text-muted-foreground" aria-label="Conversion notes">{converted.notes.map((note) => <li key={note}>{note}</li>)}</ul>}
          <button type="button" className={buttonClass("primary", "md", "w-full")} disabled={saving} onClick={() => void download()}><Download className="h-4 w-4" aria-hidden />Download {glbName(asset)}</button>
        </>
      )}
    </div>
  );
}

/** Converts the selected models, prefabs and scenes to GLB files in one ZIP, keeping their folders. */
export function GlbBatch({ assets, converter, stem, lod0Only, onLod0Only }: { assets: readonly PackageAsset[]; converter: UnityConverter | null; stem: string; lod0Only: boolean; onLod0Only: (value: boolean) => void }) {
  const [job, setJob] = useState<{ done: number; total: number; label: string; cancelled: boolean } | null>(null);
  const [result, setResult] = useState<{ text: string; failed: string[]; blob?: Blob; name?: string } | null>(null);
  const jobRef = useRef(job);
  jobRef.current = job;
  const models = assets.filter((asset) => convertible(asset) === "model").length;
  const prefabs = assets.length - models;

  const run = async () => {
    if (!converter || !assets.length) return;
    setResult(null);
    const state = { done: 0, total: assets.length, label: "", cancelled: false };
    setJob({ ...state });
    const [, lib] = await loadLibraries();
    const files: { name: string; blob: Blob }[] = [];
    const failed: string[] = [];
    for (const asset of assets) {
      if (jobRef.current?.cancelled) break;
      setJob((current) => current && { ...current, label: `Converting ${asset.name}` });
      try {
        const bytes = await lib.exportGlb(await convert(converter, asset));
        files.push({ name: safePath(asset.path.replace(/\.[^./]+$/, ".glb")), blob: new Blob([bytes as BlobPart], { type: "model/gltf-binary" }) });
      } catch { failed.push(asset.name); }
      setJob((current) => current && { ...current, done: current.done + 1 });
    }
    const cancelled = jobRef.current?.cancelled;
    setJob(null);
    if (cancelled || !files.length) { if (!cancelled) setResult({ text: "Nothing could be converted.", failed }); return; }
    const blob = await createZip(files);
    const name = `${stem}-glb.zip`;
    downloadBlob(blob, name);
    setResult({ text: `${name} · ${files.length} GLB ${files.length === 1 ? "file" : "files"} · ${formatBytes(blob.size)}`, failed, blob, name });
  };

  return (
    <div className="grid gap-3">
      <p className="text-sm">{assets.length ? `${models} ${models === 1 ? "model" : "models"} and ${prefabs} ${prefabs === 1 ? "prefab or scene" : "prefabs or scenes"} selected` : "Select models, prefabs or scenes to convert them."}</p>
      <SwitchField label="Most detailed LOD only" hint="Leaves out LOD1 and lower, which would otherwise overlap LOD0 in the GLB." checked={lod0Only} onChange={onLod0Only} disabled={!!job} />
      <button type="button" className={buttonClass("primary", "lg", "w-full")} disabled={!converter || !assets.length || !!job} onClick={() => void run()}><Download className="h-4 w-4" aria-hidden />Convert to GLB (ZIP)</button>
      {job && <JobProgressBar progress={{ value: job.total ? job.done / job.total : 0, label: job.label }} onCancel={() => setJob((current) => current && { ...current, cancelled: true })} />}
      {result && (
        <div className="grid gap-1 text-sm" role="status">
          <p className="flex flex-wrap items-center gap-x-2"><span>{result.text}</span>{result.blob && result.name && <button type="button" className="font-medium text-accent-text underline underline-offset-2" onClick={() => downloadBlob(result.blob!, result.name!)}>Download again</button>}</p>
          {result.failed.length > 0 && <p className="text-xs text-danger">Couldn’t convert: {result.failed.slice(0, 6).join(", ")}{result.failed.length > 6 ? ` and ${result.failed.length - 6} more` : ""}.</p>}
        </div>
      )}
      <p className="text-xs leading-relaxed text-muted-foreground">Each GLB carries Unity’s materials as glTF PBR, its textures, and for prefabs and scenes the full hierarchy, in meters with Y up, ready for Godot, Blender or three.js.</p>
    </div>
  );
}
