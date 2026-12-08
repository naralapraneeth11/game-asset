"use client";

import { useCallback, useEffect, useState } from "react";
import { Crop } from "lucide-react";
import { AdvancedPanel } from "@/components/tool/AdvancedPanel";
import { DropZone } from "@/components/tool/DropZone";
import { PresetPicker } from "@/components/tool/PresetPicker";
import { ResultList } from "@/components/tool/ResultList";
import { buttonClass } from "@/components/tool/buttons";
import { formatBytes } from "@/lib/format";
import { createZip, downloadBlob } from "@/tools/local-files/download";
import { ColorField, ErrorNote, FileBar, JobProgressBar, NumberField, Panel, ShortcutHint, SwitchField, useToolShortcuts } from "@/tools/game-kit/ui";
import { useWorkerJob } from "@/tools/game-kit/useWorkerJob";
import { TRIM_DEFAULTS, TRIM_LIMITS, type CanvasRule, type TrimMode, type TrimRequest, type TrimResult, type TrimSettings } from "./trim";

const ACCEPT = "image/png,image/webp,.png,.webp";
const GALLERY = 24;

export default function SpriteTrimmer() {
  const [files, setFiles] = useState<File[]>([]);
  const [note, setNote] = useState("");
  const [settings, setSettingsState] = useState<TrimSettings>(TRIM_DEFAULTS);
  const [result, setResult] = useState<TrimResult | null>(null);
  const [zipping, setZipping] = useState(false);
  const job = useWorkerJob<TrimRequest, TrimResult>(() => new Worker(new URL("./trimmer.worker.ts", import.meta.url), { type: "module" }), "The sprite worker stopped. Try fewer or smaller images.");
  const setSettings = useCallback((patch: Partial<TrimSettings>) => { setSettingsState((current) => ({ ...current, ...patch })); setResult(null); }, []);

  const addFiles = (incoming: File[]) => {
    const next = [...files, ...incoming].slice(0, TRIM_LIMITS.files);
    setFiles(next); setResult(null);
    if (files.length + incoming.length > TRIM_LIMITS.files) job.setError(`Up to ${TRIM_LIMITS.files} sprites at a time; the rest were not added.`);
  };

  // Frames of one animation are usually the same size; trim those with one shared box so they stay aligned.
  useEffect(() => {
    if (files.length < 2) { setNote(""); setSettingsState((current) => ({ ...current, mode: "each" })); return; }
    let cancelled = false;
    (async () => {
      const sizes = new Set<string>();
      for (const file of files.slice(0, 60)) {
        try { const bitmap = await createImageBitmap(file); sizes.add(`${bitmap.width}×${bitmap.height}`); bitmap.close(); }
        catch { sizes.add(file.name); }
        if (cancelled || sizes.size > 1) break;
      }
      if (cancelled) return;
      const frames = sizes.size === 1;
      setSettingsState((current) => ({ ...current, mode: frames ? "shared" : "each" }));
      setNote(frames ? `All sprites are ${[...sizes][0]} px, so they look like animation frames and share one trim box.` : "Sprites have different sizes, so each is trimmed on its own.");
    })();
    return () => { cancelled = true; };
  }, [files]);

  const run = useCallback(async () => {
    if (!files.length || job.busy) return;
    setResult(null);
    const output = await job.run({ files, settings }, "Reading sprites");
    if (output) setResult(output);
  }, [files, job, settings]);
  useToolShortcuts(run, job.cancel, job.busy);

  const downloadAll = async () => {
    if (!result) return;
    setZipping(true);
    try { downloadBlob(await createZip([...result.sprites.map((sprite) => ({ name: sprite.name, blob: sprite.blob })), { name: "trim-manifest.json", blob: result.manifest }]), "trimmed-sprites.zip"); }
    catch (error) { job.setError(error instanceof Error ? error.message : "The ZIP could not be created. Download the files one by one."); }
    finally { setZipping(false); }
  };

  const totalBytes = files.reduce((sum, file) => sum + file.size, 0);

  return (
    <div className="grid gap-4">
      <DropZone
        accept={ACCEPT}
        disabled={job.busy}
        compact={files.length > 0}
        onFiles={addFiles}
        title="Drop sprites to trim and outline"
        hint={files.length ? "Drop more sprites to add them" : `PNG or WebP · up to ${TRIM_LIMITS.files} sprites at once`}
        icon={<Crop aria-hidden />}
        buttonLabel="Choose sprites"
        footer={<span className="text-muted-foreground">Trim empty space, add outlines and padding, then download a ZIP with an offsets file.</span>}
      />

      {files.length > 0 && <FileBar name={files.length === 1 ? files[0].name : `${files.length} sprites`} detail={formatBytes(totalBytes)} onRemove={() => { job.cancel(); setFiles([]); setResult(null); }} />}

      {files.length > 0 && (
        <div className="grid items-start gap-4 lg:grid-cols-3">
          <Panel title="Trim">
            <fieldset disabled={job.busy} className="grid gap-4">
              <SwitchField label="Trim empty space" hint="Crops away fully transparent edges." checked={settings.trim} onChange={(trim) => setSettings({ trim })} />
              {settings.trim && files.length > 1 && (
                <div className="grid gap-1.5">
                  <PresetPicker size="sm" label="Trim mode" value={settings.mode} onChange={(mode) => mode && setSettings({ mode: mode as TrimMode })} options={[{ value: "each", label: "Each sprite" }, { value: "shared", label: "Same box for all" }]} />
                  <p className="text-xs leading-relaxed text-muted-foreground">{note || "“Same box for all” keeps animation frames aligned."}</p>
                </div>
              )}
              <div className="grid gap-1.5">
                <NumberField label="Padding" suffix="px" value={settings.padding} max={TRIM_LIMITS.padding} onChange={(padding) => setSettings({ padding })} />
                <PresetPicker size="sm" label="Common padding" value={settings.padding} onChange={(padding) => padding !== null && setSettings({ padding })} options={[0, 1, 2, 4].map((pixels) => ({ value: pixels, label: `${pixels} px` }))} />
              </div>
              <AdvancedPanel title="Edge detection" summary={settings.alphaThreshold ? `Alpha over ${settings.alphaThreshold}` : "Any visible pixel"}>
                <NumberField label="Transparency threshold" value={settings.alphaThreshold} max={254} onChange={(alphaThreshold) => setSettings({ alphaThreshold })} hint="Pixels with alpha above this (0–254) count as part of the sprite. Raise it to ignore faint shadows or stray pixels." />
              </AdvancedPanel>
            </fieldset>
          </Panel>

          <Panel title="Outline">
            <fieldset disabled={job.busy} className="grid gap-4">
              <SwitchField label="Add an outline" hint="Draws around the sprite's silhouette, outside the art." checked={settings.outline} onChange={(outline) => setSettings({ outline })} />
              {settings.outline && <>
                <div className="grid gap-1.5">
                  <p className="text-[13px] font-medium text-foreground/85">Thickness</p>
                  <PresetPicker size="sm" label="Outline thickness" value={settings.outlineWidth} onChange={(outlineWidth) => outlineWidth && setSettings({ outlineWidth })} options={[1, 2, 3, 4].map((pixels) => ({ value: pixels, label: `${pixels} px` }))} />
                </div>
                <ColorField label="Color" value={settings.outlineColor} onChange={(outlineColor) => setSettings({ outlineColor })} />
                <SwitchField label="Round corners" hint="Off gives the classic pixel-art outline with no diagonal corner pixels." checked={settings.outlineCorners} onChange={(outlineCorners) => setSettings({ outlineCorners })} />
              </>}
            </fieldset>
          </Panel>

          <Panel title="Canvas size">
            <fieldset disabled={job.busy} className="grid gap-3">
              <PresetPicker
                label="Canvas size"
                value={settings.canvas}
                onChange={(canvas) => canvas && setSettings({ canvas: canvas as CanvasRule })}
                className="!grid-cols-1"
                options={[
                  { value: "fit", label: "Fit", hint: "As small as the sprite allows" },
                  { value: "square", label: "Square", hint: "Icons, portraits and UI" },
                  { value: "pot", label: "Power of two", hint: "16, 32, 64… for older GPUs" },
                  { value: "multiple4", label: "Multiple of 4", hint: "For compressed textures (DXT, ETC)" },
                ]}
              />
            </fieldset>
          </Panel>
        </div>
      )}

      {files.length > 0 && (
        <div>
          <button type="button" className={buttonClass("primary", "lg", "w-full")} disabled={job.busy} onClick={() => void run()}>
            <Crop className="h-4 w-4" aria-hidden />Clean up {files.length === 1 ? "sprite" : `${files.length} sprites`}
          </button>
          <ShortcutHint action="process" />
        </div>
      )}

      {job.busy && <JobProgressBar progress={job.progress} onCancel={job.cancel} />}
      {job.error && <ErrorNote>{job.error}</ErrorNote>}

      {result && (
        <div className="grid gap-4">
          <Gallery result={result} />
          <ResultList
            title={`${result.sprites.length} ${result.sprites.length === 1 ? "sprite" : "sprites"} ready`}
            compare={false}
            onDownloadAll={() => void downloadAll()}
            downloadAllBusy={zipping}
            footer="The ZIP includes trim-manifest.json with each sprite's crop and placement, so your engine can keep trimmed sprites anchored."
            items={[
              ...result.sprites.map((sprite) => ({ id: sprite.name, name: sprite.name, before: 0, after: sprite.blob.size, detail: `${sprite.sourceWidth} × ${sprite.sourceHeight} → ${sprite.width} × ${sprite.height} px`, onDownload: () => downloadBlob(sprite.blob, sprite.name) })),
              { id: "manifest", name: "trim-manifest.json", before: 0, after: result.manifest.size, detail: "Crop and placement for every sprite", warnings: result.warnings, onDownload: () => downloadBlob(result.manifest, "trim-manifest.json") },
            ]}
          />
        </div>
      )}
    </div>
  );
}

