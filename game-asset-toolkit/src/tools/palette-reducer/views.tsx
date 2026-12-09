"use client";
/* eslint-disable @next/next/no-img-element */

import { useEffect, useRef, useState } from "react";
import { Check, Copy, Download } from "lucide-react";
import { buttonClass } from "@/components/tool/buttons";
import { useObjectUrl } from "@/lib/useObjectUrl";
import { cn } from "@/lib/utils";
import { downloadBlob, type DownloadFile } from "@/tools/local-files/download";
import { Panel } from "@/tools/game-kit/ui";
import { PALETTE_LIMITS, paletteFromPixels, parsePaletteText, parseRiffPalette, toHex } from "./palette";

/** Views shared by the Palette Reducer and the Image to Pixel Art page. */

export function Slider({ id, label, value, min, max, step, format, onChange, hint }: { id: string; label: string; value: number; min: number; max: number; step: number; format: (value: number) => string; onChange: (value: number) => void; hint?: string }) {
  return (
    <div className="grid gap-1">
      <div className="flex justify-between text-xs"><label htmlFor={id} className="font-medium text-foreground/85">{label}</label><span className="tabular-nums text-muted-foreground">{format(value)}</span></div>
      <input id={id} type="range" min={min} max={max} step={step} value={value} onChange={(event) => onChange(Number(event.target.value))} />
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

/** A palette as a row of swatches. */
export function Strip({ colors, className }: { colors: readonly string[]; className?: string }) {
  return <span aria-hidden className={cn("flex h-3 overflow-hidden rounded-full border border-pop-ink/40", className)}>{colors.map((color, index) => <span key={`${color}-${index}`} className="h-full flex-1" style={{ background: color }} />)}</span>;
}

export async function readPaletteFile(file: File): Promise<string[]> {
  if (!file.size || file.size > PALETTE_LIMITS.paletteBytes) throw new Error("That file is too large to be a palette.");
  const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const tag = String.fromCharCode(...head.subarray(0, 4));
  if (tag === "RIFF") return parseRiffPalette(new Uint8Array(await file.arrayBuffer()));
  const isImage = (head[0] === 137 && tag.slice(1) === "PNG") || tag.startsWith("GIF8");
  if (isImage) {
    const bitmap = await createImageBitmap(file);
    try {
      if (bitmap.width * bitmap.height > 512 * 512) throw new Error("This image is too large to be a palette swatch. Use a small swatch image, like Lospec's PNG download.");
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width; canvas.height = bitmap.height;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) throw new Error("The browser could not read this image.");
      ctx.drawImage(bitmap, 0, 0);
      return paletteFromPixels(ctx.getImageData(0, 0, bitmap.width, bitmap.height).data);
    } finally { bitmap.close(); }
  }
  return parsePaletteText(await file.text());
}

/** Original and result on top of each other, split by a draggable line. */
/** `grid` draws pixel lines over the result, `columns` × `rows` cells. */
export function Compare({ beforeFile, after, grid, afterLabel = "With the reduced palette" }: { beforeFile: File; after: Blob; grid?: { columns: number; rows: number } | null; afterLabel?: string }) {
  const beforeUrl = useObjectUrl(beforeFile), afterUrl = useObjectUrl(after);
  const box = useRef<HTMLDivElement>(null);
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null);
  const [split, setSplit] = useState(50);
  const [zoom, setZoom] = useState<number | null>(null);
  const [available, setAvailable] = useState({ width: 600, height: 420 });

  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setAvailable({ width: element.clientWidth, height: element.clientHeight }));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => { setNatural(null); setZoom(null); }, [beforeFile]);

  const fit = natural ? Math.min((available.width - 24) / natural.width, (available.height - 24) / natural.height) : 1;
  // Pixel art looks best at whole-number zoom, so fitting rounds down when it can.
  const scale = zoom ?? (fit >= 1 ? Math.max(1, Math.floor(fit)) : fit);
  const width = natural ? Math.round(natural.width * scale) : 0, height = natural ? Math.round(natural.height * scale) : 0;
  const crisp = scale >= 1 ? "[image-rendering:pixelated]" : "";

  return (
    <div>
      <div ref={box} className="checker relative h-[min(60vh,440px)] overflow-auto">
        <div className="flex min-h-full min-w-full items-center justify-center p-3" style={{ width: width ? width + 24 : undefined }}>
          <div className="relative shrink-0" style={{ width, height }}>
            {beforeUrl && <img src={beforeUrl} alt="Original" draggable={false} onLoad={(event) => setNatural({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })} className={cn("absolute inset-0 h-full w-full select-none", crisp)} />}
            {afterUrl && natural && <img src={afterUrl} alt={afterLabel} draggable={false} className={cn("absolute inset-0 h-full w-full select-none", crisp)} style={{ clipPath: `inset(0 0 0 ${split}%)` }} />}
            {grid && natural && width / grid.columns >= 4 && (
              <span aria-hidden className="pointer-events-none absolute inset-0" style={{
                clipPath: `inset(0 0 0 ${split}%)`,
                backgroundImage: "linear-gradient(to right, rgba(0,0,0,0.28) 1px, transparent 1px), linear-gradient(to bottom, rgba(0,0,0,0.28) 1px, transparent 1px)",
                backgroundSize: `${width / grid.columns}px ${height / grid.rows}px`,
              }} />
            )}
            {natural && <span aria-hidden className="pointer-events-none absolute inset-y-0 w-0.5 bg-pop-carrot shadow-[0_0_0_1px_rgba(0,0,0,0.35)]" style={{ left: `${split}%` }} />}
          </div>
        </div>
      </div>
      <div className="grid gap-3 border-t-2 border-dashed border-border px-4 py-3">
        <div className="flex items-center gap-3 text-xs text-muted-foreground">
          <span className="w-14 shrink-0">Original</span>
          <input type="range" min={0} max={100} step={1} value={split} onChange={(event) => setSplit(Number(event.target.value))} aria-label="Split between original and result" className="min-w-0 flex-1" />
          <span className="w-14 shrink-0 text-right">Result</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {[null, 1, 2, 4, 8].map((value) => (
            <button key={value ?? "fit"} type="button" aria-pressed={zoom === value} onClick={() => setZoom(value)} className={cn("h-8 rounded-full border-2 px-3 text-xs font-semibold", zoom === value ? "border-pop-ink bg-accent text-accent-foreground" : "border-border bg-surface-elevated")}>{value === null ? "Fit" : `${value}×`}</button>
          ))}
          <span className="ml-auto text-xs tabular-nums text-muted-foreground">{Math.round(scale * 100)}%</span>
        </div>
      </div>
    </div>
  );
}

