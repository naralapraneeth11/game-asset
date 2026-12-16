"use client";

import { useEffect, useMemo, useState } from "react";
import { Download, Pause, Play, RotateCw } from "lucide-react";
import { DropZone } from "@/components/tool/DropZone";
import { buttonClass } from "@/components/tool/buttons";
import { formatBytes } from "@/lib/format";
import { cn } from "@/lib/utils";
import { createZip, downloadBlob } from "@/tools/local-files/download";
import { decodeExact } from "@/tools/game-kit/pixels";
import { ErrorNote, FileBar, JobProgressBar, NumberField, Panel, SelectField, SwitchField } from "@/tools/game-kit/ui";
import { useWorkerJob } from "@/tools/game-kit/useWorkerJob";
import { Slider } from "@/tools/palette-reducer/views";
import { MAX_SOURCE_PIXELS, countColors, normalizeAngle, type Rgba } from "./rotsprite";
import type { RotateRequest, RotateResult, RotateSettings } from "./rotate.worker";

export type RotatorMode = "single" | "sheet";

const ACCEPT = ".png,.gif,.webp,.bmp,.jpg,.jpeg,image/png,image/gif,image/webp,image/bmp,image/jpeg";
const workerFactory = () => new Worker(new URL("./rotate.worker.ts", import.meta.url), { type: "module" });
const PRESETS = [15, 22.5, 30, 45, 90, 180];
const COUNTS = [4, 8, 16, 24, 32, 36, 64].map((value) => ({ value, label: `${value} directions` }));
const SCALES = [1, 2, 3, 4, 6, 8].map((value) => ({ value, label: `${value}×` }));
const BOX = 300;

interface Loaded { file: File; sprite: Rgba; url: string; colors: number }

const stemOf = (name: string) => name.replace(/\.[^.]+$/, "").replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").slice(0, 80) || "sprite";

/** Object URLs for the result's files, revoked when the result changes. */
function useUrls(result: RotateResult | null) {
  const urls = useMemo(() => result ? { image: URL.createObjectURL(result.image.blob), frames: result.frames.map((frame) => URL.createObjectURL(frame.blob)) } : null, [result]);
  useEffect(() => () => { if (urls) { URL.revokeObjectURL(urls.image); urls.frames.forEach((url) => URL.revokeObjectURL(url)); } }, [urls]);
  return urls;
}

