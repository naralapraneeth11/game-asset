"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, FileArchive, LoaderCircle, Pause, Play } from "lucide-react";
import { AdvancedPanel } from "@/components/tool/AdvancedPanel";
import { DropZone } from "@/components/tool/DropZone";
import { ResultList } from "@/components/tool/ResultList";
import { buttonClass } from "@/components/tool/buttons";
import { formatBytes } from "@/lib/format";
import { cn } from "@/lib/utils";
import { createZip, downloadBlob } from "@/tools/local-files/download";
import { ErrorNote, FileBar, JobProgressBar, Panel, SelectField, ShortcutHint, SwitchField, inputClass, useToolShortcuts } from "@/tools/game-kit/ui";
import { useWorkerJob } from "@/tools/game-kit/useWorkerJob";
import { SHEET_DEFAULTS, animations, isShown, stem, type AseInfo, type Layout, type SheetOptions } from "./aseprite";
import type { AseRequest, AseResult, ExportOptions, Exported } from "./aseprite.worker";

/** Which page this is, which sets what is exported by default. */
export type AseMode = "auto" | "png" | "gif" | "sheet";

const ACCEPT = ".aseprite,.ase";
const workerFactory = () => new Worker(new URL("./aseprite.worker.ts", import.meta.url), { type: "module" });
const isAse = (file: File) => /\.(aseprite|ase)$/i.test(file.name);
const LAYOUTS: { value: Layout; label: string }[] = [{ value: "packed", label: "Packed (smallest)" }, { value: "grid", label: "Grid" }, { value: "rows", label: "One row per tag" }, { value: "horizontal", label: "Horizontal strip" }, { value: "vertical", label: "Vertical strip" }];
const MODE_LABEL: Record<AseInfo["colorMode"], string> = { rgba: "RGBA", grayscale: "Grayscale", indexed: "Indexed" };

function defaults(mode: AseMode): Omit<ExportOptions, "name" | "layout" | "json" | "gifScale"> {
  if (mode === "png") return { sheet: false, godot: false, gif: false, frames: true };
  if (mode === "gif") return { sheet: false, godot: false, gif: true, frames: false };
  return { sheet: true, godot: mode === "sheet", gif: false, frames: false };
}

/** Layers as Aseprite's panel lists them: top first, each group above its contents. */
function panelOrder(info: AseInfo): { layer: AseInfo["layers"][number]; index: number }[] {
  const out: { layer: AseInfo["layers"][number]; index: number }[] = [];
  const walk = (parent: number) => {
    for (let index = info.layers.length - 1; index >= 0; index--) {
      if (info.layers[index].parent !== parent) continue;
      out.push({ layer: info.layers[index], index });
      if (info.layers[index].type === "group") walk(index);
    }
  };
  walk(-1);
  return out;
}

