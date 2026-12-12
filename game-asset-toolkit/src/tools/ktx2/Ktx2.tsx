"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Box, ImagePlus, LoaderCircle, Plus, X } from "lucide-react";
import { AdvancedPanel } from "@/components/tool/AdvancedPanel";
import { DropZone } from "@/components/tool/DropZone";
import { PresetPicker } from "@/components/tool/PresetPicker";
import { ResultList } from "@/components/tool/ResultList";
import { buttonClass } from "@/components/tool/buttons";
import { formatBytes } from "@/lib/format";
import { useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";
import { createZip, downloadBlob } from "@/tools/local-files/download";
import { ErrorNote, FileBar, JobProgressBar, Panel, SelectField, ShortcutHint, SwitchField, inputClass, useToolShortcuts } from "@/tools/game-kit/ui";
import { useWorkerJob } from "@/tools/game-kit/useWorkerJob";
import type { LoadedModel, Viewer } from "@/tools/3d-converter/viewer";
import { slotLabel } from "./glb";
import { CODEC_LABELS, KIND_LABELS, KTX2_DEFAULTS, KTX2_LIMITS, codecFor, kindFromName, type Kind, type Ktx2Settings, type Preset, type Rounding } from "./ktx2";
import type { GlbOutput, ImageOutput, Ktx2Request, Ktx2Result, PreviewOutput } from "./ktx2.worker";

const ACCEPT = "image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp,.glb,model/gltf-binary";
const workerFactory = () => new Worker(new URL("./ktx2.worker.ts", import.meta.url), { type: "module" });
const PRESETS: { value: Preset; label: string; hint: string }[] = [
  { value: "balanced", label: "Balanced", hint: "ETC1S for color and data maps, UASTC for normal maps. A good default for web games." },
  { value: "smallest", label: "Smallest", hint: "ETC1S for everything: the smallest downloads, with softer detail. Normal maps suffer most." },
  { value: "quality", label: "Best quality", hint: "UASTC for everything: close to the original, but files are several times bigger than ETC1S." },
];
const KINDS: { value: Kind; label: string }[] = (Object.keys(KIND_LABELS) as Kind[]).map((value) => ({ value, label: KIND_LABELS[value] }));
const isGlb = (file: File) => /\.glb$/i.test(file.name) || file.type === "model/gltf-binary";
const isImage = (file: File) => /^image\/(png|jpeg|webp)$/.test(file.type) || /\.(png|jpe?g|webp)$/i.test(file.name);
const dB = (value: number | null) => value === null ? "" : value === Infinity ? "lossless" : `PSNR ${value.toFixed(1)} dB`;

interface Item { id: string; file: File; kind: Kind }
let nextId = 0;

type ViewerModule = typeof import("@/tools/3d-converter/viewer");
let viewerModule: Promise<ViewerModule> | null = null;
const loadViewerModule = () => (viewerModule ??= import("@/tools/3d-converter/viewer").catch((error: unknown) => { viewerModule = null; throw error; }));

function Compare({ preview }: { preview: PreviewOutput }) {
  const before = useRef<HTMLCanvasElement>(null);
  const after = useRef<HTMLCanvasElement>(null);
  const [split, setSplit] = useState(50);
  const [zoom, setZoom] = useState(0);
  useEffect(() => {
    for (const [canvas, bitmap] of [[before.current, preview.before], [after.current, preview.after]] as const) {
      if (!canvas) continue;
      canvas.width = bitmap.width; canvas.height = bitmap.height;
      const context = canvas.getContext("2d")!;
      context.clearRect(0, 0, bitmap.width, bitmap.height);
      context.drawImage(bitmap, 0, 0);
    }
  }, [preview]);
  const size = zoom ? { width: preview.width * zoom, height: preview.height * zoom } : undefined;
  return (
    <div className="grid gap-2">
      <div className={cn("relative max-h-[560px] overflow-auto rounded-xl border-2 border-border bg-[repeating-conic-gradient(var(--muted)_0_25%,transparent_0_50%)] bg-[length:16px_16px]", !zoom && "grid place-items-center")}>
        <div className="relative mx-auto" style={size ?? { aspectRatio: `${preview.width} / ${preview.height}`, maxHeight: 520, width: "100%", maxWidth: `min(100%, ${520 * (preview.width / preview.height)}px)` }}>
          <canvas ref={before} className="absolute inset-0 h-full w-full" style={{ imageRendering: zoom >= 2 ? "pixelated" : "auto" }} aria-label="The original texture" />
          <canvas ref={after} className="absolute inset-0 h-full w-full" style={{ imageRendering: zoom >= 2 ? "pixelated" : "auto", clipPath: `inset(0 0 0 ${split}%)` }} aria-label="The texture decoded from the KTX2 file" />
          <div className="pointer-events-none absolute inset-y-0 w-0.5 bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.4)]" style={{ left: `${split}%` }} aria-hidden />
          <span className="pointer-events-none absolute left-2 top-2 rounded-md bg-black/60 px-1.5 py-0.5 text-[11px] font-medium text-white">Original</span>
          <span className="pointer-events-none absolute right-2 top-2 rounded-md bg-black/60 px-1.5 py-0.5 text-[11px] font-medium text-white">KTX2</span>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex min-w-[12rem] flex-1 items-center gap-2 text-xs text-muted-foreground">
          <span className="shrink-0">Original</span>
          <input type="range" min={0} max={100} value={split} onChange={(event) => setSplit(Number(event.target.value))} className="flex-1" aria-label="Move the divider between the original and the KTX2 texture" />
          <span className="shrink-0">KTX2</span>
        </label>
        <div className="flex gap-1" role="group" aria-label="Zoom">
          {[[0, "Fit"], [1, "100%"], [2, "200%"], [4, "400%"]].map(([value, label]) => (
            <button key={value} type="button" aria-pressed={zoom === value} className={buttonClass(zoom === value ? "secondary" : "ghost", "sm")} onClick={() => setZoom(value as number)}>{label}</button>
          ))}
        </div>
      </div>
    </div>
  );
}

export default function Ktx2() {
  const [items, setItems] = useState<Item[]>([]);
  const [glb, setGlb] = useState<File | null>(null);
  const [settings, setSettings] = useState<Ktx2Settings>(KTX2_DEFAULTS);
  const [images, setImages] = useState<ImageOutput[] | null>(null);
  const [failed, setFailed] = useState<{ name: string; message: string }[]>([]);
  const [model, setModel] = useState<GlbOutput | null>(null);
  const [selected, setSelected] = useState(0);
  const [preview, setPreview] = useState<PreviewOutput | null>(null);
  const [zipping, setZipping] = useState(false);
  const [notice, setNotice] = useState("");
  const [shown, setShown] = useState<"after" | "before">("after");
  const [viewError, setViewError] = useState("");
  const job = useWorkerJob<Ktx2Request, Ktx2Result>(workerFactory, "The textures couldn’t be compressed. Try smaller images.");
  const previewJob = useWorkerJob<Ktx2Request, Ktx2Result>(workerFactory, "The preview couldn’t be made.");
  const { run: runPreview } = previewJob;
  const addInput = useRef<HTMLInputElement>(null);
  const container = useRef<HTMLDivElement>(null);
  const viewer = useRef<Viewer | null>(null);
  /** The element the viewer draws into; the panel remounts it after the results are cleared. */
  const viewerHost = useRef<HTMLElement | null>(null);
  const models = useRef<{ before: LoadedModel | null; after: LoadedModel | null }>({ before: null, after: null });
  const { resolvedTheme } = useTheme();

  const clearOutput = () => { setImages(null); setFailed([]); setModel(null); setPreview(null); };
  const update = (patch: Partial<Ktx2Settings>) => { setSettings((current) => ({ ...current, ...patch })); clearOutput(); };

  const add = (dropped: File[], replace: boolean) => {
    setNotice("");
    const model = dropped.find(isGlb);
    if (model) {
      setItems([]); setGlb(model); clearOutput();
      if (dropped.length > 1) setNotice("A GLB is compressed on its own, so the other files were left out.");
      return;
    }
    const pictures = dropped.filter(isImage);
    const skipped = dropped.length - pictures.length;
    setGlb(null); clearOutput();
    setItems((current) => {
      const next = [...(replace ? [] : current), ...pictures.map((file) => ({ id: `t${nextId++}`, file, kind: kindFromName(file.name) }))];
      if (next.length > KTX2_LIMITS.files) setNotice(`Up to ${KTX2_LIMITS.files} images at a time; the rest were left out.`);
      else if (skipped) setNotice(`${skipped} ${skipped === 1 ? "file isn’t" : "files aren’t"} PNG, JPEG, WebP or GLB and ${skipped === 1 ? "was" : "were"} left out.`);
      return next.slice(0, KTX2_LIMITS.files);
    });
  };

  const disposeModels = useCallback(() => {
    const held = models.current;
    models.current = { before: null, after: null };
    if (held.before || held.after) void loadViewerModule().then((lib) => { lib.disposeModel(held.before); lib.disposeModel(held.after); }).catch(() => {});
  }, []);
  const remove = () => { setItems([]); setGlb(null); clearOutput(); setNotice(""); disposeModels(); viewer.current?.dispose(); viewer.current = null; };
  useEffect(() => () => { disposeModels(); viewer.current?.dispose(); viewer.current = null; }, [disposeModels]);

  const run = useCallback(async () => {
    if (job.busy || (!items.length && !glb)) return;
    clearOutput();
    if (glb) {
      const result = await job.run({ mode: "glb", file: glb, settings }, "Compressing the textures");
      if (result && "glb" in result) { setModel(result.glb); setShown("after"); }
      return;
    }
    const result = await job.run({ mode: "images", files: items.map((item) => item.file), kinds: items.map((item) => item.kind), settings }, "Compressing");
    if (result && "images" in result) { setImages(result.images); setFailed(result.failed); setSelected(0); }
  }, [glb, items, job, settings]);
  useToolShortcuts(() => void run(), job.cancel, job.busy);

  // The before/after view of the chosen texture.
  const chosen = images?.[selected];
  const chosenSource = chosen ? items[chosen.index]?.file : undefined;
  useEffect(() => {
    if (!chosen || !chosenSource) return;
    let stale = false;
    setPreview(null);
    void runPreview({ mode: "preview", source: chosenSource, bytes: chosen.bytes, settings }, "Decoding").then((result) => { if (!stale && result && "preview" in result) setPreview(result.preview); });
    return () => { stale = true; };
    // settings only matter for flipping, which is fixed for these results.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chosen, chosenSource, runPreview]);

  // The 3D view of a compressed GLB, with the original one to compare.
  useEffect(() => {
    if (!model || !glb || !container.current) return;
    let cancelled = false;
    (async () => {
      try {
        const lib = await loadViewerModule();
        if (cancelled || !container.current) return;
        disposeModels();
        const [after, before] = await Promise.all([lib.loadGlb(model.bytes.slice().buffer, glb.name), glb.arrayBuffer().then((bytes) => lib.loadGlb(bytes, glb.name))]);
        if (cancelled) { lib.disposeModel(after); lib.disposeModel(before); return; }
        models.current = { before, after };
        if (viewer.current && viewerHost.current !== container.current) { viewer.current.dispose(); viewer.current = null; }
        if (!viewer.current) { viewer.current = new lib.Viewer(container.current); viewerHost.current = container.current; }
        viewer.current.setTheme(resolvedTheme === "dark");
        viewer.current.show(after);
        setViewError("");
      } catch { if (!cancelled) setViewError("The 3D preview couldn’t load here (WebGL may be off). The compressed GLB is still ready to download."); }
    })();
    return () => { cancelled = true; };
    // The theme is applied by its own effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model, glb, disposeModels]);
  useEffect(() => { viewer.current?.setTheme(resolvedTheme === "dark"); }, [resolvedTheme]);
  const showModel = (which: "before" | "after") => {
    setShown(which);
    const loaded = models.current[which];
    if (loaded) viewer.current?.show(loaded, true);
  };

  const downloadZip = async () => {
    if (!images) return;
    setZipping(true);
    try { downloadBlob(await createZip(images.map((image) => ({ name: image.name, blob: new Blob([image.bytes as BlobPart], { type: "image/ktx2" }) }))), "textures-ktx2.zip"); }
    finally { setZipping(false); }
  };

  const busy = job.busy;
  const codecs = useMemo(() => new Set(glb ? ["etc1s", "uastc"].filter((codec) => codec === "uastc" ? settings.preset !== "smallest" : settings.preset !== "quality") : items.map((item) => codecFor(item.kind, settings.preset))), [glb, items, settings.preset]);
  const hasFiles = items.length > 0 || !!glb;
  const advancedSummary = [settings.effort === 0 ? "Fast" : settings.effort === 2 ? "Thorough" : "", settings.rounding === "pow2" ? "Power of two" : settings.rounding === "none" ? "Exact size" : "", settings.tiling ? "Tiling" : "", settings.flipY && !glb ? "Flipped" : "", settings.rdo ? "RDO" : ""].filter(Boolean).join(" · ");
  const gpu = images ? images.reduce((sum, image) => ({ before: sum.before + image.gpuBefore, after: sum.after + image.gpuAfter }), { before: 0, after: 0 }) : model ? { before: model.gpuBefore, after: model.gpuAfter } : null;
  const gpuNote = gpu && gpu.before ? `In GPU memory: ${formatBytes(gpu.before)} as plain RGBA → at most ${formatBytes(gpu.after)} as KTX2${settings.mipmaps ? ", mipmaps included" : ""}.` : undefined;

  return (
    <div className="space-y-5">
      {!hasFiles ? (
        <DropZone accept={ACCEPT} title="Drop textures or a GLB model" hint={`PNG, JPEG or WebP textures (up to ${KTX2_LIMITS.files} at once), or one GLB whose textures should be compressed`} icon={<ImagePlus className="h-6 w-6" aria-hidden />} buttonLabel="Choose files" onFiles={(files) => add(files, true)} />
      ) : (
        <FileBar name={glb ? glb.name : items.length === 1 ? items[0].file.name : `${items.length} textures`} detail={glb ? `GLB model · ${formatBytes(glb.size)}` : formatBytes(items.reduce((sum, item) => sum + item.file.size, 0))} onRemove={remove} />
      )}
      {notice && <p className="rounded-2xl border-2 border-border bg-surface-elevated px-4 py-3 text-sm text-muted-foreground" role="status">{notice}</p>}
      {job.error && <ErrorNote>{job.error}</ErrorNote>}

      {hasFiles && (
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
          <div className="grid min-w-0 gap-5">
            {glb ? (
              <Panel title="Model">
                {model ? (
                  viewError ? <p className="rounded-xl border-2 border-border bg-muted px-4 py-6 text-sm text-muted-foreground">{viewError}</p> : (
                    <div className="grid gap-2">
                      <div ref={container} className="relative aspect-[4/3] w-full overflow-hidden rounded-xl border-2 border-border bg-muted" aria-label="3D preview of the model. Drag to turn it." />
                      <div className="flex flex-wrap items-center gap-1.5">
                        <div className="flex gap-1" role="group" aria-label="Which model to show">
                          <button type="button" aria-pressed={shown === "after"} className={buttonClass(shown === "after" ? "secondary" : "ghost", "sm")} onClick={() => showModel("after")}>KTX2 textures</button>
                          <button type="button" aria-pressed={shown === "before"} className={buttonClass(shown === "before" ? "secondary" : "ghost", "sm")} onClick={() => showModel("before")}>Original</button>
                        </div>
                        <span className="ml-auto text-xs text-muted-foreground">Drag to turn · scroll to zoom</span>
                      </div>
                    </div>
                  )
                ) : (
                  <p className="text-sm leading-relaxed text-muted-foreground">Each texture is matched to how the materials use it: base color and emissive stay sRGB, normal maps get UASTC, and metal/roughness and occlusion stay linear. Press Compress to see the model with its new textures.</p>
                )}
              </Panel>
            ) : (
              <Panel title="Textures" actions={<button type="button" className={buttonClass("ghost", "sm")} onClick={() => addInput.current?.click()} disabled={busy}><Plus className="h-3.5 w-3.5" aria-hidden />Add images</button>}>
                <input ref={addInput} type="file" accept={ACCEPT} multiple hidden onChange={(event) => { add(Array.from(event.target.files ?? []), false); event.target.value = ""; }} />
                <ul className="grid gap-2">
                  {items.map((item) => (
                    <li key={item.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl border-2 border-border px-3 py-2">
                      <div className="min-w-0 flex-[1_1_10rem]">
                        <p className="truncate text-sm font-medium">{item.file.name}</p>
                        <p className="text-xs text-muted-foreground">{formatBytes(item.file.size)} · {CODEC_LABELS[codecFor(item.kind, settings.preset)]}</p>
                      </div>
                      <select className={cn(inputClass, "h-9 w-auto min-w-[10.5rem] text-[13px]")} aria-label={`Type of texture for ${item.file.name}`} value={item.kind} disabled={busy} onChange={(event) => { const kind = event.target.value as Kind; setItems((current) => current.map((entry) => entry.id === item.id ? { ...entry, kind } : entry)); clearOutput(); }}>
                        {KINDS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                      </select>
                      <button type="button" className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50" aria-label={`Remove ${item.file.name}`} disabled={busy} onClick={() => { setItems((current) => current.filter((entry) => entry.id !== item.id)); clearOutput(); }}><X className="h-4 w-4" aria-hidden /></button>
                    </li>
                  ))}
                </ul>
                <p className="mt-3 text-xs leading-relaxed text-muted-foreground">The type is guessed from each file name. Color textures are stored as sRGB; normal and data maps (roughness, metalness, AO, masks, height) as linear, so engines read them correctly.</p>
              </Panel>
            )}

            {images && images.length > 0 && (
              <Panel title="Compare" actions={previewJob.busy ? <span className="flex items-center gap-1.5 text-xs text-muted-foreground"><LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden />Decoding</span> : null}>
                <div className="grid gap-3">
                  {images.length > 1 && <SelectField label="Texture" value={selected} onChange={setSelected} options={images.map((image, index) => ({ value: index, label: image.name }))} />}
                  {previewJob.error ? <ErrorNote>{previewJob.error}</ErrorNote> : preview ? <Compare preview={preview} /> : <div className="grid aspect-[16/9] place-items-center rounded-xl border-2 border-border bg-muted"><LoaderCircle className="h-5 w-5 animate-spin text-muted-foreground" aria-hidden /></div>}
                  {chosen && <p className="text-xs leading-relaxed text-muted-foreground">Decoded from the KTX2 file, as the GPU will show it. {chosen.codec === "etc1s" ? "ETC1S trades fine detail for size; zoom in to judge it." : "UASTC keeps detail close to the original."}</p>}
                </div>
              </Panel>
            )}

            {model && (
              <Panel title="Textures in the model">
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[34rem] text-left text-[13px]">
                    <thead className="text-xs text-muted-foreground"><tr><th className="py-1.5 pr-3 font-medium">Texture</th><th className="py-1.5 pr-3 font-medium">Used as</th><th className="py-1.5 pr-3 font-medium">Stored as</th><th className="py-1.5 pr-3 font-medium">Size</th><th className="py-1.5 font-medium">Quality</th></tr></thead>
                    <tbody>
                      {model.textures.map((texture, index) => (
                        <tr key={index} className="border-t border-border align-top">
                          <td className="max-w-[12rem] truncate py-1.5 pr-3 font-medium" title={texture.name}>{texture.name}</td>
                          <td className="py-1.5 pr-3">{texture.slots.map(slotLabel).join(", ") || "—"}</td>
                          <td className="py-1.5 pr-3">{texture.codec && texture.kind ? `${CODEC_LABELS[texture.codec]} · ${texture.kind === "color" ? "sRGB" : "linear"} · ${texture.width} × ${texture.height}` : <span className="text-muted-foreground">{texture.skipped}</span>}</td>
                          <td className="whitespace-nowrap py-1.5 pr-3 tabular-nums">{texture.codec ? `${formatBytes(texture.before)} → ${formatBytes(texture.after)}` : formatBytes(texture.before)}</td>
                          <td className="whitespace-nowrap py-1.5 tabular-nums">{dB(texture.psnr) || "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Panel>
            )}
          </div>

          <fieldset disabled={busy} className="grid min-w-0 gap-5">
            <legend className="sr-only">Compression settings</legend>
            <Panel title="Compression">
              <div className="grid gap-4">
                <div className="grid gap-1.5">
                  <PresetPicker size="sm" label="Compression" value={settings.preset} onChange={(value) => value && update({ preset: value as Preset })} options={PRESETS} />
                  <p className="text-xs leading-relaxed text-muted-foreground">{PRESETS.find((preset) => preset.value === settings.preset)!.hint}</p>
                </div>
                {codecs.has("etc1s") && (
                  <div className="grid gap-1">
                    <div className="flex justify-between text-xs"><label htmlFor="etc1s-quality" className="font-medium text-foreground/85">ETC1S quality</label><span className="tabular-nums text-muted-foreground">{settings.etc1sQuality}</span></div>
                    <input id="etc1s-quality" type="range" min={1} max={255} value={settings.etc1sQuality} onChange={(event) => update({ etc1sQuality: Number(event.target.value) })} />
                    <p className="text-xs text-muted-foreground">Higher keeps more detail and makes bigger files. 128 is the encoder’s usual default.</p>
                  </div>
                )}
                <SelectField label="Largest side" value={settings.maxSize} onChange={(maxSize) => update({ maxSize })} options={[{ value: 0, label: "Keep the size" }, ...[4096, 2048, 1024, 512, 256].map((size) => ({ value: size, label: `${size} px` }))]} />
                <SwitchField label="Mipmaps" hint="Smaller copies the GPU uses for distant or angled surfaces. Leave on unless it’s UI or pixel art." checked={settings.mipmaps} onChange={(mipmaps) => update({ mipmaps })} />
                <div>
                  <button type="button" className={buttonClass("primary", "lg", "w-full")} disabled={busy} onClick={() => void run()}><Box className="h-4 w-4" aria-hidden />Compress</button>
                  <ShortcutHint action="compress" />
                </div>
              </div>
            </Panel>
            <AdvancedPanel summary={advancedSummary || undefined}>
              <div className="grid gap-4 px-4 pb-4 sm:px-5">
                <SelectField label="Effort" value={settings.effort} onChange={(effort) => update({ effort })} options={[{ value: 0, label: "Fast" }, { value: 1, label: "Normal" }, { value: 2, label: "Thorough (slower, a little better)" }]} />
                {codecs.has("uastc") && <SelectField label="UASTC size reduction (RDO)" value={settings.rdo} onChange={(rdo) => update({ rdo })} hint="Lets UASTC files compress smaller for download, at some cost in quality. Much slower." options={[{ value: 0, label: "Off" }, { value: 0.5, label: "Light" }, { value: 1, label: "Medium" }, { value: 3, label: "Strong" }]} />}
                <SelectField<Rounding> label="Round the sides to" value={settings.rounding} onChange={(rounding) => update({ rounding })} hint="GPUs read these formats in 4 × 4 blocks, and three.js warns about other sizes. Older iPhones need powers of two." options={[{ value: "four", label: "A multiple of 4 (recommended)" }, { value: "pow2", label: "A power of two (256, 512, 1024 …)" }, { value: "none", label: "Keep the exact size" }]} />
                <SwitchField label="Tiling texture" hint="Mipmaps wrap around the edges, so a repeating texture doesn’t show seams in the distance." checked={settings.tiling} onChange={(tiling) => update({ tiling })} />
                {!glb && <SwitchField label="Flip vertically" hint="three.js shows KTX2 files upside down on its built-in shapes (planes, boxes). glTF models don’t need this." checked={settings.flipY} onChange={(flipY) => update({ flipY })} />}
              </div>
            </AdvancedPanel>
          </fieldset>
        </div>
      )}

      {busy && <JobProgressBar progress={job.progress} onCancel={job.cancel} />}
      {failed.length > 0 && <ErrorNote>{failed.length === 1 ? "One image was skipped" : `${failed.length} images were skipped`}: {failed.map((item) => `${item.name} (${item.message})`).join("; ")}</ErrorNote>}
      {images && images.length > 0 && (
        <ResultList title="KTX2 textures" onDownloadAll={() => void downloadZip()} downloadAllBusy={zipping} footer={gpuNote}
          items={images.map((image) => ({
            id: image.name, name: image.name, before: image.before, after: image.after,
            detail: [`${image.width} × ${image.height}`, CODEC_LABELS[image.codec], image.srgb ? "sRGB" : "linear", image.levels > 1 ? `${image.levels} mip levels` : "no mipmaps", dB(image.psnr), image.width !== image.sourceWidth || image.height !== image.sourceHeight ? `resized from ${image.sourceWidth} × ${image.sourceHeight}` : ""].filter(Boolean).join(" · "),
            onDownload: () => downloadBlob(new Blob([image.bytes as BlobPart], { type: "image/ktx2" }), image.name),
          }))} />
      )}
      {model && (
        <ResultList title="GLB with KTX2 textures" footer={gpuNote}
          items={[{ id: model.name, name: model.name, before: model.before, after: model.after, detail: `${model.textures.filter((texture) => texture.codec).length} of ${model.textures.length} textures compressed · needs KHR_texture_basisu`, onDownload: () => downloadBlob(new Blob([model.bytes as BlobPart], { type: "model/gltf-binary" }), model.name) }]} />
      )}
      {(images?.length || model) && (
        <Panel title="Load it in three.js">
          <pre className="overflow-x-auto rounded-xl bg-muted p-3 text-[12px] leading-relaxed"><code>{model ? `import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";

// Copy three/examples/jsm/libs/basis/ to your site's /basis/ folder.
const ktx2 = new KTX2Loader().setTranscoderPath("/basis/").detectSupport(renderer);
const gltf = await new GLTFLoader().setKTX2Loader(ktx2).loadAsync("${model.name}");
scene.add(gltf.scene);` : `import { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";

// Copy three/examples/jsm/libs/basis/ to your site's /basis/ folder.
const ktx2 = new KTX2Loader().setTranscoderPath("/basis/").detectSupport(renderer);
const texture = await ktx2.loadAsync("${images![0].name}");
// The file says whether it's sRGB or linear; three.js sets texture.colorSpace from it.
material.map = texture;`}</code></pre>
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">Babylon.js and PlayCanvas load .ktx2 files directly. Unity needs the KTX for Unity package.</p>
        </Panel>
      )}
    </div>
  );
}
