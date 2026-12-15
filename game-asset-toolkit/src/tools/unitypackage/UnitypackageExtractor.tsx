"use client";
/* eslint-disable @next/next/no-img-element -- local blob URLs, not optimizable assets */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Box, Boxes, ChevronRight, Clapperboard, Download, File as FileIcon, FileCode2, Film, Folder, FolderDown, FolderOpen, Image as ImageIcon, LoaderCircle, Map as MapIcon, Music, PackageOpen, Palette, Search, Type } from "lucide-react";
import { DropZone } from "@/components/tool/DropZone";
import { buttonClass } from "@/components/tool/buttons";
import { formatBytes } from "@/lib/format";
import { useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";
import { downloadBlob } from "@/tools/local-files/download";
import { ErrorNote, FileBar, JobProgressBar, Panel, SelectField, ShortcutHint, SwitchField, inputClass, useToolShortcuts } from "@/tools/game-kit/ui";
import { useWorkerJob } from "@/tools/game-kit/useWorkerJob";
import type { JobProgress } from "@/tools/game-kit/job";
import type { LoadedModel, Viewer } from "@/tools/3d-converter/viewer";
import { KIND_LABELS, KIND_ORDER, buildTree, countKinds, extensionOf, initialOpen, initialSelection, outputFiles, packageStem, plural, previewKind, safePath, usedBy, withDependencies, type AssetKind, type OutputFile, type PackageAsset, type TreeNode, type UnityPackage } from "./unitypackage";
import type { UnitypackageRequest, UnitypackageResult } from "./unitypackage.worker";
import { GlbBatch, GlbPreview, convertible, useConverter } from "./GlbConvert";
import type { UnityConverter } from "./unity-convert";

/** Which page this is: the main extractor, the ZIP page, or the 3D model page. */
export type UnitypackageMode = "auto" | "zip" | "models" | "glb";

const ACCEPT = ".unitypackage";
const workerFactory = () => new Worker(new URL("./unitypackage.worker.ts", import.meta.url), { type: "module" });
const ROW_PAGE = 400;

type ViewerModule = typeof import("@/tools/3d-converter/viewer");
let viewerModule: Promise<ViewerModule> | null = null;
const loadViewerModule = () => (viewerModule ??= import("@/tools/3d-converter/viewer").catch((error: unknown) => { viewerModule = null; throw error; }));

const KIND_ICONS: Record<AssetKind, typeof Box> = { model: Box, texture: ImageIcon, material: Palette, prefab: Boxes, audio: Music, animation: Clapperboard, scene: MapIcon, code: FileCode2, font: Type, video: Film, other: FileIcon };

interface DirectoryHandle {
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<DirectoryHandle>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<{ createWritable(): Promise<WritableStream<Uint8Array>> }>;
  name: string;
}
type DirectoryPicker = (options?: { mode?: "readwrite"; id?: string; startIn?: string }) => Promise<DirectoryHandle>;
const directoryPicker = (): DirectoryPicker | null => (typeof window !== "undefined" && typeof (window as unknown as { showDirectoryPicker?: DirectoryPicker }).showDirectoryPicker === "function" ? (window as unknown as { showDirectoryPicker: DirectoryPicker }).showDirectoryPicker.bind(window) : null);

/** Writes files into a folder the person picked, making subfolders as needed. */
async function writeToFolder(root: DirectoryHandle, files: readonly OutputFile[], signal: { cancelled: boolean }, onProgress: (value: number) => void): Promise<void> {
  const folders = new Map<string, Promise<DirectoryHandle>>([["", Promise.resolve(root)]]);
  const folder = (path: string): Promise<DirectoryHandle> => {
    const key = path.toLowerCase();
    let handle = folders.get(key);
    if (!handle) {
      const slash = path.lastIndexOf("/");
      handle = folder(slash < 0 ? "" : path.slice(0, slash)).then((parent) => parent.getDirectoryHandle(path.slice(slash + 1), { create: true }));
      folders.set(key, handle);
    }
    return handle;
  };
  const total = files.reduce((sum, file) => sum + file.blob.size, 0) || 1;
  const names = new Set<string>();
  let done = 0;
  for (const file of files) {
    if (signal.cancelled) throw new DOMException("Cancelled", "AbortError");
    const safe = safePath(file.path);
    let path = safe, n = 2;
    while (names.has(path.toLowerCase())) { const dot = safe.lastIndexOf("."); path = dot > safe.lastIndexOf("/") + 1 ? `${safe.slice(0, dot)} (${n})${safe.slice(dot)}` : `${safe} (${n})`; n++; }
    names.add(path.toLowerCase());
    const slash = path.lastIndexOf("/");
    const parent = await folder(slash < 0 ? "" : path.slice(0, slash));
    const handle = await parent.getFileHandle(path.slice(slash + 1), { create: true });
    const writable = await handle.createWritable();
    await (file.blob.stream() as ReadableStream<Uint8Array>).pipeTo(writable);
    done += file.blob.size;
    onProgress(done / total);
  }
}

function useObjectUrl(blob: Blob | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!blob) { setUrl(null); return; }
    const next = URL.createObjectURL(blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [blob]);
  return url;
}

function Frame({ children, checker }: { children: ReactNode; checker?: boolean }) {
  return <div className={cn("flex min-h-40 items-center justify-center overflow-hidden rounded-xl border-2 border-border p-2", checker ? "bg-[repeating-conic-gradient(var(--muted)_0_25%,transparent_0_50%)] bg-[length:16px_16px]" : "bg-muted/40")}>{children}</div>;
}