/** Plays frames by their own durations, in the order the chosen tag plays them. */
function Player({ frames, info, order, onFrame }: { frames: ImageBitmap[]; info: AseInfo; order: number[]; onFrame?: (frame: number) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [zoom, setZoom] = useState(0);
  const [backdrop, setBackdrop] = useState<"checker" | "light" | "dark">("checker");
  const [fit, setFit] = useState(1);
  const frame = order[Math.min(step, order.length - 1)] ?? 0;

  useEffect(() => { setStep(0); }, [order]);
  useEffect(() => {
    if (!playing || order.length < 2) return;
    const timer = setTimeout(() => setStep((current) => (current + 1) % order.length), Math.max(20, info.frames[frame] || 100));
    return () => clearTimeout(timer);
  }, [playing, step, order, frame, info.frames]);
  useEffect(() => {
    const target = canvas.current, bitmap = frames[frame];
    if (!target || !bitmap) return;
    target.width = bitmap.width; target.height = bitmap.height;
    const context = target.getContext("2d")!;
    context.clearRect(0, 0, bitmap.width, bitmap.height);
    context.drawImage(bitmap, 0, 0);
    onFrame?.(frame);
  }, [frame, frames, onFrame]);
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const measure = () => setFit(Math.max(1, Math.floor(Math.min((element.clientWidth - 16) / info.width, 360 / info.height))));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [info.width, info.height]);
  const scale = zoom || fit;
  const background = backdrop === "checker" ? "bg-[repeating-conic-gradient(var(--muted)_0_25%,transparent_0_50%)] bg-[length:16px_16px]" : backdrop === "light" ? "bg-white" : "bg-neutral-900";

  return (
    <div className="grid gap-2">
      <div ref={box} className={cn("grid max-h-[420px] min-h-[180px] place-items-center overflow-auto rounded-xl border-2 border-border p-2", background)}>
        <canvas ref={canvas} className="block" style={{ width: info.width * scale, height: info.height * scale, imageRendering: "pixelated" }} aria-label={`Frame ${frame} of the sprite`} />
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <button type="button" className={buttonClass("ghost", "sm")} aria-label="Previous frame" onClick={() => { setPlaying(false); setStep((current) => (current - 1 + order.length) % order.length); }}><ChevronLeft className="h-4 w-4" aria-hidden /></button>
        <button type="button" className={buttonClass("secondary", "sm")} aria-label={playing ? "Pause" : "Play"} onClick={() => setPlaying((value) => !value)}>{playing ? <Pause className="h-4 w-4" aria-hidden /> : <Play className="h-4 w-4" aria-hidden />}</button>
        <button type="button" className={buttonClass("ghost", "sm")} aria-label="Next frame" onClick={() => { setPlaying(false); setStep((current) => (current + 1) % order.length); }}><ChevronRight className="h-4 w-4" aria-hidden /></button>
        <span className="text-xs tabular-nums text-muted-foreground" aria-live="off">Frame {frame} · {info.frames[frame]} ms</span>
        <div className="ml-auto flex flex-wrap gap-1">
          <select className={cn(inputClass, "h-8 w-auto px-2 text-xs")} aria-label="Zoom" value={zoom} onChange={(event) => setZoom(Number(event.target.value))}>
            <option value={0}>Fit ({fit}×)</option>
            {[1, 2, 4, 8, 16].map((value) => <option key={value} value={value}>{value}×</option>)}
          </select>
          <select className={cn(inputClass, "h-8 w-auto px-2 text-xs")} aria-label="Background" value={backdrop} onChange={(event) => setBackdrop(event.target.value as typeof backdrop)}>
            <option value="checker">Checkerboard</option><option value="light">Light</option><option value="dark">Dark</option>
          </select>
        </div>
      </div>
    </div>
  );
}

