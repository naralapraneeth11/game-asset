"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FileImage, ImageDown, LoaderCircle, Plus, X } from "lucide-react";
import { AdvancedPanel } from "@/components/tool/AdvancedPanel";
import { DropZone } from "@/components/tool/DropZone";
import { PresetPicker } from "@/components/tool/PresetPicker";
import { ResultList } from "@/components/tool/ResultList";
import { buttonClass } from "@/components/tool/buttons";
import { formatBytes } from "@/lib/format";
import { cn } from "@/lib/utils";
import { createZip, downloadBlob } from "@/tools/local-files/download";
import { Compare, type ComparePreview } from "@/tools/game-kit/Compare";
import { ErrorNote, FileBar, JobProgressBar, Panel, SelectField, ShortcutHint, SwitchField, inputClass, useToolShortcuts } from "@/tools/game-kit/ui";
import { useWorkerJob } from "@/tools/game-kit/useWorkerJob";
import { KIND_LABELS, kindFromName, uniqueNames, type Kind } from "@/tools/ktx2/ktx2";
import { DDS_DEFAULTS, DDS_LIMITS, FORMATS, FORMAT_ORDER, isTwoChannel, measuredChannels, type Channel, type DdsSettings, type Quality } from "./dds";
import type { DdsFormat, DdsInfo } from "./engine";
import type { DdsRequest, DdsResult, Exported } from "./dds.worker";
import { useDdsEncoder, type EncodedTexture } from "./useDdsEncoder";

/** Which page this is: both directions, images to DDS, or DDS to images. */
export type DdsMode = "auto" | "to-dds" | "from-dds";

const IMAGE_ACCEPT = "image/png,image/jpeg,image/webp,image/bmp,.png,.jpg,.jpeg,.webp,.bmp,.tga";
const DDS_ACCEPT = ".dds,image/vnd-ms.dds,image/x-dds";
const workerFactory = () => new Worker(new URL("./dds.worker.ts", import.meta.url), { type: "module" });
const isDds = (file: File) => /\.dds$/i.test(file.name);
const isImage = (file: File) => /^image\/(png|jpeg|webp|bmp)$/.test(file.type) || /\.(png|jpe?g|webp|bmp|tga)$/i.test(file.name);
const KINDS: { value: Kind; label: string }[] = (Object.keys(KIND_LABELS) as Kind[]).map((value) => ({ value, label: KIND_LABELS[value] }));
const KIND_NAMES: Record<DdsInfo["kind"], string> = { texture: "Texture", cube: "Cube map", volume: "Volume", array: "Texture array", "cube-array": "Cube map array", "partial-cube": "Partial cube map" };
const dB = (value: number) => value === Infinity ? "lossless" : `PSNR ${value.toFixed(1)} dB`;

interface Item { id: string; file: File; kind: Kind }
let nextId = 0;

/** What Auto will pick, before the image is read. */
function expected(kind: Kind, settings: DdsSettings): string {
  if (settings.format !== "auto") return FORMATS[settings.format].label;
  if (kind === "normal") return "BC5";
  if (kind === "data") return settings.legacy ? "BC4 if gray, else BC1 or BC3" : "BC4 if gray, else BC7";
  return settings.legacy ? "BC1, or BC3 with alpha" : "BC7";
}