/** Small textures are scaled up by a whole number, so pixel art stays crisp and is big enough to see. */
function displayStyle(width: number, height: number): { width?: number; imageRendering?: "pixelated" } {
  const factor = Math.floor(256 / Math.max(width, height));
  return factor >= 2 ? { width: width * factor, imageRendering: "pixelated" } : {};
}

function Muted({ children }: { children: ReactNode }) {
  return <p className="text-sm leading-relaxed text-muted-foreground">{children}</p>;
}

function ImagePreview({ asset }: { asset: PackageAsset }) {
  const url = useObjectUrl(asset.data);
  const [size, setSize] = useState<[number, number] | null>(null);
  const [failed, setFailed] = useState(false);
  if (failed) return <Muted>The browser can’t decode this image. Download it to open it in an image editor.</Muted>;
  return (
    <div className="grid gap-1.5">
      <Frame checker>{url && <img src={url} alt={asset.name} className="max-h-80 max-w-full object-contain" style={size ? displayStyle(size[0], size[1]) : undefined} onLoad={(event) => setSize([event.currentTarget.naturalWidth, event.currentTarget.naturalHeight])} onError={() => setFailed(true)} />}</Frame>
      {size && <p className="text-xs text-muted-foreground">{size[0]} × {size[1]} px</p>}
    </div>
  );
}

function DecodedImagePreview({ asset }: { asset: PackageAsset }) {
  const decoder = useWorkerJob<UnitypackageRequest, UnitypackageResult>(workerFactory, "This image couldn’t be decoded.");
  const canvas = useRef<HTMLCanvasElement>(null);
  const [info, setInfo] = useState<{ width: number; height: number; note: string } | null>(null);
  const { run } = decoder;
  useEffect(() => {
    if (!asset.data) return;
    let live = true;
    void run({ mode: "image", blob: asset.data, name: asset.name }, "Decoding").then((result) => {
      if (!live || result?.mode !== "image" || !canvas.current) { if (result?.mode === "image") result.bitmap.close(); return; }
      const { bitmap, width, height, note } = result;
      canvas.current.width = width; canvas.current.height = height;
      canvas.current.getContext("2d")?.drawImage(bitmap, 0, 0);
      bitmap.close();
      setInfo({ width, height, note });
    });
    return () => { live = false; };
  }, [asset, run]);
  return (
    <div className="grid gap-1.5">
      {decoder.error ? <Muted>{decoder.error}</Muted> : (
        <Frame checker>
          {decoder.busy && <span className="flex items-center gap-2 text-sm text-muted-foreground"><LoaderCircle className="h-4 w-4 animate-spin" aria-hidden />Decoding</span>}
          <canvas ref={canvas} aria-label={`${asset.name}, decoded`} className={cn("max-h-80 max-w-full object-contain", !info && "hidden")} style={info ? displayStyle(info.width, info.height) : undefined} />
        </Frame>
      )}
      {info && <p className="text-xs text-muted-foreground">{info.width} × {info.height} px{extensionOf(asset.name).startsWith("ps") ? " · the flattened image Unity imports" : ""}</p>}
      {info?.note && <p className="text-xs text-muted-foreground">{info.note}</p>}
    </div>
  );
}

function MediaPreview({ asset, video }: { asset: PackageAsset; video?: boolean }) {
  const url = useObjectUrl(asset.data);
  const [failed, setFailed] = useState(false);
  if (failed) return <Muted>The browser can’t play this format. Download the file to play it elsewhere.</Muted>;
  if (!url) return null;
  return video
    ? <video src={url} controls className="max-h-80 w-full rounded-xl bg-black" onError={() => setFailed(true)} />
    : <audio src={url} controls className="w-full" onError={() => setFailed(true)} />;
}

function FontPreview({ asset }: { asset: PackageAsset }) {
  const [family, setFamily] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!asset.data) return;
    let face: FontFace | null = null, live = true;
    void asset.data.arrayBuffer().then(async (buffer) => {
      const name = `upk-${asset.id}`;
      face = new FontFace(name, buffer);
      await face.load();
      if (!live) return;
      document.fonts.add(face);
      setFamily(name);
    }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; if (face) document.fonts.delete(face); };
  }, [asset]);
  if (failed) return <Muted>This font couldn’t be loaded.</Muted>;
  if (!family) return <Muted>Loading the font…</Muted>;
  return (
    <div className="grid gap-2 rounded-xl border-2 border-border p-4" style={{ fontFamily: `"${family}"` }}>
      <p className="text-3xl leading-tight">The quick brown fox jumps over the lazy dog</p>
      <p className="text-lg">ABCDEFGHIJKLMNOPQRSTUVWXYZ abcdefghijklmnopqrstuvwxyz 0123456789 !?&amp;@</p>
    </div>
  );
}

const TEXT_LIMIT = 200_000;