function Converter({ file, mode, onReset }: { file: File; mode: AseMode; onReset: () => void }) {
  const [info, setInfo] = useState<AseInfo | null>(null);
  const [frames, setFrames] = useState<ImageBitmap[]>([]);
  const [visible, setVisible] = useState<boolean[] | null>(null);
  const [animation, setAnimation] = useState(-1);
  const [outputs, setOutputs] = useState(() => defaults(mode));
  const [layout, setLayout] = useState<SheetOptions>(SHEET_DEFAULTS);
  const [json, setJson] = useState<"hash" | "array">("hash");
  const [gifScale, setGifScale] = useState(0);
  const [name, setName] = useState(() => stem(file.name));
  const [result, setResult] = useState<{ files: Exported[]; sheet: ImageBitmap | null; sheetSize: [number, number] | null } | null>(null);
  const [zipping, setZipping] = useState(false);
  const opener = useWorkerJob<AseRequest, AseResult>(workerFactory, "This Aseprite file couldn’t be read.");
  const exporter = useWorkerJob<AseRequest, AseResult>(workerFactory, "The sprite couldn’t be converted.");
  const sheetCanvas = useRef<HTMLCanvasElement>(null);
  const { run: runOpen } = opener;

  // Read the file; again (debounced) whenever layers are shown or hidden.
  const visibleKey = visible ? visible.map((value) => (value ? 1 : 0)).join("") : "";
  useEffect(() => {
    let stale = false;
    const timer = setTimeout(() => {
      void runOpen({ mode: "open", file, visible: visibleKey ? visibleKey.split("").map((bit) => bit === "1") : undefined }, "Reading the sprite").then((reply) => {
        if (stale || !reply || !("opened" in reply)) return;
        setInfo(reply.opened.info);
        setFrames(reply.opened.frames);
        setVisible((current) => current ?? reply.opened.info.layers.map((layer) => layer.visible));
      });
    }, visibleKey ? 150 : 0);
    return () => { stale = true; clearTimeout(timer); };
  }, [file, visibleKey, runOpen]);

  useEffect(() => {
    const target = sheetCanvas.current, sheet = result?.sheet;
    if (!target || !sheet) return;
    target.width = sheet.width; target.height = sheet.height;
    target.getContext("2d")!.drawImage(sheet, 0, 0);
  }, [result]);

  const list = useMemo(() => (info ? animations(info, name || "sprite") : []), [info, name]);
  const order = useMemo(() => (animation >= 0 && list[animation] ? list[animation].order : info ? info.frames.map((_, index) => index) : []), [animation, list, info]);
  const clear = () => setResult(null);
  const autoGif = info ? (Math.max(info.width, info.height) <= 64 ? 4 : Math.max(info.width, info.height) <= 160 ? 2 : 1) : 1;

  const run = useCallback(async () => {
    if (!info || !visible || exporter.busy) return;
    setResult(null);
    const reply = await exporter.run({ mode: "export", file, visible, options: { name: name || "sprite", ...outputs, layout, json, gifScale: gifScale || autoGif } }, "Converting");
    if (reply && "exported" in reply) setResult(reply.exported);
  }, [autoGif, exporter, file, gifScale, info, json, layout, name, outputs, visible]);
  useToolShortcuts(() => void run(), exporter.cancel, exporter.busy);

  const downloadZip = async () => {
    if (!result) return;
    setZipping(true);
    try { downloadBlob(await createZip(result.files.map(({ name: fileName, blob }) => ({ name: fileName, blob }))), `${name || "sprite"}.zip`); }
    finally { setZipping(false); }
  };

  const depth = (index: number) => { let level = 0; for (let at = info?.layers[index]?.parent ?? -1; at >= 0; at = info!.layers[at].parent) level++; return level; };
  const toggle = (index: number) => { setVisible((current) => current && current.map((value, at) => (at === index ? !value : value))); clear(); };
  const nothing = !outputs.sheet && !outputs.godot && !outputs.gif && !outputs.frames;
  const busy = exporter.busy;

  return (
    <div className="space-y-5">
      <FileBar name={file.name} busy={opener.busy} detail={info ? `${info.width} × ${info.height} · ${info.frames.length} frame${info.frames.length === 1 ? "" : "s"} · ${info.tags.length} tag${info.tags.length === 1 ? "" : "s"} · ${info.layers.length} layer${info.layers.length === 1 ? "" : "s"} · ${MODE_LABEL[info.colorMode]} · ${formatBytes(file.size)}` : "Reading…"} onRemove={onReset} />
      {opener.error && <ErrorNote>{opener.error}</ErrorNote>}
      {info && visible && (
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
          <div className="grid min-w-0 gap-5">
            <Panel title="Preview" actions={opener.busy ? <span className="flex items-center gap-1.5 text-xs text-muted-foreground"><LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden />Updating</span> : null}>
              <div className="grid gap-3">
                {(info.tags.length > 0 || info.frames.length > 1) && (
                  <SelectField label="Animation" value={animation} onChange={setAnimation} options={[{ value: -1, label: `All frames (${info.frames.length})` }, ...(info.tags.length ? list.map((item, index) => ({ value: index, label: `${item.name} · ${item.order.length} frames${info.tags[index]?.direction !== "forward" ? ` · ${info.tags[index]?.direction === "pingpong" ? "ping-pong" : "reverse"}` : ""}` })) : [])]} />
                )}
                {frames.length > 0 && <Player frames={frames} info={info} order={order} />}
              </div>
            </Panel>
            <Panel title="Layers">
              <ul className="grid gap-1" aria-label="Layers">
                {panelOrder(info).map(({ layer, index }) => (
                  <li key={index} className="flex items-center gap-2 text-sm" style={{ paddingLeft: depth(index) * 18 }}>
                    <input id={`layer-${index}`} type="checkbox" className="h-4 w-4 accent-[var(--accent)]" checked={visible[index] ?? true} disabled={busy} onChange={() => toggle(index)} />
                    <label htmlFor={`layer-${index}`} className={cn("min-w-0 flex-1 truncate", !isShown(info.layers, visible, index) && "text-muted-foreground")}>
                      {layer.name || "(unnamed)"}{layer.type === "group" ? " /" : ""}
                    </label>
                    <span className="shrink-0 text-xs text-muted-foreground">{layer.type === "group" ? "" : [layer.type === "tilemap" ? "tilemap" : "", layer.blend !== "normal" ? layer.blend.replace(/_/g, " ") : "", layer.opacity !== 255 ? `${Math.round((layer.opacity / 255) * 100)}%` : ""].filter(Boolean).join(" · ")}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-xs leading-relaxed text-muted-foreground">Hidden layers are left out of the preview and every export, the way Aseprite does it. Blend modes and opacity are kept.</p>
            </Panel>
            {result?.sheet && result.sheetSize && (
              <Panel title={`Sheet · ${result.sheetSize[0]} × ${result.sheetSize[1]}`}>
                <div className="max-h-[420px] overflow-auto rounded-xl border-2 border-border bg-[repeating-conic-gradient(var(--muted)_0_25%,transparent_0_50%)] bg-[length:16px_16px] p-2">
                  <canvas ref={sheetCanvas} className="block" style={{ width: Math.min(result.sheetSize[0] * Math.max(1, Math.floor(512 / Math.max(...result.sheetSize))), 2048), imageRendering: "pixelated" }} aria-label="The sprite sheet" />
                </div>
              </Panel>
            )}
          </div>

          <fieldset disabled={busy} className="grid min-w-0 gap-5">
            <legend className="sr-only">Export settings</legend>
            <Panel title="Export">
              <div className="grid gap-4">
                <SwitchField label="Sprite sheet + JSON" hint="Aseprite’s JSON format, read by Phaser (createFromAseprite), PixiJS and engine importers." checked={outputs.sheet} onChange={(sheet) => { setOutputs((current) => ({ ...current, sheet })); clear(); }} />
                <SwitchField label="Godot SpriteFrames (.tres)" hint="An animation per tag for AnimatedSprite2D, pointing at the sheet." checked={outputs.godot} onChange={(godot) => { setOutputs((current) => ({ ...current, godot })); clear(); }} />
                <SwitchField label="Animated GIF per tag" hint={info.tags.length ? `${info.tags.length} GIF${info.tags.length === 1 ? "" : "s"}, played in each tag’s direction.` : "One GIF of every frame."} checked={outputs.gif} onChange={(gif) => { setOutputs((current) => ({ ...current, gif })); clear(); }} />
                <SwitchField label="Frame PNGs" hint="Every frame as its own PNG." checked={outputs.frames} onChange={(frames) => { setOutputs((current) => ({ ...current, frames })); clear(); }} />
                <SelectField label="Scale" value={layout.scale} onChange={(scale) => { setLayout((current) => ({ ...current, scale })); clear(); }} hint="Nearest neighbor, so pixels stay crisp. Applies to the sheet and frame PNGs." options={[1, 2, 3, 4, 6, 8].map((value) => ({ value, label: `${value}× · ${info.width * value} × ${info.height * value}` }))} />
                {outputs.gif && <SelectField label="GIF scale" value={gifScale} onChange={(value) => { setGifScale(value); clear(); }} options={[{ value: 0, label: `Auto (${autoGif}×)` }, ...[1, 2, 3, 4, 6, 8].map((value) => ({ value, label: `${value}×` }))]} />}
                <div className="grid gap-1.5">
                  <label htmlFor="ase-name" className="text-[13px] font-medium text-foreground/85">File name</label>
                  <input id="ase-name" className={cn(inputClass, "font-mono")} value={name} onChange={(event) => { setName(event.target.value.replace(/[^A-Za-z0-9._-]/g, "_")); clear(); }} />
                </div>
                <div>
                  <button type="button" className={buttonClass("primary", "lg", "w-full")} disabled={busy || nothing} onClick={() => void run()}><FileArchive className="h-4 w-4" aria-hidden />Convert</button>
                  <ShortcutHint action="convert" />
                </div>
              </div>
            </Panel>
            {(outputs.sheet || outputs.godot) && (
              <AdvancedPanel title="Sheet layout" summary={`${LAYOUTS.find((item) => item.value === layout.layout)!.label} · ${layout.trim ? "trimmed" : "full frames"}`}>
                <div className="grid gap-4 px-4 pb-4 sm:px-5">
                  <SelectField<Layout> label="Layout" value={layout.layout} onChange={(value) => { setLayout((current) => ({ ...current, layout: value })); clear(); }} options={LAYOUTS} />
                  <SelectField label="Padding" value={layout.padding} onChange={(padding) => { setLayout((current) => ({ ...current, padding })); clear(); }} hint="Space between frames, so filtering never mixes neighbors." options={[0, 1, 2, 4].map((value) => ({ value, label: value ? `${value} px` : "None" }))} />
                  <SwitchField label="Trim empty space" hint="Each frame is cut to its pixels; the JSON and .tres say where it sat." checked={layout.trim} onChange={(trim) => { setLayout((current) => ({ ...current, trim })); clear(); }} />
                  <SwitchField label="Merge duplicate frames" hint="Identical frames share one spot on the sheet." checked={layout.merge} onChange={(merge) => { setLayout((current) => ({ ...current, merge })); clear(); }} />
                  {outputs.sheet && <SelectField<"hash" | "array"> label="JSON frames" value={json} onChange={(value) => { setJson(value); clear(); }} hint="Aseprite writes a hash by default; some loaders want an array." options={[{ value: "hash", label: "Hash (Aseprite default)" }, { value: "array", label: "Array" }]} />}
                </div>
              </AdvancedPanel>
            )}
          </fieldset>
        </div>
      )}

      {busy && <JobProgressBar progress={exporter.progress} onCancel={exporter.cancel} />}
      {exporter.error && <ErrorNote>{exporter.error}</ErrorNote>}
      {result && (
        <ResultList title="Converted" compare={false} onDownloadAll={() => void downloadZip()} downloadAllBusy={zipping}
          items={result.files.map((item) => ({ id: item.name, name: item.name, before: 0, after: item.blob.size, detail: item.label, onDownload: () => downloadBlob(item.blob, item.name) }))} />
      )}
      {result && (outputs.sheet || outputs.godot) && (
        <Panel title="Use it in your engine">
          <pre className="overflow-x-auto rounded-xl bg-muted p-3 text-[12px] leading-relaxed"><code>{[
            outputs.sheet ? `// Phaser 3\nthis.load.aseprite("${name}", "${name}.png", "${name}.json");\n// then, in create():\nthis.anims.createFromAseprite("${name}");` : "",
            outputs.sheet ? `// PixiJS 8\nconst sheet = await Assets.load("${name}.json");\nconst sprite = new AnimatedSprite(sheet.animations["${list[0]?.name ?? name}"]);` : "",
            outputs.godot ? `# Godot 4: put ${name}.png and ${name}.tres in the same folder,\n# then set an AnimatedSprite2D's Sprite Frames to ${name}.tres.` : "",
          ].filter(Boolean).join("\n\n")}</code></pre>
        </Panel>
      )}
    </div>
  );
}

export default function AsepriteConverter({ mode = "auto" }: { mode?: AseMode }) {
  const [file, setFile] = useState<File | null>(null);
  const [notice, setNotice] = useState("");
  const take = (files: File[]) => {
    const chosen = files.find(isAse);
    if (!chosen) { setNotice("Drop an .aseprite or .ase file."); return; }
    setNotice(files.length > 1 ? "One sprite at a time; the first Aseprite file was opened." : "");
    setFile(chosen);
  };
  const title = mode === "gif" ? "Drop an Aseprite file to make GIFs" : mode === "png" ? "Drop an Aseprite file to save PNGs" : mode === "sheet" ? "Drop an Aseprite file to make a sprite sheet" : "Drop an Aseprite file";
  return (
    <div className="space-y-5">
      {!file && <DropZone accept={ACCEPT} multiple={false} title={title} hint=".aseprite or .ase, with layers, tags, slices, indexed color and tilemaps" icon={<FileArchive className="h-6 w-6" aria-hidden />} buttonLabel="Choose a file" onFiles={take} />}
      {notice && <p className="rounded-2xl border-2 border-border bg-surface-elevated px-4 py-3 text-sm text-muted-foreground" role="status">{notice}</p>}
      {file && <Converter key={file.name + file.size} file={file} mode={mode} onReset={() => { setFile(null); setNotice(""); }} />}
    </div>
  );
}
