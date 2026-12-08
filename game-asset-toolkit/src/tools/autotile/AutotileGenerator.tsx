"use client";
/* eslint-disable @next/next/no-img-element */

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Blocks, Sparkles } from "lucide-react";
import { AdvancedPanel } from "@/components/tool/AdvancedPanel";
import { DropZone } from "@/components/tool/DropZone";
import { PresetPicker } from "@/components/tool/PresetPicker";
import { ResultList } from "@/components/tool/ResultList";
import { buttonClass } from "@/components/tool/buttons";
import { formatBytes } from "@/lib/format";
import { useObjectUrl } from "@/lib/useObjectUrl";
import { cn } from "@/lib/utils";
import { createZip, downloadBlob, type DownloadFile } from "@/tools/local-files/download";
import { ErrorNote, FileBar, NumberField, Panel, SwitchField } from "@/tools/game-kit/ui";
import { AUTOTILE_LIMITS, ROLES, TEMPLATES, checkLayout, findTemplates, generate, godotTileset, guessLayout, jsonTileset, sourceQuarter, tiledTileset, toRpgMaker, type Image, type Role, type TemplateKind, type TileMode } from "./autotile";
import { Painter } from "./Painter";
import { SAMPLE_NAMES, sampleTemplate } from "./sample";

const ACCEPT = "image/png,image/webp,image/gif,.png,.webp,.gif";
const ROLE_LOOK: Record<Role, { label: string; color: string }> = {
  outer: { label: "Outer corners", color: "#ff77a8" },
  hEdge: { label: "Top and bottom edges", color: "#ffcd75" },
  vEdge: { label: "Left and right edges", color: "#ef7d57" },
  fill: { label: "Middle", color: "#38b764" },
  inner: { label: "Inner corners", color: "#41a6f6" },
};

interface Source { image: Image; url: string; name: string; bytes: number; sample: boolean }

async function decode(file: File): Promise<Image> {
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error("This file could not be read as an image. Use a PNG, WebP or GIF."); });
  try {
    if (bitmap.width > AUTOTILE_LIMITS.side || bitmap.height > AUTOTILE_LIMITS.side) throw new Error(`Images up to ${AUTOTILE_LIMITS.side} px per side are supported.`);
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width; canvas.height = bitmap.height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("The browser could not allocate a canvas.");
    ctx.drawImage(bitmap, 0, 0);
    return { rgba: ctx.getImageData(0, 0, bitmap.width, bitmap.height).data, width: bitmap.width, height: bitmap.height };
  } finally { bitmap.close(); }
}

async function toPng(image: Image): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = image.width; canvas.height = image.height;
  canvas.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(image.rgba), image.width, image.height), 0, 0);
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("The PNG could not be written."))), "image/png"));
}

async function samplePngUrl(image: Image): Promise<string> { return URL.createObjectURL(await toPng(image)); }

