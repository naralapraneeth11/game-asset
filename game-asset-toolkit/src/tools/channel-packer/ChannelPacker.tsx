"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Download, Layers, X } from "lucide-react";
import { DropZone } from "@/components/tool/DropZone";
import { buttonClass } from "@/components/tool/buttons";
import { formatBytes } from "@/lib/format";
import { cn } from "@/lib/utils";
import { createZip, downloadBlob } from "@/tools/local-files/download";
import { ErrorNote, JobProgressBar, Panel, SelectField } from "@/tools/game-kit/ui";
import { useWorkerJob } from "@/tools/game-kit/useWorkerJob";
import { Slider } from "@/tools/palette-reducer/views";
import { DEFAULTS, INPUT_KINDS, LAYOUTS, groupSets, guessKind, type InputKind, type LayoutId, type Signal } from "./channels";
import type { PackRequest, PackResult, PackedSet } from "./pack.worker";

export type PackerMode = "auto" | "mask-map" | "orm";

const ACCEPT = ".png,.jpg,.jpeg,.tga,.tif,.tiff,.psd,.webp,.bmp,image/png,image/jpeg,image/webp,image/bmp,image/tiff";
const IMAGE = /\.(png|jpe?g|tga|tiff?|psd|webp|bmp)$/i;
const MAX_FILES = 200;
const workerFactory = () => new Worker(new URL("./pack.worker.ts", import.meta.url), { type: "module" });
const LAYOUT_OPTIONS = (Object.keys(LAYOUTS) as LayoutId[]).map((value) => ({ value, label: LAYOUTS[value].label }));
const SIGNAL_LABELS: Record<Signal, string> = { ao: "Occlusion", roughness: "Roughness", smoothness: "Smoothness", metallic: "Metallic", height: "Height", detail: "Detail mask", opacity: "Opacity" };

interface Entry { id: string; file: File; kind: InputKind }

/** One channel of the packed preview, drawn in gray. */
function ChannelTile({ set, channel, label }: { set: PackedSet; channel: number; label: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const preview = set.preview;
    const element = canvas.current;
    if (!preview || !element) return;
    element.width = preview.width; element.height = preview.height;
    const context = element.getContext("2d");
    if (!context) return;
    const image = context.createImageData(preview.width, preview.height);
    for (let i = 0; i < preview.width * preview.height; i++) {
      const value = preview.data[i * 4 + channel];
      image.data[i * 4] = image.data[i * 4 + 1] = image.data[i * 4 + 2] = value; image.data[i * 4 + 3] = 255;
    }
    context.putImageData(image, 0, 0);
  }, [set, channel]);
  return (
    <figure className="grid gap-1">
      <canvas ref={canvas} className="aspect-square w-full rounded-lg border-2 border-border bg-muted object-contain [image-rendering:auto]" role="img" aria-label={`${"RGBA"[channel]} channel: ${label}`} />
      <figcaption className="truncate text-center text-[11px] text-muted-foreground"><span className="font-semibold text-foreground">{"RGBA"[channel]}</span> {label}</figcaption>
    </figure>
  );
}