function Gallery({ result }: { result: TrimResult }) {
  const [urls, setUrls] = useState<string[]>([]);
  useEffect(() => {
    const next = result.sprites.slice(0, GALLERY).map((sprite) => URL.createObjectURL(sprite.blob));
    setUrls(next);
    return () => next.forEach((url) => URL.revokeObjectURL(url));
  }, [result]);
  return (
    <Panel title="Results" actions={result.sprites.length > GALLERY ? <span className="text-xs text-muted-foreground">First {GALLERY} of {result.sprites.length}</span> : undefined}>
      <ul className="grid grid-cols-3 gap-3 sm:grid-cols-4 lg:grid-cols-6">
        {result.sprites.slice(0, GALLERY).map((sprite, index) => (
          <li key={sprite.name} className="grid gap-1.5">
            <div className="checker flex aspect-square items-center justify-center overflow-hidden rounded-xl border-2 border-border p-2">
              {/* eslint-disable-next-line @next/next/no-img-element -- local blob previews */}
              {urls[index] && <img src={urls[index]} alt={sprite.name} className="max-h-full max-w-full [image-rendering:pixelated]" style={{ width: Math.min(160, sprite.width * Math.max(1, Math.floor(96 / Math.max(sprite.width, sprite.height)))) }} />}
            </div>
            <p className="truncate text-xs font-medium" title={sprite.name}>{sprite.name}</p>
            <p className="-mt-1 text-[11px] text-muted-foreground tabular-nums">{sprite.width} × {sprite.height}</p>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
