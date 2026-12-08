/**
 * Palettes, palette files and indexed PNG output for the Palette Reducer.
 * Pure, so it runs in the worker, the page and Node tests alike.
 */

import { zlibSync } from "fflate";
import type { DitherMode } from "./engine";

export type PaletteSource = "auto" | "preset" | "custom";

export interface PaletteSettings {
  source: PaletteSource;
  /** Auto mode: visible colors to keep, 2–256. */
  colors: number;
  preset: PresetId;
  /** Custom palette as "#rrggbb" strings. */
  custom: string[];
  /** Auto mode with several images: build one palette from all of them. */
  shared: boolean;
  /** Auto mode: keep partial transparency instead of cutting it at 50 %. */
  softAlpha: boolean;
  dither: DitherMode;
  pattern: 2 | 4 | 8;
  /** Dither strength, 0–1. */
  strength: number;
  /** Pixelate first: 1 is off, otherwise the size of each new pixel. */
  pixelSize: number;
  /** With pixelate on, scale the result back up to the original size. */
  keepSize: boolean;
}

export const PALETTE_DEFAULTS: PaletteSettings = {
  source: "auto", colors: 16, preset: "pico-8", custom: [], shared: true, softAlpha: false,
  dither: "none", pattern: 4, strength: 0.8, pixelSize: 1, keepSize: true,
};

export const PALETTE_LIMITS = { files: 100, pixels: 16 * 1024 * 1024, paletteBytes: 2 * 1024 * 1024 } as const;

export interface Preset { id: PresetId; name: string; credit: string; colors: readonly string[] }
export type PresetId = "pico-8" | "game-boy" | "sweetie-16" | "endesga-32" | "c64" | "cga" | "zx-spectrum" | "grayscale-4" | "1-bit";

const hexList = (text: string) => text.trim().split(/\s+/).map((hex) => `#${hex.toLowerCase()}`);

/** Popular fixed palettes. Colors as published by their authors (via Lospec where listed). */
export const PRESETS: readonly Preset[] = [
  { id: "pico-8", name: "PICO-8", credit: "Lexaloffle", colors: hexList("000000 1d2b53 7e2553 008751 ab5236 5f574f c2c3c7 fff1e8 ff004d ffa300 ffec27 00e436 29adff 83769c ff77a8 ffccaa") },
  { id: "game-boy", name: "Game Boy", credit: "BGB emulator greens", colors: hexList("081820 346856 88c070 e0f8d0") },
  { id: "sweetie-16", name: "Sweetie 16", credit: "GrafxKid", colors: hexList("1a1c2c 5d275d b13e53 ef7d57 ffcd75 a7f070 38b764 257179 29366f 3b5dc9 41a6f6 73eff7 f4f4f4 94b0c2 566c86 333c57") },
  { id: "endesga-32", name: "Endesga 32", credit: "ENDESGA", colors: hexList("be4a2f d77643 ead4aa e4a672 b86f50 733e39 3e2731 a22633 e43b44 f77622 feae34 fee761 63c74d 3e8948 265c42 193c3e 124e89 0099db 2ce8f5 ffffff c0cbdc 8b9bb4 5a6988 3a4466 262b44 181425 ff0044 68386c b55088 f6757a e8b796 c28569") },
  { id: "c64", name: "Commodore 64", credit: "Pepto's measured colors", colors: hexList("000000 ffffff 68372b 70a4b2 6f3d86 588d43 352879 b8c76f 6f4f25 433900 9a6759 444444 6c6c6c 9ad284 6c5eb5 959595") },
  { id: "cga", name: "CGA", credit: "IBM Color Graphics Adapter", colors: hexList("000000 0000aa 00aa00 00aaaa aa0000 aa00aa aa5500 aaaaaa 555555 5555ff 55ff55 55ffff ff5555 ff55ff ffff55 ffffff") },
  { id: "zx-spectrum", name: "ZX Spectrum", credit: "Sinclair", colors: hexList("000000 0000d7 d70000 d700d7 00d700 00d7d7 d7d700 d7d7d7 0000ff ff0000 ff00ff 00ff00 00ffff ffff00 ffffff") },
  { id: "grayscale-4", name: "4 grays", credit: "Even steps", colors: hexList("000000 555555 aaaaaa ffffff") },
  { id: "1-bit", name: "1-bit", credit: "Black and white", colors: hexList("000000 ffffff") },
];

export const presetById = (id: PresetId): Preset => PRESETS.find((preset) => preset.id === id) ?? PRESETS[0];

// ---------------------------------------------------------------- hex colors

