"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Globe2, LoaderCircle, RotateCw } from "lucide-react";
import { DropZone } from "@/components/tool/DropZone";
import { PresetPicker } from "@/components/tool/PresetPicker";
import { ResultList } from "@/components/tool/ResultList";
import { buttonClass } from "@/components/tool/buttons";
import { useObjectUrl } from "@/lib/useObjectUrl";
import { cn } from "@/lib/utils";
import { createZip, downloadBlob } from "@/tools/local-files/download";
import { ErrorNote, FileBar, JobProgressBar, Panel, SelectField, ShortcutHint, inputClass, useToolShortcuts } from "@/tools/game-kit/ui";
import { useWorkerJob } from "@/tools/game-kit/useWorkerJob";
import { ENGINES, FACES, type Engine, type Face, type Layout } from "./cubemap";
import type { Assign, Naming, OutputPlan, SkyInfo, SkyOutput, SkyRequest, SkyResult, SourcePlan } from "./skybox.worker";
import type { SkyView } from "./skyview";

const ACCEPT = "image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp,.hdr";
const LAYOUT_LABELS: Record<Layout, string> = { panorama: "Panorama (2:1)", "cross-h": "Horizontal cross (4:3)", "cross-v": "Vertical cross (3:4)", "strip-h": "Strip, 6 × 1", "strip-v": "Column, 1 × 6", "grid-3x2": "Grid, 3 × 2", "grid-2x3": "Grid, 2 × 3 (Godot default)", faces: "Six separate faces" };
const FACE_LABELS: Record<Face, string> = { px: "+X right", nx: "−X left", py: "+Y up", ny: "−Y down", pz: "+Z front", nz: "−Z back" };
/** Where each face sits when the six are shown as a horizontal cross. */
const CROSS: Record<Face, string> = { py: "col-start-2 row-start-1", nx: "col-start-1 row-start-2", pz: "col-start-2 row-start-2", px: "col-start-3 row-start-2", nz: "col-start-4 row-start-2", ny: "col-start-2 row-start-3" };
const NAMING: { value: Naming; label: string }[] = [{ value: "pxnx", label: "px, nx, py, ny, pz, nz" }, { value: "posneg", label: "posx, negx, posy …" }, { value: "words", label: "right, left, top, bottom, front, back" }];
const workerFactory = () => new Worker(new URL("./skybox.worker.ts", import.meta.url), { type: "module" });

function Thumb({ bitmap }: { bitmap: ImageBitmap }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => { const target = canvas.current; if (!target) return; target.width = bitmap.width; target.height = bitmap.height; target.getContext("2d")!.drawImage(bitmap, 0, 0); }, [bitmap]);
  return <canvas ref={canvas} className="aspect-square w-full rounded-md" aria-hidden />;
}