/** The palette in use: click a color to copy it; download it for your editor. */
export function Swatches({ palette, usage, downloads }: { palette: Uint8Array; usage: number[]; downloads: DownloadFile[] }) {
  const [copied, setCopied] = useState<string | null>(null);
  const total = usage.reduce((sum, count, index) => sum + (palette[index * 4 + 3] ? count : 0), 0) || 1;
  const entries = Array.from({ length: palette.length / 4 }, (_, index) => ({ index, hex: toHex(palette[index * 4], palette[index * 4 + 1], palette[index * 4 + 2]), alpha: palette[index * 4 + 3], count: usage[index] ?? 0 })).filter((entry) => entry.alpha > 0);
  const copy = async (hex: string) => {
    try { await navigator.clipboard.writeText(hex); setCopied(hex); setTimeout(() => setCopied((current) => (current === hex ? null : current)), 1500); }
    catch { setCopied(null); }
  };
  return (
    <Panel title={`Palette · ${entries.length} ${entries.length === 1 ? "color" : "colors"}`} actions={<span aria-live="polite" className="text-xs text-muted-foreground">{copied ? <span className="inline-flex items-center gap-1"><Check className="h-3.5 w-3.5" aria-hidden />Copied {copied}</span> : "Click a color to copy it"}</span>}>
      <div className="grid gap-4">
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(36px,1fr))] gap-1.5">
          {entries.map((entry) => (
            <li key={entry.index}>
              <button type="button" onClick={() => void copy(entry.hex)} title={`${entry.hex}${entry.alpha < 255 ? ` · ${Math.round((entry.alpha / 255) * 100)}% opaque` : ""} · ${((entry.count / total) * 100).toFixed(1)}% of pixels`} aria-label={`Copy ${entry.hex}`} className="group relative block aspect-square w-full overflow-hidden rounded-lg border-2 border-pop-ink/50 transition-transform hover:-translate-y-0.5 focus-visible:-translate-y-0.5">
                <span className="checker absolute inset-0" />
                <span className="absolute inset-0" style={{ background: entry.hex, opacity: entry.alpha / 255 }} />
                <Copy className="absolute left-1/2 top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 text-white opacity-0 mix-blend-difference group-hover:opacity-100" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap gap-2">
          {downloads.map((download) => (
            <button key={download.name} type="button" className={buttonClass("secondary", "sm")} onClick={() => downloadBlob(download.blob, download.name)}>
              <Download className="h-3.5 w-3.5" aria-hidden />{download.name.slice(download.name.lastIndexOf(".")).toUpperCase().slice(1)}
            </button>
          ))}
          <span className="self-center text-xs text-muted-foreground">for Aseprite, GIMP, Krita or Lospec</span>
        </div>
      </div>
    </Panel>
  );
}