export const toHex = (r: number, g: number, b: number) => `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;

export function hexToRgb(hex: string): [number, number, number] {
  const value = parseInt(hex.replace("#", ""), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

/** "#rrggbb" strings to RGBA bytes, without duplicates. */
export function paletteBytes(colors: readonly string[]): Uint8Array {
  const unique = [...new Set(colors.map((color) => color.toLowerCase()))];
  const out = new Uint8Array(unique.length * 4);
  unique.forEach((hex, i) => { out.set([...hexToRgb(hex), 255], i * 4); });
  return out;
}

/** RGBA palette bytes to "#rrggbb" strings, skipping transparent entries. */
export function visibleHex(palette: Uint8Array): string[] {
  const out: string[] = [];
  for (let i = 0; i < palette.length; i += 4) if (palette[i + 3]) out.push(toHex(palette[i], palette[i + 1], palette[i + 2]));
  return out;
}

// ------------------------------------------------------------- palette files

function finish(colors: string[], kind: string): string[] {
  const unique = [...new Set(colors)];
  if (!unique.length) throw new Error(`No colors found in this ${kind}.`);
  if (unique.length > 256) throw new Error(`This ${kind} has ${unique.length} colors; a palette can hold at most 256.`);
  return unique;
}

/**
 * Reads palette text: GIMP .gpl, JASC .pal (what Lospec and Aseprite save),
 * or any list of hex codes such as a Lospec .hex file or pasted CSS colors.
 */
export function parsePaletteText(text: string): string[] {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/);
  const rgbLine = (line: string) => {
    const parts = line.trim().split(/\s+/).slice(0, 3).map(Number);
    return parts.length === 3 && parts.every((v) => Number.isInteger(v) && v >= 0 && v <= 255) ? toHex(parts[0], parts[1], parts[2]) : null;
  };
  if (/^GIMP Palette/i.test(lines[0]?.trim() ?? "")) {
    const colors = lines.slice(1).filter((line) => line.trim() && !/^(#|Name:|Columns:)/i.test(line.trim())).map(rgbLine).filter((color): color is string => !!color);
    return finish(colors, "GIMP palette");
  }
  if (/^JASC-PAL/i.test(lines[0]?.trim() ?? "")) {
    const count = Number(lines[2]);
    const colors = lines.slice(3, 3 + (Number.isInteger(count) && count > 0 ? count : lines.length)).map(rgbLine).filter((color): color is string => !!color);
    return finish(colors, "JASC palette");
  }
  const colors: string[] = [];
  for (const match of text.matchAll(/(?:#|0x|\b)([0-9a-f]{6}|[0-9a-f]{3})\b/gi)) {
    const raw = match[1].toLowerCase();
    colors.push(`#${raw.length === 3 ? raw.split("").map((c) => c + c).join("") : raw}`);
  }
  return finish(colors, "list");
}

/** Microsoft RIFF .pal files (binary). */
export function parseRiffPalette(bytes: Uint8Array): string[] {
  const text = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
  if (bytes.length < 24 || text(0) !== "RIFF" || text(8) !== "PAL ") throw new Error("This is not a RIFF palette.");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let at = 12; at + 8 <= bytes.length;) {
    const id = text(at), size = view.getUint32(at + 4, true);
    if (id === "data") {
      const count = view.getUint16(at + 10, true), colors: string[] = [];
      for (let i = 0; i < count && at + 12 + i * 4 + 3 <= bytes.length; i++) { const p = at + 12 + i * 4; colors.push(toHex(bytes[p], bytes[p + 1], bytes[p + 2])); }
      return finish(colors, "RIFF palette");
    }
    at += 8 + size + (size & 1);
  }
  throw new Error("This RIFF palette has no colors.");
}

/** Unique opaque colors of a palette image, in reading order. */
export function paletteFromPixels(rgba: Uint8Array | Uint8ClampedArray): string[] {
  const seen = new Set<string>();
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3] < 128) continue;
    seen.add(toHex(rgba[i], rgba[i + 1], rgba[i + 2]));
    if (seen.size > 256) throw new Error("This image has more than 256 colors, so it is not a palette. Use a palette swatch image, like Lospec's PNG download.");
  }
  return finish([...seen], "image");
}

export function writeHex(colors: readonly string[]): string { return colors.map((color) => color.replace("#", "")).join("\n") + "\n"; }

export function writeGpl(colors: readonly string[], name: string): string {
  const rows = colors.map((color) => { const [r, g, b] = hexToRgb(color); return `${String(r).padStart(3)} ${String(g).padStart(3)} ${String(b).padStart(3)}\t${color.replace("#", "")}`; });
  return `GIMP Palette\nName: ${name.replace(/[\r\n]/g, " ")}\nColumns: ${Math.min(16, colors.length)}\n#\n${rows.join("\n")}\n`;
}

export function writeJasc(colors: readonly string[]): string {
  return `JASC-PAL\r\n0100\r\n${colors.length}\r\n${colors.map((color) => hexToRgb(color).join(" ")).join("\r\n")}\r\n`;
}

// ------------------------------------------------------------- pixel helpers

/**
 * Averages blocks of `size` × `size` pixels into one. Color is weighted by
 * alpha so transparent pixels do not darken sprite edges.
 */