function TextPreview({ blob, binary }: { blob: Blob; binary?: boolean }) {
  // Kept with the blob it came from, so switching files never shows the last one's text.
  const [loaded, setLoaded] = useState<{ blob: Blob; text: string | null } | null>(null);
  useEffect(() => {
    let live = true;
    void blob.slice(0, TEXT_LIMIT).text().then((value) => {
      if (live) setLoaded({ blob, text: value.slice(0, 8000).includes("\u0000") ? null : value });
    });
    return () => { live = false; };
  }, [blob]);
  if (binary) return <Muted>Unity saved this file in its binary format, so it can’t be shown as text. Unity reads it as is.</Muted>;
  if (!loaded || loaded.blob !== blob) return <Muted>Loading…</Muted>;
  const { text } = loaded;
  if (text === null) return <Muted>This is a binary file, so there’s no text to show.</Muted>;
  return (
    <div className="grid gap-1.5">
      <pre className="max-h-80 overflow-auto whitespace-pre rounded-xl bg-muted p-3 text-[12px] leading-relaxed" tabIndex={0} aria-label="File contents"><code>{text}</code></pre>
      {blob.size > TEXT_LIMIT && <p className="text-xs text-muted-foreground">Showing the first {formatBytes(TEXT_LIMIT)} of {formatBytes(blob.size)}.</p>}
    </div>
  );
}

const MODEL_TEXTURE = /\.(png|jpe?g|webp|gif|bmp|tga)$/i;

/** How alike two paths' folders are, so the texture beside a model wins over a same-named one elsewhere. */
function closeness(a: string, b: string): number {
  const left = a.toLowerCase().split("/"), right = b.toLowerCase().split("/");
  let shared = 0;
  while (shared < left.length - 1 && shared < right.length - 1 && left[shared] === right[shared]) shared++;
  return shared;
}

