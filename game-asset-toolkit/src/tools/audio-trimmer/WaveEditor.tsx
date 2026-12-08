"use client";

import { useEffect, useRef, useState } from "react";
import { drawWave, token, useElementWidth, useThemeVersion, type Peaks } from "@/tools/audio-kit/waveform";

export interface Range { start: number; end: number }

interface WaveEditorProps {
  channels: readonly Float32Array[];
  peaks: Peaks;
  selection: Range;
  /** `done` is true when a drag ends, so the caller can snap to a zero crossing. */
  onSelect: (range: Range, done: boolean) => void;
  view: Range;
  playhead: number | null;
  /** Frames at the end of the selection that will be crossfaded into the start. */
  crossfade: number;
  label: string;
}

const HANDLE_HIT = 10;
const HEIGHT = 176;

/**
 * Waveform with a draggable selection: drag either edge to adjust it, or
 * drag anywhere else to make a new one. Pointer events cover mouse, pen and
 * touch; the number fields next to it are the keyboard way in.
 */
export function WaveEditor({ channels, peaks, selection, onSelect, view, playhead, crossfade, label }: WaveEditorProps) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const width = useElementWidth(box);
  const theme = useThemeVersion();
  const drag = useRef<{ mode: "start" | "end" | "new"; anchor: number; range: Range } | null>(null);
  const [cursor, setCursor] = useState("crosshair");
  const total = channels[0]?.length ?? 0;
  const span = Math.max(1, view.end - view.start);
  const toX = (frame: number) => ((frame - view.start) / span) * width;

  useEffect(() => {
    const element = canvas.current;
    const ctx = element?.getContext("2d");
    if (!element || !ctx || !width) return;
    const ratio = window.devicePixelRatio || 1;
    element.width = Math.round(width * ratio); element.height = Math.round(HEIGHT * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, HEIGHT);

    const x0 = Math.max(0, toX(selection.start)), x1 = Math.min(width, toX(selection.end));
    ctx.fillStyle = token(element, "--accent-soft");
    if (x1 > x0) ctx.fillRect(x0, 0, x1 - x0, HEIGHT);
    if (crossfade > 0) {
      const fade0 = Math.max(0, toX(selection.end - crossfade));
      ctx.fillStyle = token(element, "--tone-lavender");
      if (x1 > fade0) ctx.fillRect(fade0, 0, x1 - fade0, HEIGHT);
    }
    ctx.fillStyle = token(element, "--border");
    ctx.fillRect(0, HEIGHT / 2, width, 1);

    drawWave(ctx, channels, peaks, view.start, view.end, width, HEIGHT, token(element, "--border-strong"));
    ctx.save();
    ctx.beginPath(); ctx.rect(x0, 0, Math.max(0, x1 - x0), HEIGHT); ctx.clip();
    drawWave(ctx, channels, peaks, view.start, view.end, width, HEIGHT, token(element, "--accent-text"));
    ctx.restore();

    const line = token(element, "--line");
    for (const x of [toX(selection.start), toX(selection.end)]) {
      if (x < -2 || x > width + 2) continue;
      ctx.fillStyle = line;
      ctx.fillRect(Math.round(x) - 1, 0, 2, HEIGHT);
      ctx.beginPath(); ctx.roundRect(Math.round(x) - 5, 6, 10, 24, 4); ctx.fill();
    }
    if (playhead !== null) {
      const x = toX(playhead);
      if (x >= 0 && x <= width) { ctx.fillStyle = token(element, "--foreground"); ctx.fillRect(Math.round(x), 0, 2, HEIGHT); }
    }
    // Redraw on any visual input; toX depends on view and width.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channels, peaks, selection, view, playhead, crossfade, width, theme]);

  const frameAt = (clientX: number) => {
    const rect = canvas.current!.getBoundingClientRect();
    return Math.round(Math.max(0, Math.min(total, view.start + ((clientX - rect.left) / rect.width) * span)));
  };
  const near = (clientX: number) => {
    const x = clientX - canvas.current!.getBoundingClientRect().left;
    if (Math.abs(x - toX(selection.start)) <= HANDLE_HIT) return "start";
    if (Math.abs(x - toX(selection.end)) <= HANDLE_HIT) return "end";
    return null;
  };
  const apply = (clientX: number) => {
    const state = drag.current;
    if (!state) return;
    const frame = frameAt(clientX);
    const range = state.mode === "start" ? { start: Math.min(frame, state.range.end - 2), end: state.range.end }
      : state.mode === "end" ? { start: state.range.start, end: Math.max(frame, state.range.start + 2) }
      : { start: Math.min(state.anchor, frame), end: Math.max(state.anchor + 2, frame) };
    state.range = range;
    onSelect(range, false);
  };

  return (
    <div ref={box} className="relative select-none">
      <canvas
        ref={canvas}
        role="img"
        aria-label={label}
        className="block w-full touch-none rounded-xl border-2 border-border bg-background"
        style={{ height: HEIGHT, cursor }}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          const handle = near(event.clientX);
          const frame = frameAt(event.clientX);
          drag.current = { mode: handle ?? "new", anchor: frame, range: selection };
          if (!handle) apply(event.clientX);
        }}
        onPointerMove={(event) => {
          if (drag.current) apply(event.clientX);
          else setCursor(near(event.clientX) ? "col-resize" : "crosshair");
        }}
        onPointerUp={() => { if (drag.current) { onSelect(drag.current.range, true); drag.current = null; } }}
        onPointerCancel={() => { drag.current = null; }}
      />
    </div>
  );
}