export function pixelate(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number, size: number): { rgba: Uint8ClampedArray; width: number; height: number } {
  if (size <= 1) return { rgba: new Uint8ClampedArray(rgba), width, height };
  const w = Math.ceil(width / size), h = Math.ceil(height / size), out = new Uint8ClampedArray(w * h * 4);
  for (let by = 0; by < h; by++) {
    for (let bx = 0; bx < w; bx++) {
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      for (let y = by * size; y < Math.min(height, (by + 1) * size); y++) {
        for (let x = bx * size; x < Math.min(width, (bx + 1) * size); x++) {
          const at = (y * width + x) * 4, alpha = rgba[at + 3];
          r += rgba[at] * alpha; g += rgba[at + 1] * alpha; b += rgba[at + 2] * alpha; a += alpha; n++;
        }
      }
      const at = (by * w + bx) * 4;
      if (a) { out[at] = r / a; out[at + 1] = g / a; out[at + 2] = b / a; }
      out[at + 3] = a / n;
    }
  }
  return { rgba: out, width: w, height: h };
}

/** Nearest-neighbor upscale of palette indices back to a target size. */
export function scaleIndices(indices: Uint8Array, width: number, height: number, size: number, targetWidth: number, targetHeight: number): Uint8Array {
  const out = new Uint8Array(targetWidth * targetHeight);
  for (let y = 0; y < targetHeight; y++) {
    const row = Math.min(height - 1, Math.floor(y / size)) * width;
    for (let x = 0; x < targetWidth; x++) out[y * targetWidth + x] = indices[row + Math.min(width - 1, Math.floor(x / size))];
  }
  return out;
}

/** How many pixels use each palette entry. */
export function usage(indices: Uint8Array, colors: number): number[] {
  const counts = new Array<number>(colors).fill(0);
  for (const index of indices) counts[index]++;
  return counts;
}

/** Palette indices back to RGBA, for previews. */
export function expand(indices: Uint8Array, palette: Uint8Array): Uint8ClampedArray {
  const out = new Uint8ClampedArray(indices.length * 4);
  for (let i = 0; i < indices.length; i++) out.set(palette.subarray(indices[i] * 4, indices[i] * 4 + 4), i * 4);
  return out;
}

// --------------------------------------------------------------- indexed PNG

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length), view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/**
 * An indexed (palette) PNG: PLTE holds the colors, tRNS their alpha, and
 * pixels use the smallest bit depth that fits (1, 2, 4 or 8 bits). This is
 * what pixel-art editors and engines read as a true palette image.
 */
export function encodeIndexedPng(indices: Uint8Array, width: number, height: number, palette: Uint8Array): Uint8Array {
  const colors = palette.length / 4;
  if (!colors || colors > 256) throw new Error("An indexed PNG needs 1 to 256 colors.");
  const depth = colors <= 2 ? 1 : colors <= 4 ? 2 : colors <= 16 ? 4 : 8;
  const perByte = 8 / depth, stride = Math.ceil(width / perByte);
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (stride + 1) + 1; // filter byte 0 (None) suits palette images
    for (let x = 0; x < width; x++) {
      const value = indices[y * width + x];
      raw[row + Math.floor(x / perByte)] |= value << (8 - depth * (1 + (x % perByte)));
    }
  }
  const header = new Uint8Array(13), view = new DataView(header.buffer);
  view.setUint32(0, width); view.setUint32(4, height);
  header.set([depth, 3, 0, 0, 0], 8);
  const plte = new Uint8Array(colors * 3);
  let lastAlpha = -1;
  for (let i = 0; i < colors; i++) { plte.set(palette.subarray(i * 4, i * 4 + 3), i * 3); if (palette[i * 4 + 3] !== 255) lastAlpha = i; }
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("PLTE", plte)];
  if (lastAlpha >= 0) parts.push(chunk("tRNS", Uint8Array.from({ length: lastAlpha + 1 }, (_, i) => palette[i * 4 + 3])));
  parts.push(chunk("IDAT", zlibSync(raw, { level: 9 })), chunk("IEND", new Uint8Array(0)));
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

/** A 1-pixel-per-color strip, which Aseprite, Lospec and most editors import as a palette. */
export function paletteStripPng(colors: readonly string[]): Uint8Array {
  const palette = paletteBytes(colors);
  return encodeIndexedPng(Uint8Array.from({ length: palette.length / 4 }, (_, i) => i), palette.length / 4, 1, palette);
}

// --------------------------------------------------------------- job shapes

export interface PaletteRequest { files: File[]; settings: PaletteSettings; /** Only process this file (live preview). */ only?: number }
/** `visible` counts palette colors other than the transparent entry. */
export interface PaletteOutput { name: string; png: Blob; width: number; height: number; palette: Uint8Array; usage: number[]; visible: number }
export interface PaletteResult { outputs: PaletteOutput[]; warnings: string[] }
