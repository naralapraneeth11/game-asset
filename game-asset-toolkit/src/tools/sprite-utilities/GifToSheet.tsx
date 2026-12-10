"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Clapperboard, Film, Grid2X2, Pause, Play } from "lucide-react";
import { DropZone } from "@/components/tool/DropZone";
import { ResultList } from "@/components/tool/ResultList";
import { buttonClass } from "@/components/tool/buttons";
import { formatBytes } from "@/lib/format";
import { cn } from "@/lib/utils";
import { createZip, downloadBlob } from "@/tools/local-files/download";
import { ErrorNote, Field, FileBar, JobProgressBar, NumberField, Panel, SelectField, SwitchField, inputClass } from "@/tools/game-kit/ui";
import { useWorkerJob } from "@/tools/game-kit/useWorkerJob";
import { everyNth, keptDurations, safeName, sheetLayout, unionBounds, type Rect } from "./frames";
import { SHEET_DEFAULTS, SPRITE_LIMITS, VIDEO_DEFAULTS, type SheetInfo, type SheetOptions, type SheetReply, type SheetRequest, type SheetResult, type VideoOptions } from "./types";

const ACCEPT = ".gif,.webp,.png,.apng,.mp4,.m4v,.webm,.mov,image/gif,image/webp,image/png,image/apng,video/mp4,video/webm,video/quicktime";
const SCALES = [0.25, 0.5, 1, 2, 3, 4].map((value) => ({ value, label: value === 1 ? "100% · original" : value > 1 ? `${value * 100}% · crisp pixels` : `${value * 100}%` }));
const SPEEDS = [0.25, 0.5, 1, 2].map((value) => ({ value, label: `${value}×` }));
const KIND_NAMES = { gif: "GIF", webp: "animated WebP", apng: "animated PNG", video: "video" } as const;

type Settings = Omit<SheetOptions, "kept" | "name" | "crop"> & { name: string; cropToContent: boolean };

/** Plays the kept frames with their timing, from the small copies the worker made. */
function AnimationPreview({ info, kept, holds, crop, speed, playing }: { info: SheetInfo; kept: number[]; holds: number[]; crop: Rect | null; speed: number; playing: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [frame, setFrame] = useState(0);
  // The nearest small copy at or before a frame (all frames have one unless there are very many).
  const previewFor = (index: number) => {
    let best = 0;
    for (let i = 0; i < info.previewFrames.length && info.previewFrames[i] <= index; i++) best = i;
    return info.previews[best];
  };
  useEffect(() => { setFrame(0); }, [kept]);
  useEffect(() => {
    if (!playing || kept.length < 2) return;
    const timer = setTimeout(() => setFrame((current) => (current + 1) % kept.length), Math.max(16, (holds[frame] ?? 100) / speed));
    return () => clearTimeout(timer);
  }, [playing, frame, kept, holds, speed]);
  useEffect(() => {
    const element = canvas.current, bitmap = kept.length ? previewFor(kept[Math.min(frame, kept.length - 1)]) : null;
    if (!element || !bitmap) return;
    const region = crop ?? { x: 0, y: 0, w: info.width, h: info.height };
    const scale = bitmap.width / info.width;
    element.width = Math.max(1, Math.round(region.w * scale));
    element.height = Math.max(1, Math.round(region.h * scale));
    const context = element.getContext("2d");
    if (!context) return;
    context.imageSmoothingEnabled = false;
    context.clearRect(0, 0, element.width, element.height);
    context.drawImage(bitmap, region.x * scale, region.y * scale, region.w * scale, region.h * scale, 0, 0, element.width, element.height);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frame, kept, crop, info]);
  return (
    <div className="flex h-[min(46vh,380px)] items-center justify-center rounded-xl border-2 border-border bg-[conic-gradient(var(--muted)_25%,transparent_0_50%,var(--muted)_0_75%,transparent_0)] bg-[length:16px_16px] p-4">
      <canvas ref={canvas} role="img" aria-label={`Animation preview, frame ${frame + 1} of ${kept.length}`} className="max-h-full max-w-full [image-rendering:pixelated]" style={{ width: "100%", height: "100%", objectFit: "contain" }} />
    </div>
  );
}

/** A thumbnail of one frame in the strip. */
function Thumb({ bitmap, index, kept, onToggle }: { bitmap: ImageBitmap; index: number; kept: boolean; onToggle: (index: number, range: boolean) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    element.width = bitmap.width; element.height = bitmap.height;
    const context = element.getContext("2d");
    context?.drawImage(bitmap, 0, 0);
  }, [bitmap]);
  return (
    <button type="button" aria-pressed={kept} aria-label={`Frame ${index + 1}${kept ? ", kept" : ", left out"}`} onClick={(event) => onToggle(index, event.shiftKey)}
      className={cn("group relative flex aspect-square items-center justify-center overflow-hidden rounded-lg border-2 bg-[conic-gradient(var(--muted)_25%,transparent_0_50%,var(--muted)_0_75%,transparent_0)] bg-[length:8px_8px] p-1 transition", kept ? "border-pop-ink" : "border-border opacity-40 hover:opacity-70")}>
      <canvas ref={canvas} className="max-h-full max-w-full [image-rendering:pixelated]" style={{ width: "100%", height: "100%", objectFit: "contain" }} />
      <span className={cn("absolute bottom-0.5 left-0.5 rounded px-1 text-[10px] font-semibold tabular-nums", kept ? "bg-accent text-accent-foreground" : "bg-surface text-muted-foreground")}>{index + 1}</span>
    </button>
  );
}

