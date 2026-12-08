"use client";

import { useEffect, useState, type RefObject } from "react";

/** Min/max per block of samples across all channels, so long audio redraws fast while zooming. */
export interface Peaks { block: number; min: Float32Array; max: Float32Array }

export function computePeaks(channels: readonly Float32Array[], block = 256): Peaks {
  const frames = channels[0]?.length ?? 0;
  const count = Math.ceil(frames / block);
  const min = new Float32Array(count).fill(1), max = new Float32Array(count).fill(-1);
  for (const channel of channels) {
    for (let index = 0; index < frames; index++) {
      const slot = (index / block) | 0, value = channel[index];
      if (value < min[slot]) min[slot] = value;
      if (value > max[slot]) max[slot] = value;
    }
  }
  return { block, min, max };
}

/**
 * Draws a waveform for frames [from, to) into `width` columns. Uses the
 * precomputed peaks when a column spans at least one block, raw samples when
 * zoomed in.
 */
export function drawWave(ctx: CanvasRenderingContext2D, channels: readonly Float32Array[], peaks: Peaks, from: number, to: number, width: number, height: number, color: string): void {
  const middle = height / 2;
  const perColumn = (to - from) / width;
  ctx.fillStyle = color;
  for (let x = 0; x < width; x++) {
    const start = from + x * perColumn, end = Math.max(start + 1, from + (x + 1) * perColumn);
    let low = 1, high = -1;
    if (perColumn >= peaks.block) {
      for (let slot = Math.floor(start / peaks.block); slot < Math.ceil(end / peaks.block) && slot < peaks.min.length; slot++) {
        if (peaks.min[slot] < low) low = peaks.min[slot];
        if (peaks.max[slot] > high) high = peaks.max[slot];
      }
    } else {
      for (const channel of channels) {
        for (let index = Math.floor(start); index < Math.ceil(end) && index < channel.length; index++) {
          if (channel[index] < low) low = channel[index];
          if (channel[index] > high) high = channel[index];
        }
      }
    }
    if (high < low) continue;
    const top = middle - Math.max(-1, Math.min(1, high)) * middle * 0.95;
    const bottom = middle - Math.max(-1, Math.min(1, low)) * middle * 0.95;
    ctx.fillRect(x, top, 1, Math.max(1, bottom - top));
  }
}

/** Changes whenever the light/dark class on <html> flips, so canvases can redraw in the new colors. */
export function useThemeVersion(): number {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const observer = new MutationObserver(() => setVersion((value) => value + 1));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);
  return version;
}

/** Reads a design token such as "--accent" from an element for canvas drawing. */
export const token = (element: Element, name: string) => getComputedStyle(element).getPropertyValue(name).trim() || "#888";

/** The element's CSS width, kept current with a ResizeObserver so canvases stay sharp. */
export function useElementWidth(ref: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}
