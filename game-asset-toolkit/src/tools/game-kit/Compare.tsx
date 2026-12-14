"use client";

import { useEffect, useRef, useState } from "react";
import { buttonClass } from "@/components/tool/buttons";
import { cn } from "@/lib/utils";

export interface ComparePreview { before: ImageBitmap; after: ImageBitmap; width: number; height: number }

/**
 * The original texture and the one decoded from a compressed file, with a
 * divider to drag and zoom up to 400% with crisp pixels.
 */
export function Compare({ preview, label }: { preview: ComparePreview; label: string }) {
  const before = useRef<HTMLCanvasElement>(null);
  const after = useRef<HTMLCanvasElement>(null);
  const [split, setSplit] = useState(50);
  const [zoom, setZoom] = useState(0);
  useEffect(() => {
    for (const [canvas, bitmap] of [[before.current, preview.before], [after.current, preview.after]] as const) {
      if (!canvas) continue;
      canvas.width = bitmap.width; canvas.height = bitmap.height;
      const context = canvas.getContext("2d")!;
      context.clearRect(0, 0, bitmap.width, bitmap.height);
      context.drawImage(bitmap, 0, 0);
    }
  }, [preview]);
  const size = zoom ? { width: preview.width * zoom, height: preview.height * zoom } : undefined;
  return (
    <div className="grid gap-2">
      <div className={cn("relative max-h-[560px] overflow-auto rounded-xl border-2 border-border bg-[repeating-conic-gradient(var(--muted)_0_25%,transparent_0_50%)] bg-[length:16px_16px]", !zoom && "grid place-items-center")}>
        <div className="relative mx-auto" style={size ?? { aspectRatio: `${preview.width} / ${preview.height}`, maxHeight: 520, width: "100%", maxWidth: `min(100%, ${520 * (preview.width / preview.height)}px)` }}>
          <canvas ref={before} className="absolute inset-0 h-full w-full" style={{ imageRendering: zoom >= 2 ? "pixelated" : "auto" }} aria-label="The original texture" />
          <canvas ref={after} className="absolute inset-0 h-full w-full" style={{ imageRendering: zoom >= 2 ? "pixelated" : "auto", clipPath: `inset(0 0 0 ${split}%)` }} aria-label={`The texture decoded from the ${label} file`} />
          <div className="pointer-events-none absolute inset-y-0 w-0.5 bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.4)]" style={{ left: `${split}%` }} aria-hidden />
          <span className="pointer-events-none absolute left-2 top-2 rounded-md bg-black/60 px-1.5 py-0.5 text-[11px] font-medium text-white">Original</span>
          <span className="pointer-events-none absolute right-2 top-2 rounded-md bg-black/60 px-1.5 py-0.5 text-[11px] font-medium text-white">{label}</span>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex min-w-[12rem] flex-1 items-center gap-2 text-xs text-muted-foreground">
          <span className="shrink-0">Original</span>
          <input type="range" min={0} max={100} value={split} onChange={(event) => setSplit(Number(event.target.value))} className="flex-1" aria-label={`Move the divider between the original and the ${label} texture`} />
          <span className="shrink-0">{label}</span>
        </label>
        <div className="flex gap-1" role="group" aria-label="Zoom">
          {[[0, "Fit"], [1, "100%"], [2, "200%"], [4, "400%"]].map(([value, label]) => (
            <button key={value} type="button" aria-pressed={zoom === value} className={buttonClass(zoom === value ? "secondary" : "ghost", "sm")} onClick={() => setZoom(value as number)}>{label}</button>
          ))}
        </div>
      </div>
    </div>
  );
}