export default function AutotileGenerator() {
  const [source, setSource] = useState<Source | null>(null);
  const [kind, setKind] = useState<TemplateKind>("simple");
  const [tile, setTile] = useState(16);
  const [mode, setMode] = useState<TileMode>("blob");
  const [names, setNames] = useState<string[]>([]);
  const [guide, setGuide] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [outputs, setOutputs] = useState<{ png: Blob; a2: Blob } | null>(null);
  const [atlas, setAtlas] = useState<ImageBitmap | null>(null);
  const [zipping, setZipping] = useState(false);

  useEffect(() => () => { if (source) URL.revokeObjectURL(source.url); }, [source]);
  useEffect(() => () => atlas?.close(), [atlas]);

  const open = async (file: File | null, sample = false) => {
    setError(null);
    try {
      const image = sample ? sampleTemplate(16, 2) : await decode(file!);
      const url = sample ? await samplePngUrl(image) : URL.createObjectURL(file!);
      const guess = guessLayout(image.width, image.height, image);
      if (guess) { setKind(guess.kind); setTile(guess.tile); }
      setNames(sample ? [...SAMPLE_NAMES] : []);
      setSource({ image, url, name: sample ? "sample-terrain" : file!.name.replace(/\.[^.]+$/, ""), bytes: sample ? 0 : file!.size, sample });
    } catch (problem) { setError(problem instanceof Error ? problem.message : "This image could not be opened."); }
  };

  const layoutError = source ? checkLayout(source.image.width, source.image.height, kind, tile) : null;
  const slots = useMemo(() => (source && !layoutError ? findTemplates(source.image, kind, tile) : []), [source, kind, tile, layoutError]);
  const tileset = useMemo(() => (source && slots.length ? generate(source.image, kind, tile, mode, slots, names) : null), [source, kind, tile, mode, slots, names]);

  // Encode the downloads and the painter's atlas whenever the tiles change.
  useEffect(() => {
    if (!tileset || !source) { setOutputs(null); setAtlas(null); return; }
    let live = true;
    void (async () => {
      const [png, a2, bitmap] = await Promise.all([toPng(tileset.image), toPng(toRpgMaker(source.image, kind, tile, slots)), createImageBitmap(new ImageData(new Uint8ClampedArray(tileset.image.rgba), tileset.image.width, tileset.image.height))]);
      if (!live) { bitmap.close(); return; }
      setOutputs({ png, a2 });
      setAtlas(bitmap);
    })().catch(() => live && setError("The tiles could not be encoded."));
    return () => { live = false; };
  }, [tileset, source, kind, tile, slots]);

  const base = (source?.name ?? "terrain").replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "") || "terrain";
  const pngName = `${base}-autotile.png`;
  const files = useMemo((): (DownloadFile & { detail: string })[] => {
    if (!tileset || !outputs) return [];
    const text = (content: string) => new Blob([content], { type: "text/plain" });
    const count = `${tileset.terrains.length} ${tileset.terrains.length === 1 ? "terrain" : "terrains"}`;
    return [
      { name: pngName, blob: outputs.png, detail: `${tileset.image.width} × ${tileset.image.height} px · ${tileset.mode === "blob" ? 47 : 16} tiles per terrain · ${count}` },
      { name: `${base}-autotile.tres`, blob: text(godotTileset(tileset, pngName)), detail: "Godot 4 TileSet with terrain peering bits; keep it next to the PNG" },
      { name: `${base}-autotile.tsx`, blob: text(tiledTileset(tileset, base, pngName)), detail: "Tiled tileset with a terrain (wang) set per terrain" },
      { name: `${base}-autotile.json`, blob: text(jsonTileset(tileset, pngName)), detail: "Tile positions and a 256-entry lookup for custom engines" },
      { name: `${base}-rpgmaker-a2.png`, blob: outputs.a2, detail: "RPG Maker MV/MZ A2 autotile blocks" },
    ];
  }, [tileset, outputs, base, pngName]);

  const downloadZip = async () => {
    setZipping(true);
    try { downloadBlob(await createZip(files), `${base}-autotile.zip`); }
    catch { setError("The ZIP could not be created."); }
    finally { setZipping(false); }
  };

  const tilesetUrl = useObjectUrl(outputs?.png);
  const info = TEMPLATES[kind];
  const half = tile / 2;

  return (
    <div className="grid gap-4">
      <DropZone
        accept={ACCEPT}
        multiple={false}
        compact={!!source}
        onFiles={(picked) => void open(picked[0] ?? null)}
        title="Drop an autotile template"
        hint={source ? "Drop another template to replace this one" : "An RPG Maker A2 block or sheet, or a 3 × 3 island with inner corners · PNG"}
        icon={<Blocks aria-hidden />}
        buttonLabel="Choose a template"
        actions={<button type="button" className={buttonClass("secondary", "md")} onClick={() => void open(null, true)}><Sparkles className="h-4 w-4" aria-hidden />Try the sample</button>}
        footer={<span className="text-muted-foreground">Makes all 47 tiles, plus ready-to-paint terrain files for Godot 4 and Tiled.</span>}
      />
      {source && <FileBar name={source.sample ? "Sample: grass and water" : `${source.name}`} detail={`${source.image.width} × ${source.image.height} px${source.bytes ? ` · ${formatBytes(source.bytes)}` : ""}`} onRemove={() => { setSource(null); setOutputs(null); setNames([]); }} />}
      {error && <ErrorNote>{error}</ErrorNote>}

      {source && (
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,0.9fr)_minmax(360px,1.1fr)]">
          <div className="grid min-w-0 gap-4">
            <Panel title="Template">
              <div className="grid gap-4">
                <PresetPicker label="Template layout" value={kind} onChange={(value) => value && setKind(value)} className="sm:!grid-cols-2" options={[
                  { value: "simple", label: "3 × 3 + inner corners", hint: "5 × 3 tiles" },
                  { value: "rpgmaker", label: "RPG Maker A2", hint: "2 × 3 tiles; whole sheets too" },
                ]} />
                <div className="grid gap-1.5">
                  <NumberField label="Tile size" suffix="px" value={tile} min={AUTOTILE_LIMITS.tileMin} max={AUTOTILE_LIMITS.tileMax} step={2} onChange={(value) => setTile(Math.round(value))} />
                  <PresetPicker size="sm" label="Common tile sizes" value={[16, 24, 32, 48].includes(tile) ? tile : null} onChange={(value) => value && setTile(value)} options={[16, 24, 32, 48].map((size) => ({ value: size, label: `${size}` }))} />
                </div>
                {layoutError ? <ErrorNote>{layoutError}</ErrorNote> : !slots.length ? <ErrorNote>No template found: the image is empty at this layout and tile size.</ErrorNote> : (
                  <p className="text-xs text-muted-foreground">{slots.length === 1 ? "One terrain found." : `${slots.length} terrains found.`} {info.summary}.</p>
                )}
                <div className="grid gap-2">
                  <div className="checker relative overflow-hidden rounded-xl border-2 border-border">
                    <img src={source.url} alt="Your template" className="block h-auto w-full [image-rendering:pixelated]" draggable={false} />
                    {guide && !layoutError && slots.length > 0 && (
                      <svg viewBox={`0 0 ${source.image.width} ${source.image.height}`} className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden>
                        {slots.slice(0, AUTOTILE_LIMITS.templates).map((slot, index) => (
                          <g key={index}>
                            {index === 0 && ROLES.flatMap((part) => [0, 1, 2, 3].map((quadrant) => {
                              const [qx, qy] = sourceQuarter(kind, quadrant, part);
                              return <rect key={`${part}-${quadrant}`} x={slot.ox + qx * half + 0.5} y={slot.oy + qy * half + 0.5} width={half - 1} height={half - 1} fill={ROLE_LOOK[part].color} fillOpacity={0.3} stroke={ROLE_LOOK[part].color} strokeWidth={Math.max(1, tile / 24)} />;
                            }))}
                            <rect x={slot.ox + 0.5} y={slot.oy + 0.5} width={info.cols * tile - 1} height={info.rows * tile - 1} fill="none" stroke="#ff6b2c" strokeWidth={Math.max(1, tile / 16)} strokeDasharray={`${tile / 4} ${tile / 8}`} />
                          </g>
                        ))}
                      </svg>
                    )}
                  </div>
                  <SwitchField label="Show the template guide" hint="Colors the parts of the first template that each tile is built from." checked={guide} onChange={setGuide} />
                  {guide && (
                    <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                      {ROLES.map((part) => <li key={part} className="flex items-center gap-1.5"><span aria-hidden className="h-2.5 w-2.5 rounded-sm" style={{ background: ROLE_LOOK[part].color }} />{ROLE_LOOK[part].label}</li>)}
                    </ul>
                  )}
                </div>
              </div>
            </Panel>

            <Panel title="Output">
              <div className="grid gap-4">
                <PresetPicker label="Tile set" value={mode} onChange={(value) => value && setMode(value)} className="sm:!grid-cols-2" options={[
                  { value: "blob", label: "47 tiles", hint: "Corners and sides; inner corners" },
                  { value: "sides", label: "16 tiles", hint: "Sides only; simpler shapes" },
                ]} />
                {slots.length > 0 && (
                  <AdvancedPanel title="Terrain names" summary={`${(tileset?.terrains ?? []).slice(0, 3).map((terrain) => terrain.name).join(", ")}${slots.length > 3 ? "…" : ""}`}>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {slots.map((slot, index) => (
                        <label key={index} className="flex items-center gap-2 text-xs">
                          <span aria-hidden className="h-4 w-4 shrink-0 rounded border border-pop-ink/40" style={{ background: slot.color }} />
                          <span className="sr-only">Name of terrain {index + 1}</span>
                          <input value={names[index] ?? ""} placeholder={`Terrain ${index + 1}`} maxLength={40} onChange={(event) => setNames((current) => { const next = [...current]; next[index] = event.target.value; return next; })} className="h-9 w-full min-w-0 rounded-lg border-2 border-border bg-background px-2 text-sm" />
                        </label>
                      ))}
                    </div>
                  </AdvancedPanel>
                )}
                <p className="text-xs text-muted-foreground">Seeing thin lines between tiles in your engine? Run the PNG through the <Link href="/tileset-extruder" className="font-medium text-accent-text underline underline-offset-2">Tileset Extruder</Link>.</p>
              </div>
            </Panel>
          </div>

          <div className="grid min-w-0 gap-4 lg:sticky lg:top-24">
            {tileset && (
              <Panel title="Paint to test" bodyClassName="p-0">
                <Painter key={`${tileset.terrains.length}`} tileset={tileset} atlas={atlas} />
              </Panel>
            )}
            {tileset && tilesetUrl && (
              <Panel title="Generated tiles" actions={<span className="text-xs tabular-nums text-muted-foreground">{tileset.columns} × {tileset.rows} tiles</span>}>
                <div className="checker overflow-hidden rounded-xl border-2 border-border p-2">
                  <img src={tilesetUrl} alt="The generated autotile set" className={cn("mx-auto block h-auto w-full max-w-full [image-rendering:pixelated]")} draggable={false} />
                </div>
              </Panel>
            )}
          </div>
        </div>
      )}

      {files.length > 0 && (
        <ResultList
          title="Autotiles ready"
          compare={false}
          onDownloadAll={() => void downloadZip()}
          downloadAllBusy={zipping}
          items={files.map((file) => ({ id: file.name, name: file.name, before: 0, after: file.blob.size, detail: file.detail, onDownload: () => downloadBlob(file.blob, file.name) }))}
        />
      )}
    </div>
  );
}