export default function Skybox() {
  const [files, setFiles] = useState<File[]>([]);
  const [info, setInfo] = useState<SkyInfo | null>(null);
  const [assign, setAssign] = useState<Assign | null>(null);
  const [engine, setEngine] = useState<Engine>("unity");
  const [plan, setPlan] = useState<Omit<OutputPlan, "engine">>({ layout: "cross-h", format: "png", size: 0, yaw: 0, exposure: 0, name: "sky", naming: "pxnx" });
  const [output, setOutput] = useState<SkyOutput | null>(null);
  const [zipping, setZipping] = useState(false);
  const [viewError, setViewError] = useState("");
  const inspect = useWorkerJob<SkyRequest, SkyResult>(workerFactory, "The images couldn't be read. Try smaller ones.");
  const convert = useWorkerJob<SkyRequest, SkyResult>(workerFactory, "The sky couldn't be converted. Try a smaller size.");
  const canvas = useRef<HTMLCanvasElement>(null);
  const view = useRef<SkyView | null>(null);
  const previewUrl = useObjectUrl(output?.preview);
  const { run: runInspect } = inspect;

  useEffect(() => () => { view.current?.dispose(); view.current = null; }, []);
  const setOut = (patch: Partial<Omit<OutputPlan, "engine">>) => { setPlan((current) => ({ ...current, ...patch })); setOutput(null); };

  const choose = (next: Engine) => {
    setEngine(next);
    setOutput(null);
    if (next === "custom") return;
    const preset = ENGINES[next];
    setPlan((current) => ({ ...current, layout: preset.layout, format: preset.hdr && info?.hdr ? "hdr" : current.format === "hdr" && !info?.hdr ? "png" : preset.hdr ? current.format : current.format === "hdr" ? "png" : current.format, naming: next === "three" ? "pxnx" : current.naming }));
  };

  const add = (dropped: File[]) => {
    const images = dropped.filter((file) => /^image\//.test(file.type) || /\.(png|jpe?g|webp|hdr)$/i.test(file.name));
    setOutput(null); setInfo(null); setAssign(null);
    setFiles(images.slice(0, 6));
    setPlan((current) => ({ ...current, name: (images[0]?.name.replace(/\.[^.]+$/, "").replace(/[_-]?(px|nx|py|ny|pz|nz|posx|negx|right|left|front|back|top|bottom|up|down)$/i, "").replace(/[^A-Za-z0-9_-]/g, "_") || "sky").slice(0, 40) }));
  };

  // Read the source and build the 3D preview; again whenever the face assignment or exposure changes.
  const sourcePlan = useMemo<SourcePlan | undefined>(() => (info?.kind === "faces" && assign ? { kind: "faces", assign } : undefined), [info?.kind, assign]);
  const sourceKey = JSON.stringify(sourcePlan ?? null);
  useEffect(() => {
    if (!files.length) return;
    let stale = false;
    const timer = setTimeout(async () => {
      const result = await runInspect({ mode: "inspect", files, source: sourceKey === "null" ? undefined : (JSON.parse(sourceKey) as SourcePlan), exposure: plan.exposure }, "Reading the sky");
      if (stale || !result || !("info" in result)) return;
      setInfo(result.info);
      if (result.info.assign) setAssign((current) => current ?? result.info.assign);
      if (result.info.hdr) setPlan((current) => (engine !== "custom" && ENGINES[engine as Exclude<Engine, "custom">].hdr && current.format !== "hdr" ? { ...current, format: "hdr" } : current));
      else setPlan((current) => (current.format === "hdr" ? { ...current, format: "png" } : current));
    }, 120);
    return () => { stale = true; clearTimeout(timer); };
    // engine only seeds the format on first read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [files, sourceKey, plan.exposure, runInspect]);

  // The 3D view follows the latest preview.
  useEffect(() => {
    if (!info || !canvas.current) return;
    let cancelled = false;
    (async () => {
      try {
        if (!view.current) {
          const { SkyView } = await import("./skyview");
          if (cancelled || !canvas.current) return;
          view.current = new SkyView(canvas.current);
        }
        view.current.setPanorama(info.preview.pixels, info.preview.width, info.preview.height);
      } catch { if (!cancelled) setViewError("This browser can’t show the 3D preview (WebGL is off or unavailable). Conversion still works."); }
    })();
    return () => { cancelled = true; };
  }, [info]);

  const run = useCallback(async () => {
    if (!info || convert.busy) return;
    setOutput(null);
    const result = await convert.run({ mode: "convert", files, source: sourcePlan, output: { ...plan, engine } }, "Converting the sky");
    if (result && "output" in result) setOutput(result.output);
  }, [convert, engine, files, info, plan, sourcePlan]);
  useToolShortcuts(() => void run(), convert.cancel, convert.busy);

  const remove = () => { setFiles([]); setInfo(null); setAssign(null); setOutput(null); view.current?.dispose(); view.current = null; };
  const downloadZip = async () => {
    if (!output) return;
    setZipping(true);
    try { downloadBlob(await createZip(output.files.map(({ name, blob }) => ({ name, blob }))), `${plan.name || "sky"}-skybox.zip`); }
    finally { setZipping(false); }
  };

  const turnFace = (face: Face) => assign && setAssign({ ...assign, [face]: { ...assign[face], turn: (assign[face].turn + 1) % 4 } });
  const pickFace = (face: Face, file: number) => {
    if (!assign) return;
    const other = FACES.find((key) => key !== face && assign[key].file === file);
    setAssign({ ...assign, [face]: { file, turn: assign[face].turn }, ...(other ? { [other]: { file: assign[face].file, turn: assign[other].turn } } : {}) });
  };
  const swapSides = () => assign && setAssign({ ...assign, px: assign.nx, nx: assign.px });

  const autoSize = info ? Math.min(4096, info.faceSize) : 0;
  const busy = convert.busy;
  const preset = engine === "custom" ? null : ENGINES[engine];
  const sourceLabel = info ? (info.kind === "panorama" ? `Panorama · ${info.width} × ${info.height}` : info.kind === "layout" ? `${LAYOUT_LABELS[info.layout!]} · faces ${info.faceSize} px` : `Six faces · ${info.faceSize} px`) + (info.hdr ? " · HDR" : "") : "";

  return (
    <div className="space-y-5">
      {!files.length ? (
        <DropZone accept={ACCEPT} title="Drop a panorama, a cube layout or six faces" hint="Panoramas (2:1), crosses, strips and grids, or six square face images · PNG, JPEG, WebP or Radiance .hdr" icon={<Globe2 className="h-6 w-6" aria-hidden />} buttonLabel="Choose images" onFiles={add} />
      ) : (
        <FileBar name={files.length === 1 ? files[0].name : `${files.length} face images`} busy={inspect.busy} detail={sourceLabel || "Reading…"} onRemove={remove} />
      )}
      {(inspect.error || convert.error) && <ErrorNote>{inspect.error || convert.error}</ErrorNote>}

      {info && (
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
          <div className="grid min-w-0 gap-5">
            <Panel title="Preview" actions={inspect.busy ? <span className="flex items-center gap-1.5 text-xs text-muted-foreground"><LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden />Updating</span> : null}>
              {viewError ? <p className="rounded-xl border-2 border-border bg-muted px-4 py-6 text-sm text-muted-foreground">{viewError}</p> : (
                <div className="grid gap-2">
                  <div className="relative aspect-[16/9] w-full overflow-hidden rounded-xl border-2 border-border bg-muted">
                    <canvas ref={canvas} className="h-full w-full cursor-grab touch-none active:cursor-grabbing" aria-label="360° preview of the sky. Drag to look around." />
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {([["Front", 0, 0], ["Right", 90, 0], ["Back", 180, 0], ["Left", -90, 0], ["Up", 0, 89], ["Down", 0, -89]] as const).map(([label, yaw, pitch]) => <button key={label} type="button" className={buttonClass("ghost", "sm")} onClick={() => view.current?.look(yaw, pitch)}>{label}</button>)}
                    <span className="ml-auto text-xs text-muted-foreground">Drag to look around · scroll to zoom</span>
                  </div>
                </div>
              )}
            </Panel>
            {info.kind === "faces" && assign && (
              <Panel title="Faces" actions={<button type="button" className={buttonClass("ghost", "sm")} onClick={swapSides}>Swap left and right</button>}>
                <div className="grid grid-cols-4 grid-rows-3 gap-2">
                  {FACES.map((face) => (
                    <div key={face} className={cn("grid min-w-0 gap-1 rounded-xl border-2 border-border p-1.5", CROSS[face])}>
                      <div style={{ transform: `rotate(${assign[face].turn * 90}deg)` }}><Thumb bitmap={info.thumbs[assign[face].file]} /></div>
                      <select className={cn(inputClass, "h-8 px-1.5 text-[11px]")} aria-label={`Image for the ${FACE_LABELS[face]} face`} value={assign[face].file} onChange={(event) => pickFace(face, Number(event.target.value))}>
                        {info.names.map((name, index) => <option key={name + index} value={index}>{name}</option>)}
                      </select>
                      <div className="flex items-center justify-between gap-1"><span className="truncate text-[11px] font-medium">{FACE_LABELS[face]}</span><button type="button" className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground" aria-label={`Turn the ${FACE_LABELS[face]} face`} onClick={() => turnFace(face)}><RotateCw className="h-3.5 w-3.5" aria-hidden /></button></div>
                    </div>
                  ))}
                  <p className="col-span-1 col-start-3 row-start-3 self-end text-[11px] leading-snug text-muted-foreground sm:col-span-2">Matched by file name. If the preview shows seams, swap or turn a face until they line up.</p>
                </div>
              </Panel>
            )}
            {output && previewUrl && (
              <Panel title="Output">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={previewUrl} alt={`The converted ${LAYOUT_LABELS[plan.layout].toLowerCase()}`} className="mx-auto max-h-[420px] w-auto max-w-full rounded-xl border-2 border-border bg-[repeating-conic-gradient(var(--muted)_0_25%,transparent_0_50%)] bg-[length:16px_16px]" />
              </Panel>
            )}
          </div>

          <fieldset disabled={busy} className="grid min-w-0 gap-5">
            <legend className="sr-only">Output settings</legend>
            <Panel title="Output">
              <div className="grid gap-4">
                <div className="grid gap-1.5">
                  <p className="text-[13px] font-medium text-foreground/85">For</p>
                  <PresetPicker size="sm" label="Engine" value={engine} onChange={(value) => value && choose(value as Engine)} options={[...(Object.keys(ENGINES) as Exclude<Engine, "custom">[]).map((value) => ({ value, label: ENGINES[value].label })), { value: "custom" as Engine, label: "Custom" }]} />
                  {preset && <p className="text-xs leading-relaxed text-muted-foreground">{preset.note}</p>}
                </div>
                <SelectField label="Layout" value={plan.layout} onChange={(layout) => { setEngine("custom"); setOut({ layout }); }} options={(Object.keys(LAYOUT_LABELS) as Layout[]).map((value) => ({ value, label: LAYOUT_LABELS[value] }))} />
                {plan.layout === "faces" && <SelectField label="Face file names" value={plan.naming} onChange={(naming) => setOut({ naming })} options={NAMING} />}
                <SelectField label={plan.layout === "panorama" ? "Panorama size" : "Face size"} value={plan.size} onChange={(size) => setOut({ size })} options={[{ value: 0, label: plan.layout === "panorama" ? `Match the source (${autoSize * 4} × ${autoSize * 2})` : `Match the source (${autoSize} px)` }, ...[256, 512, 1024, 2048, 4096].map((size) => ({ value: size, label: plan.layout === "panorama" ? `${size * 4} × ${size * 2}` : `${size} px` }))]} />
                <SelectField label="Format" value={plan.format} onChange={(format) => setOut({ format })} options={[{ value: "png", label: "PNG" }, { value: "jpg", label: "JPEG (smaller)" }, { value: "hdr", label: info.hdr ? "Radiance HDR (keeps full range)" : "Radiance HDR (needs an HDR source)", disabled: !info.hdr }]} />
                {info.hdr && plan.format !== "hdr" && (
                  <div className="grid gap-1">
                    <div className="flex justify-between text-xs"><label htmlFor="exposure" className="font-medium text-foreground/85">Exposure</label><span className="tabular-nums text-muted-foreground">{plan.exposure > 0 ? "+" : ""}{plan.exposure.toFixed(1)} EV</span></div>
                    <input id="exposure" type="range" min={-4} max={4} step={0.1} value={plan.exposure} onChange={(event) => setOut({ exposure: Number(event.target.value) })} />
                    <p className="text-xs text-muted-foreground">HDR is turned into 8-bit with a filmic curve, so bright skies roll off instead of clipping.</p>
                  </div>
                )}
                <div className="grid gap-1">
                  <div className="flex justify-between text-xs"><label htmlFor="yaw" className="font-medium text-foreground/85">Turn the sky (yaw)</label><span className="tabular-nums text-muted-foreground">{plan.yaw}°</span></div>
                  <input id="yaw" type="range" min={-180} max={180} step={5} value={plan.yaw} onChange={(event) => setOut({ yaw: Number(event.target.value) })} />
                  <p className="text-xs text-muted-foreground">Engines disagree on which way is forward. If the sun ends up behind you, turn it here or with the sky’s rotation setting in your engine.</p>
                </div>
                <div className="grid gap-1.5">
                  <label htmlFor="sky-name" className="text-[13px] font-medium text-foreground/85">File name</label>
                  <input id="sky-name" className={cn(inputClass, "font-mono")} value={plan.name} onChange={(event) => setOut({ name: event.target.value })} />
                </div>
                <div>
                  <button type="button" className={buttonClass("primary", "lg", "w-full")} disabled={busy || inspect.busy} onClick={() => void run()}><Globe2 className="h-4 w-4" aria-hidden />Convert</button>
                  <ShortcutHint action="convert" />
                </div>
              </div>
            </Panel>
          </fieldset>
        </div>
      )}

      {convert.busy && <JobProgressBar progress={convert.progress} onCancel={convert.cancel} />}
      {output && (
        <ResultList title="Skybox ready" compare={false} onDownloadAll={() => void downloadZip()} downloadAllBusy={zipping}
          items={output.files.map((file) => ({ id: file.name, name: file.name, before: 0, after: file.blob.size, detail: file.label, onDownload: () => downloadBlob(file.blob, file.name) }))}
          footer={preset ? `${preset.label}: ${preset.note}` : undefined} />
      )}
    </div>
  );
}
