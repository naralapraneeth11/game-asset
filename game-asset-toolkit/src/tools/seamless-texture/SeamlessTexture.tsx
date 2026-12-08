"use client";

import { useEffect, useState } from "react";
import { Grid2x2 } from "lucide-react";
import { DropZone } from "@/components/tool/DropZone";
import { PresetPicker } from "@/components/tool/PresetPicker";
import { ResultList } from "@/components/tool/ResultList";
import { formatBytes } from "@/lib/format";
import { useObjectUrl } from "@/lib/useObjectUrl";
import { cn } from "@/lib/utils";
import { downloadBlob } from "@/tools/local-files/download";
import { ErrorNote, FileBar, JobProgressBar, Panel, SwitchField } from "@/tools/game-kit/ui";
import { useWorkerJob } from "@/tools/game-kit/useWorkerJob";
import { SEAMLESS_DEFAULTS, type SeamlessRequest, type SeamlessResult, type SeamlessSettings } from "./seamless";

const ACCEPT = "image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp";

export default function SeamlessTexture() {
  const [file, setFile] = useState<File | null>(null);
  const [settings, setSettingsState] = useState<SeamlessSettings>(SEAMLESS_DEFAULTS);
  const [result, setResult] = useState<SeamlessResult | null>(null);
  const [compare, setCompare] = useState(false);
  const [borders, setBorders] = useState(false);
  const job = useWorkerJob<SeamlessRequest, SeamlessResult>(() => new Worker(new URL("./seamless.worker.ts", import.meta.url), { type: "module" }), "The texture worker stopped. Try a smaller image.");
  const resultUrl = useObjectUrl(result?.png);
  const sourceUrl = useObjectUrl(file);
  const set = (patch: Partial<SeamlessSettings>) => setSettingsState((current) => ({ ...current, ...patch }));
  const { run } = job;

  // Reprocess shortly after each change so the tiled preview stays live.
  useEffect(() => {
    if (!file) return;
    const timer = setTimeout(async () => {
      const next = await run({ file, settings }, "Processing");
      if (next) setResult(next);
    }, 300);
    return () => clearTimeout(timer);
  }, [file, settings, run]);

  const shown = compare ? sourceUrl : resultUrl;
  const baseName = file?.name.replace(/\.[^.]+$/, "").replace(/[^\w.-]+/g, "_") || "texture";

  return (
    <div className="grid gap-4">
      <DropZone accept={ACCEPT} multiple={false} compact={!!file} onFiles={(files) => { setResult(null); setFile(files[0] ?? null); }} title="Drop a texture to make it tile" hint={file ? "Drop another texture to replace this one" : "PNG, JPEG or WebP photos and textures · up to 16 megapixels"} icon={<Grid2x2 aria-hidden />} buttonLabel="Choose a texture" footer={<span className="text-muted-foreground">Ground, walls, skies and backgrounds that repeat without visible seams.</span>} />
      {file && <FileBar name={file.name} detail={formatBytes(file.size)} busy={job.busy} onRemove={() => { job.cancel(); setFile(null); setResult(null); }} />}

      {file && (
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,0.85fr)_minmax(340px,1.15fr)]">
          <div className="grid gap-4">
            <Panel title="Method">
              <div className="grid gap-4">
                <PresetPicker label="Method" value={settings.method} onChange={(method) => method && set({ method })} className="sm:!grid-cols-2" options={[{ value: "blend", label: "Blend edges", hint: "Natural; best for organic textures" }, { value: "mirror", label: "Mirror", hint: "Perfect tiling, but symmetrical" }]} />
                {settings.method === "blend" && (
                  <div className="grid gap-1">
                    <div className="flex justify-between text-xs"><label htmlFor="blend" className="font-medium text-foreground/85">Blend width</label><span className="tabular-nums text-muted-foreground">{Math.round(settings.blend * 100)}%</span></div>
                    <input id="blend" type="range" min={0.05} max={0.45} step={0.01} value={settings.blend} onChange={(event) => set({ blend: Number(event.target.value) })} />
                    <p className="text-xs text-muted-foreground">Wider blends hide seams better; narrower ones keep more detail sharp.</p>
                  </div>
                )}
              </div>
            </Panel>
            <Panel title="Clean-up & size">
              <div className="grid gap-4">
                <SwitchField label="Even out lighting" hint="Removes vignetting or a shadow on one side, which would otherwise show as a repeating pattern." checked={settings.evenLighting} onChange={(evenLighting) => set({ evenLighting })} />
                {settings.evenLighting && (
                  <div className="grid gap-1">
                    <div className="flex justify-between text-xs"><label htmlFor="strength" className="font-medium text-foreground/85">Strength</label><span className="tabular-nums text-muted-foreground">{Math.round(settings.lightingStrength * 100)}%</span></div>
                    <input id="strength" type="range" min={0.1} max={1} step={0.05} value={settings.lightingStrength} onChange={(event) => set({ lightingStrength: Number(event.target.value) })} />
                  </div>
                )}
                <SwitchField label="Crop to a square" hint="Takes the centered square; most engines expect square textures." checked={settings.square} onChange={(square) => set({ square, size: square ? settings.size : 0 })} />
                {settings.square && (
                  <div className="grid gap-1.5">
                    <p className="text-[13px] font-medium text-foreground/85">Output size</p>
                    <PresetPicker size="sm" label="Output size" value={settings.size} onChange={(size) => size !== null && set({ size })} options={[{ value: 0 as const, label: "Original" }, ...([256, 512, 1024, 2048] as const).map((size) => ({ value: size, label: `${size}` }))]} />
                  </div>
                )}
              </div>
            </Panel>
          </div>

          <div className="lg:sticky lg:top-24">
            <Panel title={compare ? "Original, tiled 3 × 3" : "Result, tiled 3 × 3"} actions={job.busy ? <span className="text-xs text-muted-foreground">Updating…</span> : undefined} bodyClassName="p-0">
              <div
                role="img"
                aria-label={compare ? "The original texture repeated in a 3 by 3 grid, showing its seams" : "The seamless texture repeated in a 3 by 3 grid"}
                className={cn("relative aspect-square w-full bg-muted", !shown && "animate-pulse")}
                style={shown ? { backgroundImage: `url(${shown})`, backgroundSize: `${100 / 3}% ${100 / 3}%`, imageRendering: "auto" } : undefined}
              >
                {borders && <div className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3">{Array.from({ length: 9 }, (_, index) => <span key={index} className="border border-dashed border-pop-carrot/80" />)}</div>}
              </div>
              <div className="flex flex-wrap items-center gap-4 border-t-2 border-dashed border-border px-4 py-3">
                <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground"><input type="checkbox" checked={compare} onChange={(event) => setCompare(event.target.checked)} />Show the original</label>
                <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground"><input type="checkbox" checked={borders} onChange={(event) => setBorders(event.target.checked)} />Tile borders</label>
              </div>
            </Panel>
          </div>
        </div>
      )}

      {job.busy && !result && <JobProgressBar progress={job.progress} onCancel={job.cancel} />}
      {job.error && <ErrorNote>{job.error}</ErrorNote>}

      {result && (
        <ResultList
          title="Seamless texture ready"
          compare={false}
          items={[{
            id: "texture", name: `${baseName}-seamless.png`, before: file?.size ?? 0, after: result.png.size,
            detail: `${result.width} × ${result.height} px · edge contrast ${result.before.toFixed(1)}× → ${result.after.toFixed(2)}× (1.0 is seamless)`,
            warnings: result.warnings,
            onDownload: () => downloadBlob(result.png, `${baseName}-seamless.png`),
          }]}
        />
      )}
    </div>
  );
}