export default function PixelRotator({ mode = "single" }: { mode?: RotatorMode }) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState("");
  const [settings, setSettings] = useState<RotateSettings>({ make: mode, angle: 22.5, count: 8, start: 0, clockwise: false, algorithm: "rotsprite", scale: 1, tolerance: 0, bestOffset: true, restore: true });
  const [result, setResult] = useState<RotateResult | null>(null);
  const [frame, setFrame] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [zipping, setZipping] = useState(false);
  const job = useWorkerJob<RotateRequest, RotateResult>(workerFactory, "The sprite couldn’t be rotated. Reload the page and retry.");
  const { run, cancel } = job;
  const urls = useUrls(result);
  const set = <K extends keyof RotateSettings>(key: K, value: RotateSettings[K]) => setSettings((current) => ({ ...current, [key]: value }));

  const open = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    setLoadError(""); setResult(null);
    try {
      const { raster } = await decodeExact(file, (width, height) => ({ width, height }));
      if (raster.width * raster.height > MAX_SOURCE_PIXELS) throw new Error(`This image is ${raster.width} × ${raster.height}. RotSprite works on sprites up to 512 × 512 pixels: crop the sprite or split the sheet first.`);
      setLoaded((current) => { if (current) URL.revokeObjectURL(current.url); return { file, sprite: raster, url: URL.createObjectURL(file), colors: countColors(raster) }; });
    } catch (error) {
      setLoadError(error instanceof Error && /RotSprite|keep textures/.test(error.message) ? error.message : `${file.name} couldn’t be opened as an image. Use PNG, GIF, WebP or BMP.`);
    }
  };
  const clear = () => { cancel(); setResult(null); setLoadError(""); setLoaded((current) => { if (current) URL.revokeObjectURL(current.url); return null; }); };

  const valid = Number.isFinite(settings.angle) && Number.isFinite(settings.start);
  const key = JSON.stringify(settings);
  useEffect(() => {
    if (!loaded || !valid) return;
    let live = true;
    const timer = setTimeout(async () => {
      const next = await run({ sprite: loaded.sprite, stem: stemOf(loaded.file.name), settings }, "Rotating");
      if (live && next) { setResult(next); setFrame(0); }
    }, 150);
    return () => { live = false; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- key stands for settings
  }, [loaded, key, valid, run]);

  // The spinning preview of a sheet.
  const frameCount = result?.frames.length ?? 0;
  useEffect(() => {
    if (!frameCount || !playing) return;
    const timer = setInterval(() => setFrame((current) => (current + 1) % frameCount), 1000 / 8);
    return () => clearInterval(timer);
  }, [frameCount, playing]);

  const sheet = result?.cell ? result : null;
  const shown = sheet?.cell ?? (result ? { width: result.width, height: result.height } : null);
  const zoom = shown ? Math.max(1, Math.floor(BOX / Math.max(shown.width, shown.height))) : 1;
  const spritePixel = zoom * settings.scale;

  const downloadAll = async () => {
    if (!result) return;
    if (!sheet) { downloadBlob(result.image.blob, result.image.name); return; }
    setZipping(true);
    try {
      const zip = await createZip([result.image, ...(result.json ? [result.json] : []), ...result.frames.map((f) => ({ name: `frames/${f.name}`, blob: f.blob }))]);
      downloadBlob(zip, result.image.name.replace(/\.png$/, ".zip"));
    } finally { setZipping(false); }
  };
  const downloadFrames = async () => {
    if (!result) return;
    setZipping(true);
    try { downloadBlob(await createZip(result.frames.map((f) => ({ name: f.name, blob: f.blob }))), result.image.name.replace(/\.png$/, "_frames.zip")); }
    finally { setZipping(false); }
  };

  return (
    <div className="space-y-5">
      {!loaded ? (
        <DropZone accept={ACCEPT} multiple={false} title={mode === "sheet" ? "Drop a sprite to make every direction" : "Drop a sprite to rotate"} hint="PNG, GIF, WebP or BMP up to 512 × 512 · nothing is uploaded" icon={<RotateCw className="h-6 w-6" aria-hidden />} buttonLabel="Choose sprite" onFiles={(files) => void open(files)} />
      ) : (
        <FileBar name={loaded.file.name} detail={`${loaded.sprite.width} × ${loaded.sprite.height} · ${loaded.colors} ${loaded.colors === 1 ? "color" : "colors"} · ${formatBytes(loaded.file.size)}`} busy={job.busy} onRemove={clear} />
      )}
      {loadError && <ErrorNote>{loadError}</ErrorNote>}
      {job.error && <ErrorNote>{job.error}</ErrorNote>}
      {job.busy && result === null && <JobProgressBar progress={job.progress} onCancel={cancel} />}

      {loaded && (
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="grid min-w-0 gap-5">
            <Panel title={sheet ? `${sheet.frames.length} directions` : "Rotated"} actions={result && (
              <button type="button" className={buttonClass("secondary", "sm")} onClick={() => downloadBlob(result.image.blob, result.image.name)}>
                <Download className="h-3.5 w-3.5" aria-hidden />{result.image.name}
              </button>
            )}>
              {!result || !urls ? <p className="text-sm text-muted-foreground">Rotating…</p> : (
                <div className="grid gap-4">
                  <div className="flex flex-wrap items-end justify-center gap-6">
                    <figure className="grid justify-items-center gap-1.5">
                      <div className="checker overflow-hidden rounded-lg border-2 border-border">
                        {/* eslint-disable-next-line @next/next/no-img-element -- a local object URL */}
                        <img src={loaded.url} alt={`The original ${loaded.file.name}`} width={loaded.sprite.width * spritePixel} height={loaded.sprite.height * spritePixel} className="block max-w-full [image-rendering:pixelated]" style={{ width: loaded.sprite.width * spritePixel }} />
                      </div>
                      <figcaption className="text-xs text-muted-foreground">Original</figcaption>
                    </figure>
                    <figure className="grid justify-items-center gap-1.5">
                      <div className="checker overflow-hidden rounded-lg border-2 border-border">
                        {sheet ? (
                          // eslint-disable-next-line @next/next/no-img-element -- a local object URL
                          <img src={urls.frames[frame] ?? urls.frames[0]} alt={`Frame ${frame + 1} of ${sheet.frames.length}, ${sheet.frames[frame]?.angle ?? 0}°`} width={sheet.cell!.width * zoom} height={sheet.cell!.height * zoom} className="block max-w-full [image-rendering:pixelated]" style={{ width: sheet.cell!.width * zoom }} />
                        ) : (
                          // eslint-disable-next-line @next/next/no-img-element -- a local object URL
                          <img src={urls.image} alt={`${loaded.file.name} rotated ${normalizeAngle(settings.angle)}°`} width={result.width * zoom} height={result.height * zoom} className="block max-w-full [image-rendering:pixelated]" style={{ width: result.width * zoom }} />
                        )}
                      </div>
                      <figcaption className="flex items-center gap-2 text-xs text-muted-foreground">
                        {sheet ? (
                          <>
                            <button type="button" className={buttonClass("ghost", "sm")} onClick={() => setPlaying((p) => !p)} aria-label={playing ? "Pause the spin" : "Play the spin"}>{playing ? <Pause className="h-3.5 w-3.5" aria-hidden /> : <Play className="h-3.5 w-3.5" aria-hidden />}</button>
                            <span className="tabular-nums" aria-live="off">Frame {frame + 1} · {sheet.frames[frame]?.angle ?? 0}°</span>
                          </>
                        ) : <>Rotated {normalizeAngle(settings.angle)}°{settings.scale > 1 ? ` at ${settings.scale}×` : ""}</>}
                      </figcaption>
                    </figure>
                  </div>
                  {sheet && (
                    <div className="checker overflow-x-auto rounded-lg border-2 border-border">
                      {/* eslint-disable-next-line @next/next/no-img-element -- a local object URL */}
                      <img src={urls.image} alt={`Rotation sheet: ${sheet.frames.length} frames in ${Math.min(sheet.frames.length, 8)} columns`} width={sheet.width} height={sheet.height} className="block h-auto max-w-full [image-rendering:pixelated]" style={{ width: sheet.width * Math.max(1, Math.floor(640 / sheet.width)) }} />
                    </div>
                  )}
                  <div className="grid gap-1 text-xs leading-relaxed text-muted-foreground" aria-label="Rotation summary">
                    <p><span className="font-medium text-foreground">{result.image.name}</span> · {result.width} × {result.height}{sheet ? ` · ${sheet.cell!.width} × ${sheet.cell!.height} frames` : ""} · {formatBytes(result.image.blob.size)}</p>
                    <p>{result.newColors ? `${result.colorsOut} colors out of ${result.colorsIn}.` : `No new colors: ${result.colorsOut} of the sprite’s ${result.colorsIn} are used, counting transparency.`}</p>
                  </div>
                </div>
              )}
            </Panel>
          </div>

          <div className="grid min-w-0 gap-5">
            <Panel title="Rotation">
              <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
                <SelectField<RotateSettings["make"]> label="Make" value={settings.make} onChange={(make) => set("make", make)} options={[{ value: "single", label: "One rotation" }, { value: "sheet", label: "A sheet of every direction" }]} />
                {settings.make === "single" ? (
                  <>
                    <Slider id="rotate-angle" label="Angle, clockwise" value={Number.isFinite(settings.angle) ? settings.angle : 0} min={-180} max={180} step={0.5} format={(value) => `${value}°`} onChange={(value) => set("angle", value)} />
                    <NumberField label="Exact angle" suffix="degrees" value={settings.angle} min={-360} max={360} step={0.1} onChange={(value) => set("angle", value)} />
                    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Common angles">
                      {PRESETS.map((angle) => <button key={angle} type="button" aria-pressed={settings.angle === angle} className={cn(buttonClass(settings.angle === angle ? "primary" : "secondary", "sm"), "tabular-nums")} onClick={() => set("angle", angle)}>{angle}°</button>)}
                    </div>
                  </>
                ) : (
                  <>
                    <SelectField<number> label="Directions" value={settings.count} onChange={(count) => set("count", count)} options={COUNTS} />
                    <SelectField<"cw" | "ccw"> label="Frames turn" value={settings.clockwise ? "cw" : "ccw"} onChange={(value) => set("clockwise", value === "cw")} options={[{ value: "ccw", label: "Counter-clockwise (math angles)" }, { value: "cw", label: "Clockwise" }]} hint="Frame 0 is the sprite as drawn. Positive angles turn clockwise in Godot 2D and Phaser, and counter-clockwise in Unity." />
                    <NumberField label="First frame angle" suffix="degrees" value={settings.start} min={-360} max={360} step={0.5} onChange={(value) => set("start", value)} />
                  </>
                )}
                <SelectField<RotateSettings["algorithm"]> label="Method" value={settings.algorithm} onChange={(algorithm) => set("algorithm", algorithm)} options={[{ value: "rotsprite", label: "RotSprite: clean edges" }, { value: "nearest", label: "Nearest neighbor: plain" }]} />
                <SelectField<number> label="Scale" value={settings.scale} onChange={(scale) => set("scale", scale)} options={SCALES} />
                {settings.algorithm === "rotsprite" && (
                  <>
                    <Slider id="rotate-tolerance" label="Color tolerance" value={settings.tolerance} min={0} max={64} step={1} format={(value) => (value ? `±${value}` : "exact")} onChange={(value) => set("tolerance", value)} hint="Treats shades this close as one when smoothing, for anti-aliased or JPEG sprites." />
                    <SwitchField label="Avoid color boundaries" hint="Shifts sampling by up to half a pixel so fewer edge pixels go astray." checked={settings.bestOffset} onChange={(value) => set("bestOffset", value)} />
                    <SwitchField label="Restore lost single pixels" hint="Puts back details like eyes that fell between samples." checked={settings.restore} onChange={(value) => set("restore", value)} />
                  </>
                )}
                <button type="button" className={buttonClass("primary", "lg", "w-full")} disabled={!result || job.busy || zipping} onClick={() => void downloadAll()}>
                  <Download className="h-4 w-4" aria-hidden />{sheet ? "Download all (ZIP)" : "Download PNG"}
                </button>
                {sheet && <p className="-mt-2 text-xs text-muted-foreground">The sheet PNG, its JSON and every frame as its own PNG.</p>}
                {sheet && (
                  <div className="flex flex-wrap gap-2">
                    {sheet.json && <button type="button" className={buttonClass("secondary", "sm")} onClick={() => downloadBlob(sheet.json!.blob, sheet.json!.name)}>{sheet.json.name}</button>}
                    <button type="button" className={buttonClass("secondary", "sm")} disabled={zipping} onClick={() => void downloadFrames()}>Frames only (ZIP)</button>
                  </div>
                )}
                <p className="text-xs leading-relaxed text-muted-foreground">RotSprite enlarges the sprite 8× with Scale2x, rotates it, and samples it back down, so edges stay clean and no new colors appear. Quarter turns are exact. One-pixel diagonal lines can still break at some angles; try a degree either side.</p>
              </div>
            </Panel>
          </div>
        </div>
      )}
    </div>
  );
}