export default function ChannelPacker({ mode = "auto" }: { mode?: PackerMode }) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [layout, setLayout] = useState<LayoutId>(mode === "orm" ? "orm" : "mask-map");
  const [fallbacks, setFallbacks] = useState<Partial<Record<Signal, number>>>({});
  const [results, setResults] = useState<PackResult | null>(null);
  const [notice, setNotice] = useState("");
  const [zipping, setZipping] = useState(false);
  const job = useWorkerJob<PackRequest, PackResult>(workerFactory, "The textures couldn’t be packed. Reload the page and retry.");
  const { run, cancel } = job;

  const add = (files: File[]) => {
    const images = files.filter((file) => IMAGE.test(file.name));
    const skipped = files.length - images.length;
    const room = MAX_FILES - entries.length;
    const taken = images.slice(0, Math.max(0, room));
    setNotice([skipped ? `${skipped} ${skipped === 1 ? "file isn’t" : "files aren’t"} a texture and ${skipped === 1 ? "was" : "were"} skipped.` : "", images.length > taken.length ? `Only ${MAX_FILES} files at a time.` : ""].filter(Boolean).join(" "));
    setEntries((current) => [...current, ...taken.map((file) => ({ id: `${file.name}-${file.size}-${Math.random().toString(36).slice(2)}`, file, kind: guessKind(file.name).kind ?? "ignore" }))]);
  };
  const remove = (id: string) => setEntries((current) => current.filter((entry) => entry.id !== id));
  const setKind = (id: string, kind: InputKind) => setEntries((current) => current.map((entry) => (entry.id === id ? { ...entry, kind } : entry)));
  const clear = () => { cancel(); setEntries([]); setResults(null); setNotice(""); };

  const sets = useMemo(() => groupSets(entries.map((entry) => ({ name: entry.file.name, entry }))).map((set) => ({ name: set.name, entries: set.inputs.map((input) => input.file.entry) })), [entries]);
  const key = JSON.stringify([entries.map((entry) => [entry.id, entry.kind]), layout, fallbacks]);
  useEffect(() => {
    if (!sets.length) { setResults(null); return; }
    let live = true;
    const timer = setTimeout(async () => {
      const result = await run({ sets: sets.map((set) => ({ name: set.name, inputs: set.entries.map((entry) => ({ file: entry.file, name: entry.file.name, kind: entry.kind })) })), layout, fallbacks }, "Packing");
      if (live && result) setResults(result);
    }, 200);
    return () => { live = false; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- key stands for sets, layout and fallbacks
  }, [key, run]);

  const used = LAYOUTS[layout].channels?.map((spec) => spec.signal).filter((signal): signal is Signal => signal !== "one" && signal !== "zero") ?? [];
  const adjustable = [...new Set(used)].filter((signal) => results?.some((set) => set.missing.includes(signal)));
  const outputs = (results ?? []).flatMap((set) => set.files);
  const downloadAll = async () => {
    if (!outputs.length) return;
    if (outputs.length === 1) { downloadBlob(outputs[0].blob, outputs[0].name); return; }
    setZipping(true);
    try { downloadBlob(await createZip(outputs.map((file) => ({ name: file.name, blob: file.blob }))), layout === "separate" ? "separate-maps.zip" : `packed${LAYOUTS[layout].suffix.toLowerCase()}.zip`); }
    finally { setZipping(false); }
  };
  const resultFor = (name: string) => results?.find((set) => set.name === name);
  const title = mode === "orm" ? "Drop AO, roughness and metallic maps to pack an ORM texture" : mode === "mask-map" ? "Drop metallic, AO and roughness maps to make a Unity mask map" : "Drop texture maps to pack their channels";

  return (
    <div className="space-y-5">
      <DropZone compact={entries.length > 0} accept={ACCEPT} multiple title={entries.length ? "Add more maps" : title} hint={entries.length ? "PNG, JPEG, TGA, TIFF or PSD" : "PNG, JPEG, TGA, TIFF or PSD · several texture sets at once is fine · nothing is uploaded"} icon={<Layers className="h-6 w-6" aria-hidden />} buttonLabel="Choose maps" onFiles={add} />
      {notice && <p className="rounded-2xl border-2 border-border bg-surface-elevated px-4 py-3 text-sm text-muted-foreground" role="status">{notice}</p>}
      {job.busy && <JobProgressBar progress={job.progress} onCancel={cancel} />}
      {job.error && <ErrorNote>{job.error}</ErrorNote>}

      {entries.length > 0 && (
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="grid min-w-0 gap-5">
            {sets.map((set) => {
              const result = resultFor(set.name);
              const channels = LAYOUTS[layout].channels;
              return (
                <Panel key={set.name} title={set.name} actions={result?.files.length ? (
                  <button type="button" className={buttonClass("secondary", "sm")} onClick={() => result.files.length === 1 ? downloadBlob(result.files[0].blob, result.files[0].name) : void createZip(result.files.map((f) => ({ name: f.name, blob: f.blob }))).then((zip) => downloadBlob(zip, `${set.name}-maps.zip`))}>
                    <Download className="h-3.5 w-3.5" aria-hidden />{result.files.length === 1 ? result.files[0].name : `${result.files.length} maps (ZIP)`}
                  </button>
                ) : null}>
                  <div className="grid gap-4">
                    <ul className="grid gap-2" aria-label={`Maps in ${set.name}`}>
                      {set.entries.map((entry) => (
                        <li key={entry.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 sm:grid-cols-[minmax(0,1fr)_minmax(0,15rem)_auto]">
                          <span className="truncate text-sm font-medium" title={entry.file.name}>{entry.file.name} <span className="text-xs font-normal text-muted-foreground">{formatBytes(entry.file.size)}</span></span>
                          <select aria-label={`What ${entry.file.name} is`} className="col-span-2 row-start-2 h-9 min-w-0 rounded-xl border-2 border-border bg-surface-elevated px-2 text-sm sm:col-span-1 sm:col-start-2 sm:row-start-1" value={entry.kind} onChange={(event) => setKind(entry.id, event.target.value as InputKind)}>
                            {INPUT_KINDS.map((kind) => <option key={kind.value} value={kind.value}>{kind.label}</option>)}
                          </select>
                          <button type="button" className="col-start-2 row-start-1 flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-hover hover:text-foreground sm:col-start-3" aria-label={`Remove ${entry.file.name}`} onClick={() => remove(entry.id)}><X className="h-4 w-4" aria-hidden /></button>
                        </li>
                      ))}
                    </ul>
                    {result?.error ? <ErrorNote>{result.error}</ErrorNote> : result?.note ? <p className="text-sm text-muted-foreground">{result.note}</p> : result && (
                      <>
                        {channels && result.preview && (
                          <div className="grid grid-cols-4 gap-2" aria-label="Packed channels">
                            {channels.map((spec, index) => <ChannelTile key={index} set={result} channel={index} label={spec.signal === "one" ? "white" : spec.signal === "zero" ? "black" : SIGNAL_LABELS[spec.signal]} />)}
                          </div>
                        )}
                        <div className="grid gap-1 text-xs leading-relaxed text-muted-foreground" aria-label={`Result for ${set.name}`}>
                          {result.files.map((file) => <p key={file.name}><span className="font-medium text-foreground">{file.name}</span> · {result.width} × {result.height} · {formatBytes(file.blob.size)} · {file.channels}</p>)}
                          {result.missing.length > 0 && <p>No {result.missing.map((signal) => SIGNAL_LABELS[signal].toLowerCase()).join(" or ")} map, so {result.missing.length === 1 ? "it’s" : "they’re"} filled with {result.missing.map((signal) => `${Math.round((fallbacks[signal] ?? DEFAULTS[signal]) * 100)}%`).join(" and ")}.</p>}
                          {result.resized.length > 0 && <p>{result.resized.join(", ")} {result.resized.length === 1 ? "was" : "were"} resized to {result.width} × {result.height} to match the largest map.</p>}
                        </div>
                      </>
                    )}
                    {!result && <p className="text-sm text-muted-foreground">Packing…</p>}
                  </div>
                </Panel>
              );
            })}
          </div>

          <div className="grid min-w-0 gap-5">
            <Panel title="Output">
              <div className="grid gap-4">
                <SelectField<LayoutId> label="Pack into" value={layout} onChange={setLayout} options={LAYOUT_OPTIONS} hint={LAYOUTS[layout].note} />
                {adjustable.map((signal) => (
                  <Slider key={signal} id={`fallback-${signal}`} label={`${SIGNAL_LABELS[signal]} where there’s no map`} value={Math.round((fallbacks[signal] ?? DEFAULTS[signal]) * 100)} min={0} max={100} step={1} format={(value) => `${value}%`} onChange={(value) => setFallbacks((current) => ({ ...current, [signal]: value / 100 }))} />
                ))}
                <button type="button" className={buttonClass("primary", "lg", "w-full")} disabled={!outputs.length || job.busy || zipping} onClick={() => void downloadAll()}>
                  <Download className="h-4 w-4" aria-hidden />{outputs.length > 1 ? `Download all ${outputs.length} (ZIP)` : outputs.length === 1 ? `Download ${outputs[0].name}` : "Download"}
                </button>
                <button type="button" className={cn(buttonClass("ghost", "sm"), "w-fit")} onClick={clear}>Remove all maps</button>
                <p className="text-xs leading-relaxed text-muted-foreground">Files are grouped into sets by name: Rock_AO.png and Rock_Roughness.png pack together. Packed inputs (ORM, mask maps) can be repacked or unpacked. Values are copied exactly, with no color conversion.</p>
              </div>
            </Panel>
          </div>
        </div>
      )}
    </div>
  );
}