/** PSD file names a model mentions, found in its raw bytes. */
async function psdNames(blob: Blob): Promise<Set<string>> {
  const text = new TextDecoder("latin1").decode(await blob.slice(0, 64 * 1024 * 1024).arrayBuffer());
  const names = new Set<string>();
  for (const match of text.matchAll(/([^\\/:*?"<>|\u0000-\u001f]{1,120})\.ps[db]/gi)) names.add(`${match[1].trim()}.${match[0].slice(-3)}`.toLowerCase());
  return names;
}

async function psdAsPng(blob: Blob, name: string): Promise<Blob | null> {
  try {
    const worker = workerFactory();
    try {
      const result = await new Promise<UnitypackageResult | null>((resolve) => {
        worker.onmessage = (event: MessageEvent<{ kind: string; result?: UnitypackageResult }>) => { if (event.data.kind === "result") resolve(event.data.result ?? null); else if (event.data.kind === "error") resolve(null); };
        worker.onerror = () => resolve(null);
        worker.postMessage({ mode: "image", blob, name } satisfies UnitypackageRequest);
      });
      if (result?.mode !== "image") return null;
      const canvas = document.createElement("canvas");
      canvas.width = result.width; canvas.height = result.height;
      canvas.getContext("2d")?.drawImage(result.bitmap, 0, 0);
      result.bitmap.close();
      return await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    } finally { worker.terminate(); }
  } catch { return null; }
}

function ModelPreview({ asset, assets }: { asset: PackageAsset; assets: readonly PackageAsset[] }) {
  const container = useRef<HTMLDivElement>(null);
  const viewer = useRef<Viewer | null>(null);
  const [state, setState] = useState<{ status: "loading" | "ready" | "error"; message?: string; missing?: string[]; clips?: string[] }>({ status: "loading" });
  const [clip, setClip] = useState(-1);
  const { resolvedTheme } = useTheme();
  const dark = resolvedTheme === "dark";
  const darkRef = useRef(dark);
  darkRef.current = dark;

  useEffect(() => {
    if (!asset.data) return;
    let live = true, model: LoadedModel | null = null, lib: ViewerModule | null = null;
    setState({ status: "loading" }); setClip(-1);
    void (async () => {
      try {
        lib = await loadViewerModule();
        const companions = assets
          .filter((other) => other.data && other !== asset && (MODEL_TEXTURE.test(other.name) || /\.(mtl|bin)$/i.test(other.name) && closeness(other.path, asset.path) === asset.path.split("/").length - 1))
          .sort((a, b) => closeness(b.path, asset.path) - closeness(a.path, asset.path));
        const files = [new File([asset.data!], asset.name), ...companions.map((other) => new File([other.data!], other.name))];
        // Browsers can't show PSDs; the ones the model names go in as PNGs under their own names.
        const wanted = await psdNames(asset.data!);
        if (wanted.size) {
          const psds = assets.filter((other) => other.data && wanted.has(other.name.toLowerCase())).sort((a, b) => closeness(b.path, asset.path) - closeness(a.path, asset.path));
          const seen = new Set<string>();
          for (const psd of psds) {
            if (seen.has(psd.name.toLowerCase())) continue;
            seen.add(psd.name.toLowerCase());
            const png = await psdAsPng(psd.data!, psd.name);
            if (png) files.splice(1, 0, new File([png], psd.name, { type: "image/png" }));
          }
        }
        if (!live) return;
        model = await lib.loadFiles(files);
        if (!live) { lib.disposeModel(model); model = null; return; }
        if (!container.current) return;
        viewer.current ??= new lib.Viewer(container.current);
        viewer.current.setTheme(darkRef.current);
        viewer.current.show(model);
        setState({ status: "ready", missing: model.missing, clips: model.animations.map((item, index) => item.name || `Clip ${index + 1}`) });
      } catch (error) {
        if (live) setState({ status: "error", message: error instanceof Error ? error.message : "This model couldn’t be shown." });
      }
    })();
    return () => {
      live = false;
      const held = model;
      if (held) void loadViewerModule().then((module) => module.disposeModel(held)).catch(() => undefined);
    };
  }, [asset, assets]);

  useEffect(() => () => { viewer.current?.dispose(); viewer.current = null; }, []);
  useEffect(() => { viewer.current?.setTheme(dark); }, [dark, state.status]);
  useEffect(() => { viewer.current?.play(clip); }, [clip]);

  return (
    <div className="grid gap-2">
      <div className="relative h-[300px] overflow-hidden rounded-xl border-2 border-border bg-muted/40 sm:h-[340px]">
        <div ref={container} className="absolute inset-0" aria-label={`3D preview of ${asset.name}`} role="img" />
        {state.status === "loading" && <span className="absolute inset-0 flex items-center justify-center gap-2 text-sm text-muted-foreground"><LoaderCircle className="h-4 w-4 animate-spin" aria-hidden />Loading the model</span>}
      </div>
      {state.status === "error" && <ErrorNote>{state.message}</ErrorNote>}
      {state.status === "ready" && !!state.clips?.length && (
        <SelectField label="Animation" value={clip} onChange={setClip} options={[{ value: -1, label: "None (rest pose)" }, ...state.clips.map((label, index) => ({ value: index, label }))]} />
      )}
      {state.status === "ready" && <p className="text-xs leading-relaxed text-muted-foreground">Drag to orbit, scroll to zoom. Textures the model names are matched by file name; Unity’s own materials aren’t applied.{state.missing?.length ? ` Not in the package: ${state.missing.slice(0, 6).join(", ")}${state.missing.length > 6 ? ` and ${state.missing.length - 6} more` : ""}.` : ""}</p>}
    </div>
  );
}

function Thumbnail({ blob, size = 20, className }: { blob: Blob; size?: number; className?: string }) {
  const url = useObjectUrl(blob);
  return url ? <img src={url} alt="" width={size} height={size} className={cn("shrink-0 rounded object-contain", className)} loading="lazy" /> : <span style={{ width: size, height: size }} className="shrink-0" />;
}

function AssetPreview({ asset, assets, converter }: { asset: PackageAsset; assets: readonly PackageAsset[]; converter: UnityConverter | null }) {
  const glb = convertible(asset) !== null;
  const [view, setView] = useState<"glb" | "file" | "meta">(glb ? "glb" : "file");
  useEffect(() => setView(convertible(asset) ? "glb" : "file"), [asset]);
  const kind = previewKind(asset.name);
  if (!asset.data) return null;
  let body: ReactNode;
  if (view === "meta" && asset.meta) body = <TextPreview blob={asset.meta} />;
  else if (view === "glb" && glb) body = <GlbPreview asset={asset} converter={converter} />;
  else if (asset.size === 0) body = <Muted>This file is empty.</Muted>;
  else if (kind === "image") body = <ImagePreview asset={asset} />;
  else if (kind === "decoded-image") body = <DecodedImagePreview asset={asset} />;
  else if (kind === "audio" || kind === "video") body = <MediaPreview asset={asset} video={kind === "video"} />;
  else if (kind === "model") body = <ModelPreview asset={asset} assets={assets} />;
  else if (kind === "font") body = <FontPreview asset={asset} />;
  else if (kind === "text") body = <TextPreview blob={asset.data} binary={asset.binary} />;
  else body = <Muted>There’s no preview for .{extensionOf(asset.name) || "this"} files. Download it to open it in the app it’s made for.</Muted>;
  const showThumb = asset.thumbnail && (view === "file" || view === "glb") && kind !== "image" && kind !== "decoded-image" && kind !== "model";
  const views = [...(glb ? ["glb"] as const : []), "file" as const, ...(asset.meta ? ["meta"] as const : [])];
  return (
    <div className="grid gap-3">
      {views.length > 1 && (
        <div role="group" aria-label="Show" className="inline-flex w-fit flex-wrap rounded-xl border-2 border-border p-0.5 text-[13px]">
          {views.map((value) => (
            <button key={value} type="button" aria-pressed={view === value} onClick={() => setView(value)} className={cn("rounded-lg px-3 py-1 font-medium", view === value ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:text-foreground")}>{value === "glb" ? "With materials (GLB)" : value === "file" ? "File" : "Import settings (.meta)"}</button>
          ))}
        </div>
      )}
      {showThumb && (
        <figure className="flex items-center gap-3">
          <Thumbnail blob={asset.thumbnail!} size={96} className="rounded-lg border-2 border-border bg-muted/40" />
          <figcaption className="text-xs text-muted-foreground">Unity’s thumbnail of this {KIND_LABELS[asset.kind].one.toLowerCase()}</figcaption>
        </figure>
      )}
      {body}
    </div>
  );
}

interface Row { node: TreeNode; depth: number }

function Explorer({ file, mode, onReset }: { file: File; mode: UnitypackageMode; onReset: () => void }) {
  const opener = useWorkerJob<UnitypackageRequest, UnitypackageResult>(workerFactory, "This package couldn’t be read. It may be damaged; download it again and retry.");
  const zipper = useWorkerJob<UnitypackageRequest, UnitypackageResult>(workerFactory, "The ZIP couldn’t be built. Select fewer files, or save them to a folder.");
  const [pkg, setPkg] = useState<UnityPackage | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [show, setShow] = useState<"all" | AssetKind>(mode === "models" ? "model" : "all");
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(ROW_PAGE);
  const [focus, setFocus] = useState<string | null>(null);
  const [metas, setMetas] = useState(false);
  const [saved, setSaved] = useState<{ text: string; blob?: Blob; name?: string } | null>(null);
  const [folderJob, setFolderJob] = useState<{ progress: JobProgress; signal: { cancelled: boolean } } | null>(null);
  const [folderError, setFolderError] = useState("");
  const [lod0Only, setLod0Only] = useState(true);
  const canPickFolder = useMemo(() => directoryPicker() !== null, []);

  const { run: openRun } = opener;
  useEffect(() => {
    void openRun({ mode: "open", file }, "Reading the package").then((result) => {
      if (result?.mode !== "open") return;
      const next = result.package;
      const tree = buildTree(next.assets);
      setPkg(next);
      setSelected(mode === "glb" ? new Set(next.assets.filter((asset) => convertible(asset)).map((asset) => asset.id)) : initialSelection(next.assets, mode === "models" ? "models" : "all"));
      setOpen(initialOpen(tree));
      const files = next.assets.filter((asset) => !asset.folder);
      const first = (mode === "glb" ? files.find((asset) => extensionOf(asset.name) === "prefab" && convertible(asset)) : null)
        ?? (mode === "models" ? files.find((asset) => previewKind(asset.name) === "model") : null)
        ?? files.find((asset) => previewKind(asset.name) === "model")
        ?? files.find((asset) => previewKind(asset.name) === "image" && asset.kind === "texture")
        ?? null;
      setFocus(first?.id ?? null);
      if (first) {
        // Open the folders down to it, so it shows selected in the list.
        const parts = first.path.split("/");
        setOpen((current) => { const out = new Set(current); for (let index = 1; index < parts.length; index++) out.add(parts.slice(0, index).join("/").toLowerCase()); return out; });
      }
    });
  }, [file, mode, openRun]);

  const tree = useMemo(() => (pkg ? buildTree(pkg.assets) : null), [pkg]);
  const converter = useConverter(pkg?.assets ?? null, workerFactory, lod0Only);
  const byId = useMemo(() => new Map((pkg?.assets ?? []).map((asset) => [asset.id, asset])), [pkg]);
  const reverse = useMemo(() => usedBy(pkg?.assets ?? []), [pkg]);
  const kinds = useMemo(() => countKinds(pkg?.assets ?? []), [pkg]);
  const files = useMemo(() => (pkg?.assets ?? []).filter((asset) => !asset.folder && asset.data), [pkg]);
  const needle = query.trim().toLowerCase();
  const passes = useCallback((asset: PackageAsset) => (show === "all" || asset.kind === show) && (!needle || asset.path.toLowerCase().includes(needle)), [show, needle]);

  /** Per folder: files under it that pass the filter, and how many of them are selected. */
  const counts = useMemo(() => {
    const map = new Map<string, { shown: number; picked: number }>();
    if (!tree) return map;
    const walk = (node: TreeNode): { shown: number; picked: number } => {
      if (!node.folder) {
        const ok = !!node.asset && passes(node.asset);
        return { shown: ok ? 1 : 0, picked: ok && selected.has(node.asset!.id) ? 1 : 0 };
      }
      const total = { shown: 0, picked: 0 };
      for (const child of node.children) { const part = walk(child); total.shown += part.shown; total.picked += part.picked; }
      map.set(node.key, total);
      return total;
    };
    walk(tree);
    return map;
  }, [tree, passes, selected]);

  const rows = useMemo<Row[]>(() => {
    if (!tree) return [];
    if (needle) return files.filter(passes).sort((a, b) => a.path.localeCompare(b.path)).map((asset) => ({ node: { key: asset.path.toLowerCase(), path: asset.path, name: asset.name, asset, folder: false, children: [] }, depth: 0 }));
    const out: Row[] = [];
    const walk = (node: TreeNode, depth: number) => {
      for (const child of node.children) {
        if (child.folder) {
          if (!counts.get(child.key)?.shown) continue;
          out.push({ node: child, depth });
          if (open.has(child.key)) walk(child, depth + 1);
        } else if (child.asset && passes(child.asset)) out.push({ node: child, depth });
      }
    };
    walk(tree, 0);
    return out;
  }, [tree, needle, files, passes, counts, open]);

  useEffect(() => setLimit(ROW_PAGE), [needle, show]);

  const shownIds = (node: TreeNode): string[] => {
    const ids: string[] = [];
    const walk = (current: TreeNode) => { if (!current.folder) { if (current.asset && passes(current.asset)) ids.push(current.asset.id); } else current.children.forEach(walk); };
    walk(node);
    return ids;
  };
  const setMany = (ids: readonly string[], on: boolean) => {
    setSelected((current) => { const next = new Set(current); ids.forEach((id) => (on ? next.add(id) : next.delete(id))); return next; });
    setSaved(null);
  };
  const toggleOpen = (key: string) => setOpen((current) => { const next = new Set(current); if (next.has(key)) next.delete(key); else next.add(key); return next; });

  const chosen = useMemo(() => files.filter((asset) => selected.has(asset.id)), [files, selected]);
  const chosenBytes = chosen.reduce((sum, asset) => sum + asset.size, 0);
  const chosenConvertible = useMemo(() => chosen.filter((asset) => convertible(asset)), [chosen]);
  const hasConvertible = useMemo(() => files.some((asset) => convertible(asset)), [files]);
  const chosenKinds = useMemo(() => { const map = countKinds(chosen); return KIND_ORDER.filter((kind) => map.get(kind)).map((kind) => `${map.get(kind)} ${(map.get(kind) === 1 ? KIND_LABELS[kind].one : KIND_LABELS[kind].many).toLowerCase().replace("3d", "3D")}`); }, [chosen]);
  const stem = packageStem(file.name);
  const busy = zipper.busy || !!folderJob;

  const downloadZip = async () => {
    if (!pkg || !chosen.length || busy) return;
    setSaved(null); setFolderError("");
    const list = outputFiles(pkg.assets, selected, metas);
    const result = await zipper.run({ mode: "zip", files: list }, "Building the ZIP");
    if (result?.mode !== "zip") return;
    const name = `${stem}.zip`;
    downloadBlob(result.blob, name);
    setSaved({ text: `${name} · ${plural(result.files, "file")} · ${formatBytes(result.blob.size)}`, blob: result.blob, name });
  };

  const saveToFolder = async () => {
    const picker = directoryPicker();
    if (!pkg || !picker || !chosen.length || busy) return;
    setSaved(null); setFolderError("");
    let root: DirectoryHandle;
    try { root = await picker({ mode: "readwrite", id: "unitypackage", startIn: "downloads" }); }
    catch { return; }
    const list = outputFiles(pkg.assets, selected, metas);
    const signal = { cancelled: false };
    setFolderJob({ progress: { value: 0, label: "Saving files" }, signal });
    try {
      await writeToFolder(root, list, signal, (value) => setFolderJob((current) => current && { ...current, progress: { value, label: "Saving files" } }));
      setSaved({ text: `Saved ${plural(list.length, "file")} to the ${root.name} folder.` });
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) setFolderError("The files couldn’t all be saved. Check the folder is writable and has space, then retry.");
    } finally { setFolderJob(null); }
  };
  const cancel = () => { zipper.cancel(); if (folderJob) folderJob.signal.cancelled = true; };
  useToolShortcuts(() => void downloadZip(), cancel, busy);

  const focused = focus ? byId.get(focus) ?? null : null;
  const fileCount = files.length;
  const folderCount = tree ? [...counts.keys()].length - 1 : 0;
  const unpacked = files.reduce((sum, asset) => sum + asset.size, 0);
  const filtered = show !== "all" || !!needle;
  const visibleIds = () => files.filter(passes).map((asset) => asset.id);

  return (
    <div className="space-y-5">
      <FileBar name={file.name} busy={opener.busy} detail={pkg ? `${plural(fileCount, "file")} · ${plural(folderCount, "folder")} · ${formatBytes(unpacked)} unpacked · ${formatBytes(file.size)} package` : `Reading · ${formatBytes(file.size)}`} onRemove={onReset} />
      {opener.busy && <JobProgressBar progress={opener.progress} onCancel={() => { opener.cancel(); onReset(); }} />}
      {opener.error && <ErrorNote>{opener.error}</ErrorNote>}
      {pkg && !fileCount && <ErrorNote>This package has no files in it{pkg.assets.length ? ", only empty folders" : ""}.</ErrorNote>}
      {pkg && tree && fileCount > 0 && (
        <>
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Show file types">
            {pkg.icon && <Thumbnail blob={pkg.icon} size={32} className="mr-1 rounded-lg border-2 border-border" />}
            {(["all", ...KIND_ORDER.filter((kind) => kinds.get(kind))] as const).map((kind) => (
              <button key={kind} type="button" aria-pressed={show === kind} onClick={() => setShow(kind)} className={cn("inline-flex h-8 items-center gap-1.5 rounded-full border-2 px-3 text-[13px] font-medium transition-colors", show === kind ? "border-line bg-accent text-accent-foreground" : "border-border bg-surface-elevated text-muted-foreground hover:border-border-strong hover:text-foreground")}>
                {kind === "all" ? "All files" : KIND_LABELS[kind].many}
                <span className="tabular-nums opacity-75">{kind === "all" ? fileCount : kinds.get(kind)}</span>
              </button>
            ))}
          </div>
          {pkg.notes.length > 0 && <p className="text-xs text-muted-foreground">{pkg.notes.join(" ")}</p>}

          <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_400px]">
            <Panel title="Contents" actions={
              <div className="flex gap-1">
                <button type="button" className={buttonClass("ghost", "sm")} onClick={() => setMany(visibleIds(), true)} disabled={busy}>{filtered ? "Select shown" : "Select all"}</button>
                <button type="button" className={buttonClass("ghost", "sm")} onClick={() => setMany(filtered ? visibleIds() : files.map((asset) => asset.id), false)} disabled={busy}>{filtered ? "Clear shown" : "Select none"}</button>
              </div>
            }>
              <div className="grid gap-3">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                  <input type="search" aria-label="Search files" placeholder="Search by name or folder" className={cn(inputClass, "pl-9")} value={query} onChange={(event) => setQuery(event.target.value)} />
                </div>
                {rows.length === 0 ? <Muted>No files match.</Muted> : (
                  <ul className="grid max-h-[560px] gap-px overflow-auto pr-1" aria-label="Package contents">
                    {rows.slice(0, limit).map(({ node, depth }) => {
                      const asset = node.asset;
                      if (node.folder) {
                        const count = counts.get(node.key) ?? { shown: 0, picked: 0 };
                        const expanded = open.has(node.key);
                        const state = count.picked === 0 ? "none" : count.picked === count.shown ? "all" : "some";
                        return (
                          <li key={`d:${node.key}`} className="flex h-8 items-center gap-1 rounded-lg pr-1 text-sm hover:bg-hover" style={{ paddingLeft: depth * 16 }}>
                            <button type="button" className="flex h-7 w-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:text-foreground" aria-expanded={expanded} aria-label={`${expanded ? "Collapse" : "Expand"} ${node.name}`} onClick={() => toggleOpen(node.key)}>
                              <ChevronRight className={cn("h-4 w-4 transition-transform", expanded && "rotate-90")} aria-hidden />
                            </button>
                            <input type="checkbox" className="h-4 w-4 shrink-0 accent-[var(--accent)]" aria-label={`Select the ${node.name} folder`} checked={state === "all"} ref={(element) => { if (element) element.indeterminate = state === "some"; }} disabled={busy} onChange={() => setMany(shownIds(node), state !== "all")} />
                            <button type="button" className="flex min-w-0 flex-1 items-center gap-2 px-1 text-left" onClick={() => toggleOpen(node.key)} tabIndex={-1}>
                              {expanded ? <FolderOpen className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden /> : <Folder className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />}
                              <span className="truncate font-medium">{node.name}</span>
                            </button>
                            <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{count.shown}</span>
                          </li>
                        );
                      }
                      if (!asset) return null;
                      const Icon = KIND_ICONS[asset.kind];
                      return (
                        <li key={`f:${asset.id}`} className={cn("flex h-8 items-center gap-1 rounded-lg pr-1 text-sm", focus === asset.id ? "bg-accent/15" : "hover:bg-hover")} style={{ paddingLeft: depth * 16 }}>
                          <span className="w-6 shrink-0" aria-hidden />
                          <input type="checkbox" className="h-4 w-4 shrink-0 accent-[var(--accent)]" aria-label={`Select ${asset.name}`} checked={selected.has(asset.id)} disabled={busy} onChange={(event) => setMany([asset.id], event.target.checked)} />
                          <button type="button" className="flex min-w-0 flex-1 items-center gap-2 px-1 text-left" aria-current={focus === asset.id ? "true" : undefined} onClick={() => setFocus(asset.id)} title={asset.path}>
                            {asset.thumbnail ? <Thumbnail blob={asset.thumbnail} /> : <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />}
                            <span className="truncate">{needle ? asset.path : asset.name}</span>
                          </button>
                          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{formatBytes(asset.size)}</span>
                        </li>
                      );
                    })}
                  </ul>
                )}
                {rows.length > limit && <button type="button" className={buttonClass("secondary", "sm", "w-fit")} onClick={() => setLimit((value) => value + ROW_PAGE)}>Show {Math.min(ROW_PAGE, rows.length - limit)} more of {(rows.length - limit).toLocaleString("en-US")}</button>}
              </div>
            </Panel>

            <div className="grid min-w-0 gap-5">
              <Panel title="Preview">
                {focused ? (
                  <div className="grid gap-4">
                    <div className="grid gap-1">
                      <p className="break-all font-semibold">{focused.name}</p>
                      <p className="break-all text-xs text-muted-foreground">{focused.path}</p>
                      <p className="text-xs text-muted-foreground">{KIND_LABELS[focused.kind].one} · {formatBytes(focused.size)} · <span className="font-mono">GUID {focused.id}</span></p>
                    </div>
                    <AssetPreview key={focused.id} asset={focused} assets={pkg.assets} converter={converter} />
                    <Links key={`u:${focused.id}`} title="Uses" ids={focused.uses} byId={byId} onPick={setFocus} />
                    <Links key={`b:${focused.id}`} title="Used by" ids={reverse.get(focused.id) ?? []} byId={byId} onPick={setFocus} />
                    {focused.outside > 0 && <p className="text-xs leading-relaxed text-muted-foreground">Also uses {plural(focused.outside, "file")} that {focused.outside === 1 ? "isn’t" : "aren’t"} in this package, like Unity’s built-in shaders or another package’s assets.</p>}
                    <div className="flex flex-wrap gap-2">
                      <button type="button" className={buttonClass("secondary", "sm")} onClick={() => focused.data && downloadBlob(focused.data, focused.name)}><Download className="h-4 w-4" aria-hidden />Download file</button>
                      {focused.uses.length > 0 && <button type="button" className={buttonClass("secondary", "sm")} disabled={busy} onClick={() => setMany([...withDependencies([focused.id], byId)], true)}>Select it with what it uses</button>}
                    </div>
                  </div>
                ) : <Muted>Pick a file in the list to preview it. Images, PSD, TGA and TIFF textures, 3D models and prefabs with their materials, audio, fonts, scripts and Unity’s YAML files all show here.</Muted>}
              </Panel>

              {hasConvertible && mode === "glb" && (
                <Panel title="Convert to GLB">
                  <GlbBatch assets={chosenConvertible} converter={converter} stem={stem} lod0Only={lod0Only} onLod0Only={setLod0Only} />
                </Panel>
              )}
              <Panel title="Extract">
                <div className="grid gap-4">
                  <div>
                    <p className="text-sm font-medium" aria-live="polite">{plural(chosen.length, "file")} selected · {formatBytes(chosenBytes)}</p>
                    {chosenKinds.length > 0 && <p className="mt-0.5 text-xs text-muted-foreground">{chosenKinds.slice(0, 4).join(", ")}{chosenKinds.length > 4 ? ` and ${chosenKinds.length - 4} more types` : ""}</p>}
                  </div>
                  <SwitchField label="Include .meta files" hint="Keeps Unity’s GUIDs and import settings, so the files keep their links if they go back into a Unity project." checked={metas} onChange={(value) => { setMetas(value); setSaved(null); }} disabled={busy} />
                  <div>
                    <button type="button" className={buttonClass("primary", "lg", "w-full")} disabled={busy || !chosen.length} onClick={() => void downloadZip()}><PackageOpen className="h-4 w-4" aria-hidden />Download ZIP</button>
                    <ShortcutHint action="download" />
                  </div>
                  {canPickFolder && (
                    <div className="grid gap-1.5">
                      <button type="button" className={buttonClass("secondary", "md", "w-full")} disabled={busy || !chosen.length} onClick={() => void saveToFolder()}><FolderDown className="h-4 w-4" aria-hidden />Save to a folder</button>
                      <p className="text-xs leading-relaxed text-muted-foreground">Writes the files straight to disk with their folders, which suits big packages. Files with the same names are replaced.</p>
                    </div>
                  )}
                  {zipper.busy && <JobProgressBar progress={zipper.progress} onCancel={zipper.cancel} />}
                  {folderJob && <JobProgressBar progress={folderJob.progress} onCancel={() => { folderJob.signal.cancelled = true; }} />}
                  {zipper.error && <ErrorNote>{zipper.error}</ErrorNote>}
                  {folderError && <ErrorNote>{folderError}</ErrorNote>}
                  {saved && (
                    <p className="flex flex-wrap items-center gap-x-2 text-sm" role="status">
                      <span>{saved.text}</span>
                      {saved.blob && saved.name && <button type="button" className="font-medium text-accent-text underline underline-offset-2" onClick={() => downloadBlob(saved.blob!, saved.name!)}>Download again</button>}
                    </p>
                  )}
                </div>
              </Panel>
              {hasConvertible && mode !== "glb" && (
                <Panel title="Convert to GLB">
                  <GlbBatch assets={chosenConvertible} converter={converter} stem={stem} lod0Only={lod0Only} onLod0Only={setLod0Only} />
                </Panel>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function Links({ title, ids, byId, onPick }: { title: string; ids: readonly string[]; byId: ReadonlyMap<string, PackageAsset>; onPick: (id: string) => void }) {
  const [all, setAll] = useState(false);
  if (!ids.length) return null;
  const list = ids.map((id) => byId.get(id)).filter((asset): asset is PackageAsset => !!asset && !asset.folder).sort((a, b) => a.path.localeCompare(b.path));
  if (!list.length) return null;
  const shown = all ? list : list.slice(0, 8);
  return (
    <div className="grid gap-1">
      <p className="text-[13px] font-medium text-foreground/85">{title} · {list.length}</p>
      <ul className="grid gap-0.5" aria-label={title}>
        {shown.map((asset) => {
          const Icon = KIND_ICONS[asset.kind];
          return (
            <li key={asset.id}>
              <button type="button" className="flex w-full min-w-0 items-center gap-2 rounded-lg px-1.5 py-1 text-left text-sm hover:bg-hover" onClick={() => onPick(asset.id)} title={asset.path}>
                <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden /><span className="truncate">{asset.name}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {list.length > shown.length && <button type="button" className="w-fit text-xs font-medium text-accent-text underline underline-offset-2" onClick={() => setAll(true)}>Show all {list.length}</button>}
    </div>
  );
}

export default function UnitypackageExtractor({ mode = "auto" }: { mode?: UnitypackageMode }) {
  const [file, setFile] = useState<File | null>(null);
  const [notice, setNotice] = useState("");
  const take = (files: File[]) => {
    const chosen = files.find((item) => /\.unitypackage$/i.test(item.name)) ?? (files.length === 1 && /\.(tar\.gz|tgz)$/i.test(files[0].name) ? files[0] : undefined);
    if (!chosen) { setNotice("Drop a .unitypackage file."); return; }
    setNotice(files.length > 1 ? "One package at a time; the first .unitypackage was opened." : "");
    setFile(chosen);
  };
  const title = mode === "zip" ? "Drop a .unitypackage to turn it into a ZIP" : mode === "models" ? "Drop a .unitypackage to get its 3D models" : mode === "glb" ? "Drop a .unitypackage to convert its models and prefabs to GLB" : "Drop a .unitypackage";
  return (
    <div className="space-y-5">
      {!file && <DropZone accept={ACCEPT} multiple={false} title={title} hint="Asset Store, itch.io or exported packages, any size. Nothing is uploaded." icon={<PackageOpen className="h-6 w-6" aria-hidden />} buttonLabel="Choose a package" onFiles={take} />}
      {notice && <p className="rounded-2xl border-2 border-border bg-surface-elevated px-4 py-3 text-sm text-muted-foreground" role="status">{notice}</p>}
      {file && <Explorer key={`${file.name}:${file.size}:${file.lastModified}`} file={file} mode={mode} onReset={() => { setFile(null); setNotice(""); }} />}
    </div>
  );
}