export default function GifToSheet() {
  const [file, setFile] = useState<File | null>(null);
  const [info, setInfo] = useState<SheetInfo | null>(null);
  const [video, setVideo] = useState<VideoOptions>(VIDEO_DEFAULTS);
  const [kept, setKept] = useState<number[]>([]);
  const [settings, setSettingsState] = useState<Settings>({ ...SHEET_DEFAULTS, name: "sprite", cropToContent: false });
  const [result, setResult] = useState<SheetResult | null>(null);
  const [sheetUrl, setSheetUrl] = useState<string | null>(null);
  const [zipping, setZipping] = useState(false);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(1);
  const anchor = useRef<number | null>(null);
  const job = useWorkerJob<SheetRequest, SheetReply>(() => new Worker(new URL("./sheet.worker.ts", import.meta.url), { type: "module" }), "Reading stopped. The animation may be too large for this device.");
  const set = (patch: Partial<Settings>) => { setSettingsState((current) => ({ ...current, ...patch })); setResult(null); };

  useEffect(() => () => { info?.previews.forEach((bitmap) => bitmap.close()); }, [info]);
  useEffect(() => {
    if (!result) { setSheetUrl(null); return; }
    const url = URL.createObjectURL(result.sheet);
    setSheetUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [result]);

  const inspect = async (next: File, options: VideoOptions) => {
    setResult(null);
    const reply = await job.run({ action: "inspect", file: next, video: options }, "Reading frames");
    if (reply?.kind !== "info") return;
    setInfo(reply.info);
    setKept(reply.info.durations.map((_, index) => index));
    anchor.current = null;
    // A GIF that plays once stays a one-shot; everything else loops.
    set({ loop: reply.info.loop !== 1, gifBackground: false });
  };

  const open = (files: File[]) => {
    const next = files[0];
    if (!next) return;
    setFile(next); setInfo(null);
    set({ name: safeName(next.name) });
    const options = { ...VIDEO_DEFAULTS };
    setVideo(options);
    void inspect(next, options);
  };

  // Video settings change which frames exist, so the video is read again (after a pause in typing).
  const videoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const setVideoOption = (patch: Partial<VideoOptions>) => {
    const next = { ...video, ...patch };
    setVideo(next);
    if (videoTimer.current) clearTimeout(videoTimer.current);
    if (file) videoTimer.current = setTimeout(() => void inspect(file, next), 500);
  };

  const toggle = (index: number, range: boolean) => {
    setResult(null);
    setKept((current) => {
      const has = current.includes(index);
      if (range && anchor.current !== null) {
        // Shift-click sets every frame between the last click and this one like the last click left it.
        const low = Math.min(anchor.current, index), high = Math.max(anchor.current, index), keep = current.includes(anchor.current);
        const span = new Set(current);
        for (let i = low; i <= high; i++) { if (keep) span.add(i); else span.delete(i); }
        return [...span].sort((a, b) => a - b);
      }
      anchor.current = index;
      return has ? current.filter((value) => value !== index) : [...current, index].sort((a, b) => a - b);
    });
  };

  const total = info?.durations.length ?? 0;
  const holds = useMemo(() => (info ? keptDurations(info.durations, kept) : []), [info, kept]);
  const crop = useMemo(() => (info && settings.cropToContent ? unionBounds(kept.map((index) => info.bounds[index])) : null), [info, kept, settings.cropToContent]);
  const region = crop ?? (info ? { x: 0, y: 0, w: info.width, h: info.height } : null);
  const cell = region ? { w: Math.max(1, Math.round(region.w * settings.scale)), h: Math.max(1, Math.round(region.h * settings.scale)) } : null;
  const layout = cell && kept.length ? sheetLayout(kept.length, cell, settings.columns, settings.padding) : null;
  const tooBig = !!layout && (layout.width > SPRITE_LIMITS.canvasSide || layout.height > SPRITE_LIMITS.canvasSide || layout.width * layout.height > SPRITE_LIMITS.atlasPixels);
  const tooMany = kept.length > SPRITE_LIMITS.gifFrames;
  const duration = holds.reduce((sum, value) => sum + value, 0);
  const sampled = info ? info.previewFrames.length < total : false;

  const exportSheet = async () => {
    if (!file || !info || !kept.length) return;
    setResult(null);
    const { cropToContent: _crop, ...rest } = settings;
    void _crop;
    const reply = await job.run({ action: "export", file, video, options: { ...rest, kept, crop } }, "Building the sheet");
    if (reply?.kind === "sheet") setResult(reply.result);
  };

  const downloadAll = async () => {
    if (!result) return;
    setZipping(true);
    try { downloadBlob(await createZip(result.files), `${safeName(settings.name)}-sprites.zip`); }
    catch (problem) { job.setError(problem instanceof Error ? problem.message : "The ZIP could not be made."); }
    finally { setZipping(false); }
  };

  const reset = () => { job.cancel(); setFile(null); setInfo(null); setResult(null); setKept([]); };
  const busy = job.busy;
  const frameFiles = result?.files.filter((item) => item.name.startsWith("frames/")) ?? [];

  return (
    <div className="grid gap-4">
      <DropZone
        accept={ACCEPT}
        multiple={false}
        compact={!!file}
        disabled={busy}
        onFiles={open}
        title="Drop a GIF, animated WebP or short video"
        hint={file ? "Drop another animation to replace this one" : "GIF, animated WebP or PNG, or MP4, WebM and MOV clips · pick frames and make a sprite sheet"}
        icon={<Film aria-hidden />}
        buttonLabel="Choose an animation"
        footer={<span className="text-muted-foreground">Frames stay on your device.</span>}
      />
      {file && <FileBar name={file.name} detail={info ? `${formatBytes(file.size)} · ${KIND_NAMES[info.kind]} · ${info.width} × ${info.height} · ${total} frames · ${(info.durations.reduce((a, b) => a + b, 0) / 1000).toFixed(2)} s` : `${formatBytes(file.size)} · reading…`} busy={busy && !info} onRemove={reset} />}
      {info?.warnings.map((warning) => <p key={warning} className="rounded-xl border-2 border-dashed border-border px-3 py-2 text-xs text-muted-foreground">{warning}</p>)}

      {info && (
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(340px,0.9fr)]">
          <div className="grid min-w-0 gap-4">
            {info.kind === "video" && (
              <Panel title="Video frames">
                <div className="grid gap-3 sm:grid-cols-2">
                  <SelectField label="Frames per second" value={video.fps} onChange={(fps) => setVideoOption({ fps: Number(fps) })} options={[6, 8, 10, 12, 15, 20, 24, 30].map((value) => ({ value, label: `${value} fps` }))} />
                  <SelectField label="Frame size" value={video.size} onChange={(size) => setVideoOption({ size: Number(size) })} options={[128, 192, 256, 384, 512, 768].map((value) => ({ value, label: `${value} px longest side` }))} />
                  <NumberField label="Start" suffix="s" step={0.1} max={info.videoDuration ?? undefined} value={video.start} onChange={(start) => setVideoOption({ start })} />
                  <NumberField label="End" suffix="s" step={0.1} max={info.videoDuration ?? undefined} value={video.end || Math.min(info.videoDuration ?? 4, video.start + 4)} onChange={(end) => setVideoOption({ end })} hint={`The video is ${(info.videoDuration ?? 0).toFixed(1)} s long.`} />
                </div>
              </Panel>
            )}

            <Panel title={`Frames · ${kept.length} of ${total} kept`} actions={
              <div className="flex flex-wrap gap-1">
                {([["All", 1], ["Every 2nd", 2], ["Every 3rd", 3]] as const).map(([label, step]) => (
                  <button key={label} type="button" className={buttonClass("ghost", "sm")} onClick={() => { setKept(everyNth(total, step)); setResult(null); }}>{label}</button>
                ))}
              </div>
            }>
              <div className="grid gap-2">
                <div className="grid max-h-[340px] grid-cols-[repeat(auto-fill,minmax(64px,1fr))] gap-1.5 overflow-y-auto pr-1">
                  {info.previews.map((bitmap, i) => <Thumb key={info.previewFrames[i]} bitmap={bitmap} index={info.previewFrames[i]} kept={kept.includes(info.previewFrames[i])} onToggle={toggle} />)}
                </div>
                <p className="text-xs text-muted-foreground">Click a frame to keep or leave it out; shift-click to do the same to a run of frames. Each kept frame holds until the next, so the animation keeps its length.{sampled ? ` This animation has ${total} frames, so every ${info.previewFrames[1] - info.previewFrames[0]}th is shown; the buttons above pick from all of them.` : ""}</p>
              </div>
            </Panel>

            <Panel title="Sprite sheet">
              <div className="grid gap-4">
                <div className="grid gap-3 sm:grid-cols-3">
                  <SelectField label="Scale" value={settings.scale} onChange={(scale) => set({ scale: Number(scale) })} options={SCALES} />
                  <NumberField label="Columns" value={settings.columns} max={SPRITE_LIMITS.gifFrames} onChange={(columns) => set({ columns: Math.max(0, Math.round(columns)) })} hint={settings.columns ? undefined : `Auto: ${layout?.columns ?? 0}`} />
                  <NumberField label="Padding" suffix="px" value={settings.padding} max={64} onChange={(padding) => set({ padding: Math.max(0, Math.round(padding)) })} />
                </div>
                <SwitchField label="Crop to the animation" hint={crop && info ? `Cuts the empty space around every frame alike, from ${info.width} × ${info.height} to ${crop.w} × ${crop.h}, so frames stay lined up.` : "Cuts the empty space around every frame alike, so frames stay lined up."} checked={settings.cropToContent} onChange={(cropToContent) => set({ cropToContent })} />
                {info.hasBackground && <SwitchField label="Use the GIF's background color" hint="Fills transparent areas with the color the GIF names, instead of leaving them transparent." checked={settings.gifBackground} onChange={(gifBackground) => set({ gifBackground })} />}
                <SwitchField label="Loop" hint={info.loop === 1 ? "This GIF plays once; turn on to loop it in the engine files." : "Marked as looping in the Godot and Phaser files."} checked={settings.loop} onChange={(loop) => set({ loop })} />
                <SwitchField label="Also save each frame as a PNG" checked={settings.frames} onChange={(frames) => set({ frames })} />
                <Field label="Animation name" hint="Names the files and the animation in the engine files.">
                  {(id, describedBy) => <input id={id} aria-describedby={describedBy} className={inputClass} value={settings.name} onChange={(event) => set({ name: event.target.value })} />}
                </Field>
                {layout && cell && <p className="text-sm"><span className="text-muted-foreground">Sheet</span> <strong className="font-semibold tabular-nums">{layout.width} × {layout.height} px</strong> <span className="text-muted-foreground">· {kept.length} frames of {cell.w} × {cell.h} · {layout.columns} × {layout.rows} · {(duration / 1000).toFixed(2)} s</span></p>}
                {tooBig && <ErrorNote>That sheet is larger than browsers can make (8192 px per side, 16 megapixels). Lower the scale, keep fewer frames or set the columns.</ErrorNote>}
                {tooMany && <ErrorNote>A sheet holds up to {SPRITE_LIMITS.gifFrames} frames. Keep fewer, such as every 2nd frame.</ErrorNote>}
                <button type="button" className={buttonClass("primary", "lg", "w-full")} disabled={busy || !kept.length || tooBig || tooMany} onClick={() => void exportSheet()}>
                  <Grid2X2 className="h-4 w-4" aria-hidden />{kept.length ? `Make the sprite sheet` : "Keep at least one frame"}
                </button>
              </div>
            </Panel>
          </div>

          <div className="order-first grid min-w-0 gap-4 lg:sticky lg:top-24 lg:order-none">
            <Panel title="Preview" actions={
              <div className="flex items-center gap-2">
                <select aria-label="Preview speed" value={speed} onChange={(event) => setSpeed(Number(event.target.value))} className="h-8 rounded-full border-2 border-border bg-surface-elevated px-2 text-xs">{SPEEDS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select>
                <button type="button" aria-label={playing ? "Pause" : "Play"} title={playing ? "Pause" : "Play"} onClick={() => setPlaying((value) => !value)} className="flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-hover hover:text-foreground">{playing ? <Pause className="h-4 w-4" aria-hidden /> : <Play className="h-4 w-4" aria-hidden />}</button>
              </div>
            }>
              <div className="grid gap-2">
                {kept.length ? <AnimationPreview info={info} kept={kept} holds={holds} crop={crop} speed={speed} playing={playing} /> : <p className="py-16 text-center text-sm text-muted-foreground">Keep a frame to preview the animation.</p>}
                <p className="text-xs text-muted-foreground">Plays the kept frames with their timing{crop ? ", cropped" : ""}. The sheet is made at full resolution.</p>
              </div>
            </Panel>
          </div>
        </div>
      )}

      {busy && <JobProgressBar progress={job.progress} onCancel={job.cancel} />}
      {job.error && <ErrorNote>{job.error}</ErrorNote>}
      {result && (
        <>
          <ResultList
            title="Sprite sheet ready"
            compare={false}
            onDownloadAll={() => void downloadAll()}
            downloadAllBusy={zipping}
            items={[
              ...result.files.filter((item) => !item.name.startsWith("frames/")).map((item) => ({
                id: item.name, name: item.name, before: 0, after: item.blob.size,
                detail: item.name.endsWith(".png") ? `${result.width} × ${result.height} · ${result.frames} frames of ${result.cell.w} × ${result.cell.h}` : item.name.endsWith(".json") ? "Phaser and PixiJS atlas, with frame timing" : "Godot 4 SpriteFrames for AnimatedSprite2D",
                onDownload: () => downloadBlob(item.blob, item.name),
              })),
              ...(frameFiles.length ? [{ id: "frames", name: `${frameFiles.length} frame PNGs`, before: 0, after: frameFiles.reduce((sum, item) => sum + item.blob.size, 0), detail: "In the frames folder of the ZIP", onDownload: () => void downloadAll() }] : []),
            ]}
          />
          {sheetUrl && (
            <Panel title="The sheet">
              <div className="grid gap-3">
                <div className="flex max-h-[420px] items-center justify-center overflow-auto rounded-xl border-2 border-border bg-[conic-gradient(var(--muted)_25%,transparent_0_50%,var(--muted)_0_75%,transparent_0)] bg-[length:16px_16px] p-3">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={sheetUrl} alt={`Sprite sheet, ${result.frames} frames`} className="max-w-full [image-rendering:pixelated]" style={{ width: Math.min(result.width * Math.max(1, Math.floor(480 / result.width)), 960) }} />
                </div>
                <ul className="grid gap-1 text-xs text-muted-foreground">
                  <li><strong className="text-foreground">Godot 4:</strong> put the PNG and the .tres in the same folder, then set the .tres as an AnimatedSprite2D&apos;s Sprite Frames.</li>
                  <li><strong className="text-foreground">Phaser:</strong> <code>this.load.aseprite(key, png, json)</code>, then <code>this.anims.createFromAseprite(key)</code> for the timing, or <code>load.atlas</code> for the frames alone.</li>
                  <li><strong className="text-foreground">PixiJS:</strong> load the JSON with <code>Assets.load</code>; <code>sheet.animations</code> holds the frames for an AnimatedSprite.</li>
                  <li><strong className="text-foreground">Unity:</strong> set Sprite Mode to Multiple and slice Grid By Cell Size {result.cell.w} × {result.cell.h}{settings.padding ? `, offset ${settings.padding} and padding ${settings.padding * 2}` : ""}.</li>
                </ul>
              </div>
            </Panel>
          )}
        </>
      )}
      <p className="text-xs text-muted-foreground">Have a sheet already? Cut it into frames with the <Link href="/sprite-sheet-splitter" className="font-semibold text-foreground underline">Sprite Sheet Splitter</Link>, or turn it into a GIF with <Link href="/sprite-sheet-to-gif" className="font-semibold text-foreground underline">Sprite Sheet to GIF</Link>. <Clapperboard className="inline h-3 w-3" aria-hidden /></p>
    </div>
  );
}