function ImagesToDds({ initial, onReset, mode }: { initial: File[]; onReset: () => void; mode: DdsMode }) {
  const [items, setItems] = useState<Item[]>(() => initial.map((file) => ({ id: `d${nextId++}`, file, kind: kindFromName(file.name) })));
  const [settings, setSettings] = useState<DdsSettings>(DDS_DEFAULTS);
  const [textures, setTextures] = useState<EncodedTexture[] | null>(null);
  const [failed, setFailed] = useState<{ name: string; message: string }[]>([]);
  const [selected, setSelected] = useState(0);
  const [preview, setPreview] = useState<(ComparePreview & { psnr: number }) | null>(null);
  const [zipping, setZipping] = useState(false);
  const addInput = useRef<HTMLInputElement>(null);
  const encoder = useDdsEncoder(workerFactory);
  const previewJob = useWorkerJob<DdsRequest, DdsResult>(workerFactory, "The preview couldn’t be made.");
  const { run: runPreview } = previewJob;

  const clear = () => { setTextures(null); setFailed([]); setPreview(null); };
  const update = (patch: Partial<DdsSettings>) => { setSettings((current) => ({ ...current, ...patch })); clear(); };
  const add = (files: File[]) => {
    clear();
    setItems((current) => [...current, ...files.filter(isImage).map((file) => ({ id: `d${nextId++}`, file, kind: kindFromName(file.name) }))].slice(0, DDS_LIMITS.files));
  };

  const run = useCallback(async () => {
    if (encoder.busy || !items.length) return;
    clear();
    const result = await encoder.run(items.map((item) => item.file), items.map((item) => item.kind), settings);
    if (!result) return;
    const names = uniqueNames(result.textures.map((texture) => texture.name));
    setTextures(result.textures.map((texture, index) => ({ ...texture, name: names[index] })));
    setFailed(result.failed);
    setSelected(0);
  }, [encoder, items, settings]);
  useToolShortcuts(() => void run(), encoder.cancel, encoder.busy);

  const chosen = textures?.[selected];
  const chosenFile = chosen ? items[chosen.index]?.file : undefined;
  useEffect(() => {
    if (!chosen || !chosenFile) return;
    let stale = false;
    setPreview(null);
    void runPreview({ mode: "preview", file: chosenFile, dds: chosen.bytes.slice(), settings: { ...settings, legacy: chosen.legacy }, channels: measuredChannels(chosen.resolved.format, chosen.alpha) }, "Decoding").then((result) => { if (!stale && result && "preview" in result) setPreview(result.preview); });
    return () => { stale = true; };
    // settings only set the size, which is fixed for these results.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chosen, chosenFile, runPreview]);

  const downloadZip = async () => {
    if (!textures) return;
    setZipping(true);
    try { downloadBlob(await createZip(textures.map((texture) => ({ name: texture.name, blob: new Blob([texture.bytes as BlobPart], { type: "image/vnd-ms.dds" }) }))), "textures-dds.zip"); }
    finally { setZipping(false); }
  };

  const busy = encoder.busy;
  const remove = () => { encoder.cancel(); clear(); onReset(); };
  const advanced = [settings.rounding === "pow2" ? "Power of two" : settings.rounding === "none" ? "Exact size" : "", settings.cutout ? "Cutout alpha" : "", settings.tiling ? "Tiling" : ""].filter(Boolean).join(" · ");
  const formatOptions = [{ value: "auto" as const, label: "Auto (by texture type)" }, ...FORMAT_ORDER.map((format) => ({ value: format, label: `${FORMATS[format].label}${FORMATS[format].legacy ? "" : " · DX10 only"}`, disabled: settings.legacy && !FORMATS[format].legacy }))];

  return (
    <div className="space-y-5">
      <FileBar name={items.length === 1 ? items[0].file.name : `${items.length} textures`} detail={formatBytes(items.reduce((sum, item) => sum + item.file.size, 0))} onRemove={remove} />
      {encoder.error && <ErrorNote>{encoder.error}</ErrorNote>}
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="grid min-w-0 gap-5">
          <Panel title="Textures" actions={<button type="button" className={buttonClass("ghost", "sm")} onClick={() => addInput.current?.click()} disabled={busy}><Plus className="h-3.5 w-3.5" aria-hidden />Add images</button>}>
            <input ref={addInput} type="file" accept={IMAGE_ACCEPT} multiple hidden onChange={(event) => { add(Array.from(event.target.files ?? [])); event.target.value = ""; }} />
            <ul className="grid gap-2">
              {items.map((item) => (
                <li key={item.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl border-2 border-border px-3 py-2">
                  <div className="min-w-0 flex-[1_1_10rem]">
                    <p className="truncate text-sm font-medium">{item.file.name}</p>
                    <p className="text-xs text-muted-foreground">{formatBytes(item.file.size)} · {expected(item.kind, settings)}</p>
                  </div>
                  <select className={cn(inputClass, "h-9 w-auto min-w-[10.5rem] text-[13px]")} aria-label={`Type of texture for ${item.file.name}`} value={item.kind} disabled={busy} onChange={(event) => { const kind = event.target.value as Kind; setItems((current) => current.map((entry) => entry.id === item.id ? { ...entry, kind } : entry)); clear(); }}>
                    {KINDS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                  </select>
                  <button type="button" className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50" aria-label={`Remove ${item.file.name}`} disabled={busy || items.length === 1} onClick={() => { setItems((current) => current.filter((entry) => entry.id !== item.id)); clear(); }}><X className="h-4 w-4" aria-hidden /></button>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-xs leading-relaxed text-muted-foreground">The type is guessed from each file name. Color is filtered in linear light and marked sRGB; normal maps keep unit length in every mip level; data maps stay exactly as stored.</p>
          </Panel>

          {textures && textures.length > 0 && (
            <Panel title="Compare" actions={previewJob.busy ? <span className="flex items-center gap-1.5 text-xs text-muted-foreground"><LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden />Decoding</span> : null}>
              <div className="grid gap-3">
                {textures.length > 1 && <SelectField label="Texture" value={selected} onChange={setSelected} options={textures.map((texture, index) => ({ value: index, label: texture.name }))} />}
                {previewJob.error ? <ErrorNote>{previewJob.error}</ErrorNote> : preview ? <Compare preview={preview} label="DDS" /> : <div className="grid aspect-[16/9] place-items-center rounded-xl border-2 border-border bg-muted"><LoaderCircle className="h-5 w-5 animate-spin text-muted-foreground" aria-hidden /></div>}
                {chosen && <p className="text-xs leading-relaxed text-muted-foreground">Decoded from the DDS file{chosen.resolved.format === "bc5" ? "; BC5 keeps red and green, and engines rebuild blue for normal maps" : chosen.resolved.format === "bc4" ? "; BC4 keeps one channel, shown here in red" : ""}.</p>}
              </div>
            </Panel>
          )}
        </div>

        <fieldset disabled={busy} className="grid min-w-0 gap-5">
          <legend className="sr-only">DDS settings</legend>
          <Panel title="DDS">
            <div className="grid gap-4">
              <SelectField<"auto" | DdsFormat> label="Format" value={settings.format} onChange={(format) => update({ format })} options={formatOptions} hint={settings.format === "auto" ? "BC7 for color, BC5 for normal maps, BC4 for grayscale masks." : FORMATS[settings.format].detail} />
              <div className="grid gap-1.5">
                <p className="text-[13px] font-medium text-foreground/85">Quality</p>
                <PresetPicker size="sm" label="Quality" value={settings.quality} onChange={(value) => value !== null && update({ quality: value as Quality })} options={[{ value: 0, label: "Fast" }, { value: 1, label: "Normal" }, { value: 2, label: "High" }]} />
                <p className="text-xs leading-relaxed text-muted-foreground">{["Quick drafts.", "Matches desktop tools at their usual settings.", "A little better again, and about three times slower."][settings.quality]}</p>
              </div>
              <SwitchField label="Legacy header (DX9)" hint="For older games and tools that can’t read DX10 headers, such as Skyrim LE or Fallout 3. BC7 and sRGB need DX10." checked={settings.legacy} onChange={(legacy) => update({ legacy, format: legacy && settings.format !== "auto" && !FORMATS[settings.format].legacy ? "auto" : settings.format })} />
              <SwitchField label="Mark color as sRGB" hint="Tells the engine to treat color as sRGB. Turn off if a game expects plain UNORM formats." checked={settings.srgb && !settings.legacy} disabled={settings.legacy} onChange={(srgb) => update({ srgb })} />
              <SelectField label="Largest side" value={settings.maxSize} onChange={(maxSize) => update({ maxSize })} options={[{ value: 0, label: "Keep the size" }, ...[8192, 4096, 2048, 1024, 512, 256].map((size) => ({ value: size, label: `${size} px` }))]} />
              <SwitchField label="Mipmaps" hint="Smaller copies for distant surfaces. Leave on unless it’s UI or pixel art." checked={settings.mipmaps} onChange={(mipmaps) => update({ mipmaps })} />
              <div>
                <button type="button" className={buttonClass("primary", "lg", "w-full")} disabled={busy} onClick={() => void run()}><FileImage className="h-4 w-4" aria-hidden />Convert to DDS</button>
                <ShortcutHint action="convert" />
              </div>
            </div>
          </Panel>
          <AdvancedPanel summary={advanced || undefined}>
            <div className="grid gap-4 px-4 pb-4 sm:px-5">
              <SelectField label="Round the sides to" value={settings.rounding} onChange={(rounding) => update({ rounding })} hint="Direct3D needs block formats to be a multiple of 4 wide and high. Some older games need powers of two." options={[{ value: "four", label: "A multiple of 4 (recommended)" }, { value: "pow2", label: "A power of two (256, 512, 1024 …)" }, { value: "none", label: "Keep the exact size" }]} />
              <SwitchField label="Cutout alpha" hint="For alpha-tested leaves, grass and fences: keeps them from thinning out in the distance." checked={settings.cutout} onChange={(cutout) => update({ cutout })} />
              <SwitchField label="Tiling texture" hint="Mipmaps wrap around the edges, so repeating textures don’t show seams in the distance." checked={settings.tiling} onChange={(tiling) => update({ tiling })} />
            </div>
          </AdvancedPanel>
        </fieldset>
      </div>

      {busy && <JobProgressBar progress={encoder.progress} onCancel={encoder.cancel} />}
      {failed.length > 0 && <ErrorNote>{failed.length === 1 ? "One image was skipped" : `${failed.length} images were skipped`}: {failed.map((item) => `${item.name} (${item.message})`).join("; ")}</ErrorNote>}
      {textures && textures.length > 0 && (
        <ResultList title="DDS textures" onDownloadAll={() => void downloadZip()} downloadAllBusy={zipping}
          footer={mode !== "from-dds" ? "Every file is decoded again after writing, and the quality figure compares it with the image you dropped." : undefined}
          items={textures.map((texture) => ({
            id: texture.name, name: texture.name, before: texture.before, after: texture.bytes.length,
            detail: [`${texture.width} × ${texture.height}`, FORMATS[texture.resolved.format].label, texture.resolved.srgb ? "sRGB" : "", texture.legacy ? "DX9 header" : "DX10 header", texture.mips > 1 ? `${texture.mips} mip levels` : "no mipmaps", dB(texture.psnr), texture.width !== texture.sourceWidth || texture.height !== texture.sourceHeight ? `resized from ${texture.sourceWidth} × ${texture.sourceHeight}` : ""].filter(Boolean).join(" · "),
            onDownload: () => downloadBlob(new Blob([texture.bytes as BlobPart], { type: "image/vnd-ms.dds" }), texture.name),
          }))} />
      )}
    </div>
  );
}

function PixelView({ bitmap, width, height }: { bitmap: ImageBitmap; width: number; height: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [zoom, setZoom] = useState(0);
  useEffect(() => {
    const target = canvas.current;
    if (!target) return;
    target.width = bitmap.width; target.height = bitmap.height;
    const context = target.getContext("2d")!;
    context.clearRect(0, 0, bitmap.width, bitmap.height);
    context.drawImage(bitmap, 0, 0);
  }, [bitmap]);
  return (
    <div className="grid gap-2">
      <div className={cn("max-h-[560px] overflow-auto rounded-xl border-2 border-border bg-[repeating-conic-gradient(var(--muted)_0_25%,transparent_0_50%)] bg-[length:16px_16px]", !zoom && "grid place-items-center")}>
        <canvas ref={canvas} className={cn("mx-auto block", !zoom && "h-auto max-h-[520px] w-auto max-w-full")} style={{ imageRendering: zoom >= 2 || (!zoom && width < 128) ? "pixelated" : "auto", ...(zoom ? { width: width * zoom, height: height * zoom, maxWidth: "none" } : { width: Math.max(width, Math.min(256, 256 * (width / height))) }) }} aria-label="The decoded texture" />
      </div>
      <div className="flex gap-1" role="group" aria-label="Zoom">
        {[[0, "Fit"], [1, "100%"], [2, "200%"], [4, "400%"]].map(([value, label]) => (
          <button key={value} type="button" aria-pressed={zoom === value} className={buttonClass(zoom === value ? "secondary" : "ghost", "sm")} onClick={() => setZoom(value as number)}>{label}</button>
        ))}
      </div>
    </div>
  );
}

function DdsViewer({ files, onReset }: { files: File[]; onReset: () => void }) {
  const [current, setCurrent] = useState(0);
  const [layer, setLayer] = useState(0);
  const [mip, setMip] = useState(0);
  const [channel, setChannel] = useState<Channel>("rgba");
  const [rebuild, setRebuild] = useState(true);
  const [shown, setShown] = useState<{ info: DdsInfo; bitmap: ImageBitmap; width: number; height: number } | null>(null);
  const [type, setType] = useState<"png" | "tga">("png");
  const [allMips, setAllMips] = useState(false);
  const [exported, setExported] = useState<{ files: Exported[]; failed: { name: string; message: string }[] } | null>(null);
  const [zipping, setZipping] = useState(false);
  const inspect = useWorkerJob<DdsRequest, DdsResult>(workerFactory, "This DDS file couldn’t be read.");
  const convert = useWorkerJob<DdsRequest, DdsResult>(workerFactory, "The DDS files couldn’t be converted.");
  const { run: runInspect } = inspect;
  const file = files[current];
  const info = shown?.info;
  const twoChannel = !!info && isTwoChannel(info.format);

  useEffect(() => {
    let stale = false;
    const timer = setTimeout(() => {
      void runInspect({ mode: "inspect", file, layer, mip, channel, rebuildZ: rebuild && channel !== "a" }, "Reading").then((result) => {
        if (stale || !result || !("inspected" in result)) return;
        setShown(result.inspected);
        // A file that turns out to be two-channel gets its blue rebuilt; others ignore the switch.
      });
    }, 60);
    return () => { stale = true; clearTimeout(timer); };
  }, [file, layer, mip, channel, rebuild, runInspect]);

  const pick = (index: number) => { setCurrent(index); setLayer(0); setMip(0); setShown(null); };
  const run = useCallback(async () => {
    if (convert.busy) return;
    setExported(null);
    const result = await convert.run({ mode: "export", files, type, mips: allMips, rebuildZ: rebuild }, "Converting");
    if (result && "exported" in result) setExported({ files: result.exported, failed: result.failed });
  }, [allMips, convert, files, rebuild, type]);
  useToolShortcuts(() => void run(), convert.cancel, convert.busy);

  const downloadZip = async () => {
    if (!exported) return;
    setZipping(true);
    try { downloadBlob(await createZip(exported.files.map(({ name, blob }) => ({ name, blob }))), `dds-to-${type}.zip`); }
    finally { setZipping(false); }
  };
  const layerLabel = (index: number) => info?.kind === "cube" || info?.kind === "partial-cube" ? ["+X right", "−X left", "+Y up", "−Y down", "+Z front", "−Z back"][index] ?? `Face ${index + 1}` : info?.kind === "volume" ? `Slice ${index + 1}` : info?.kind === "cube-array" ? `Cube ${Math.floor(index / 6) + 1}, face ${(index % 6) + 1}` : `Layer ${index + 1}`;

  return (
    <div className="space-y-5">
      <FileBar name={files.length === 1 ? file.name : `${files.length} DDS files`} busy={inspect.busy} detail={info ? `${info.format} · ${info.width} × ${info.height}` : "Reading…"} onRemove={onReset} />
      {inspect.error && <ErrorNote>{inspect.error}</ErrorNote>}
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
        <Panel title="Preview" actions={inspect.busy ? <span className="flex items-center gap-1.5 text-xs text-muted-foreground"><LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden />Decoding</span> : null}>
          <div className="grid gap-3">
            {files.length > 1 && <SelectField label="File" value={current} onChange={pick} options={files.map((item, index) => ({ value: index, label: item.name }))} />}
            {info && (
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-[13px] sm:grid-cols-3" aria-label="About this file">
                {[["Format", info.format], ["Size", `${info.width} × ${info.height}${info.depth > 1 ? ` × ${info.depth}` : ""}`], ["Mip levels", String(info.mips)], ["Type", `${KIND_NAMES[info.kind]}${info.layers > 1 && info.kind !== "volume" ? ` · ${info.layers}` : ""}`], ["Header", info.dx10 ? "DX10" : "DX9 (legacy)"], ["Color", info.hdr ? "HDR (shown clipped to 0–1)" : info.srgb ? "sRGB" : "Linear or unmarked"]].map(([label, value]) => (
                  <div key={label} className="min-w-0"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="truncate font-medium" title={value}>{value}</dd></div>
                ))}
              </dl>
            )}
            {shown ? <PixelView bitmap={shown.bitmap} width={shown.width} height={shown.height} /> : <div className="grid aspect-[16/9] place-items-center rounded-xl border-2 border-border bg-muted"><LoaderCircle className="h-5 w-5 animate-spin text-muted-foreground" aria-hidden /></div>}
            {info && (
              <div className="grid gap-3 sm:grid-cols-3">
                <SelectField<Channel> label="Channels" value={channel} onChange={setChannel} options={[{ value: "rgba", label: "Color and alpha" }, { value: "rgb", label: "Color only" }, { value: "r", label: "Red" }, { value: "g", label: "Green" }, { value: "b", label: "Blue" }, { value: "a", label: "Alpha" }]} />
                <SelectField label="Mip level" value={mip} onChange={setMip} options={Array.from({ length: info.mips }, (_, index) => ({ value: index, label: `${index} · ${Math.max(1, info.width >> index)} × ${Math.max(1, info.height >> index)}` }))} />
                {info.layers > 1 && <SelectField label={info.kind === "volume" ? "Slice" : info.kind.includes("cube") ? "Face" : "Layer"} value={layer} onChange={setLayer} options={Array.from({ length: info.layers }, (_, index) => ({ value: index, label: layerLabel(index) }))} />}
              </div>
            )}
            {twoChannel && <SwitchField label="Rebuild blue for normal maps" hint="BC5 and ATI2 store only red and green (X and Y); blue is worked out from them, as engines do." checked={rebuild} onChange={setRebuild} />}
          </div>
        </Panel>
        <fieldset disabled={convert.busy} className="grid min-w-0 gap-5">
          <legend className="sr-only">Export settings</legend>
          <Panel title="Export">
            <div className="grid gap-4">
              <div className="grid gap-1.5">
                <p className="text-[13px] font-medium text-foreground/85">Save as</p>
                <PresetPicker size="sm" label="Save as" value={type} onChange={(value) => { if (value) { setType(value as "png" | "tga"); setExported(null); } }} options={[{ value: "png", label: "PNG" }, { value: "tga", label: "TGA" }]} />
                <p className="text-xs leading-relaxed text-muted-foreground">Both keep the color under transparent pixels exactly, which matters for normal maps with specular in alpha.</p>
              </div>
              <SwitchField label="Every mip level" hint="Also save the smaller levels the file holds, named _mip1, _mip2 …" checked={allMips} onChange={(value) => { setAllMips(value); setExported(null); }} />
              <p className="text-xs leading-relaxed text-muted-foreground">Cube maps save one image per face (_px, _nx …), arrays one per layer and volumes one per slice.</p>
              <div>
                <button type="button" className={buttonClass("primary", "lg", "w-full")} disabled={convert.busy} onClick={() => void run()}><ImageDown className="h-4 w-4" aria-hidden />Convert to {type.toUpperCase()}</button>
                <ShortcutHint action="convert" />
              </div>
            </div>
          </Panel>
        </fieldset>
      </div>
      {convert.busy && <JobProgressBar progress={convert.progress} onCancel={convert.cancel} />}
      {convert.error && <ErrorNote>{convert.error}</ErrorNote>}
      {exported && exported.failed.length > 0 && <ErrorNote>Skipped: {exported.failed.map((item) => `${item.name} (${item.message})`).join("; ")}</ErrorNote>}
      {exported && (
        <ResultList title={`${type.toUpperCase()} images`} compare={false} onDownloadAll={() => void downloadZip()} downloadAllBusy={zipping}
          items={exported.files.map((item) => ({ id: item.name, name: item.name, before: 0, after: item.blob.size, onDownload: () => downloadBlob(item.blob, item.name) }))} />
      )}
    </div>
  );
}

export default function DdsConverter({ mode = "auto" }: { mode?: DdsMode }) {
  const [images, setImages] = useState<File[] | null>(null);
  const [dds, setDds] = useState<File[] | null>(null);
  const [notice, setNotice] = useState("");
  const accept = mode === "to-dds" ? IMAGE_ACCEPT : mode === "from-dds" ? DDS_ACCEPT : `${IMAGE_ACCEPT},${DDS_ACCEPT}`;
  const reset = () => { setImages(null); setDds(null); setNotice(""); };

  const take = (dropped: File[]) => {
    const ddsFiles = dropped.filter(isDds), imageFiles = dropped.filter(isImage);
    const wantDds = mode === "from-dds" || (mode === "auto" && ddsFiles.length > 0 && ddsFiles.length >= imageFiles.length);
    const chosen = (wantDds ? ddsFiles : imageFiles).slice(0, DDS_LIMITS.files);
    const left = dropped.length - chosen.length;
    if (!chosen.length) {
      setNotice(mode === "from-dds" ? "Drop .dds files here. To make DDS files from images, use the DDS Converter." : mode === "to-dds" ? "Drop PNG, JPEG, WebP, BMP or TGA images. To open DDS files, use DDS to PNG." : "Drop images or .dds files.");
      return;
    }
    setNotice(left ? `${left} ${left === 1 ? "file was" : "files were"} left out${dropped.length > DDS_LIMITS.files ? ` (up to ${DDS_LIMITS.files} at a time)` : wantDds ? " because they aren’t DDS files" : " because they aren’t images this page converts"}.` : "");
    if (wantDds) setDds(chosen); else setImages(chosen);
  };

  const title = mode === "from-dds" ? "Drop DDS files" : mode === "to-dds" ? "Drop textures to convert to DDS" : "Drop images or DDS files";
  const hint = mode === "from-dds" ? "BC1–BC7 (DXT1, DXT5 …), uncompressed and HDR formats, cube maps, arrays and volumes" : mode === "to-dds" ? "PNG, JPEG, WebP, BMP or TGA, up to 64 at once" : "Images become DDS; DDS files open in the viewer and save as PNG or TGA";
  const key = useMemo(() => (images ?? dds ?? []).map((file) => file.name + file.size).join("|"), [images, dds]);

  return (
    <div className="space-y-5">
      {!images && !dds && <DropZone accept={accept} title={title} hint={hint} icon={mode === "from-dds" ? <ImageDown className="h-6 w-6" aria-hidden /> : <FileImage className="h-6 w-6" aria-hidden />} buttonLabel="Choose files" onFiles={take} />}
      {notice && <p className="rounded-2xl border-2 border-border bg-surface-elevated px-4 py-3 text-sm text-muted-foreground" role="status">{notice}</p>}
      {images && <ImagesToDds key={key} initial={images} onReset={reset} mode={mode} />}
      {dds && <DdsViewer key={key} files={dds} onReset={reset} />}
    </div>
  );
}
