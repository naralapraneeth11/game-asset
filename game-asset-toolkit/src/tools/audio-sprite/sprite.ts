/**
 * Audio sprites: many short sounds laid end to end in one file, with a map of
 * where each one starts and ends. One download instead of dozens, and one
 * audio element or buffer to unlock on mobile. Pure, so the tests run it in
 * Node.
 */

import { audibleRange } from "../audio-kit/dsp";

export interface SpriteSound { key: string; channels: Float32Array[]; loop: boolean }
export interface SpriteOptions {
  sampleRate: number;
  channels: 1 | 2;
  /** Silence between sounds, seconds. It keeps a sound's neighbours out when playback lands a few milliseconds off. */
  gap: number;
  /** Trim silence from the start and end of each sound (never from loops, whose length is the loop). */
  trim: boolean;
}
export interface SpriteEntry {
  key: string;
  /** Seconds. */
  start: number;
  end: number;
  loop: boolean;
  startFrame: number;
  frames: number;
}

export const SPRITE_DEFAULTS: SpriteOptions = { sampleRate: 44100, channels: 1, gap: 0.5, trim: true };
export const SPRITE_LIMITS = { sounds: 200, seconds: 600 } as const;
/** Quieter than this counts as silence when trimming. */
export const TRIM_DB = -60;

/** Mixes down to mono or copies mono to both sides. */
export function toChannels(channels: readonly Float32Array[], count: 1 | 2): Float32Array[] {
  const frames = channels[0]?.length ?? 0;
  if (count === 1) {
    if (channels.length === 1) return [channels[0].slice()];
    const out = new Float32Array(frames);
    for (const channel of channels) for (let n = 0; n < frames; n++) out[n] += channel[n] / channels.length;
    return [out];
  }
  if (channels.length === 1) return [channels[0].slice(), channels[0].slice()];
  return [channels[0].slice(), channels[1].slice()];
}

/**
 * Cuts silence from both ends, keeping `pad` frames either side so soft
 * attacks and tails aren't clipped. Silent sounds come back empty.
 */
export function trimSilence(channels: Float32Array[], pad: number): Float32Array[] {
  const range = audibleRange(channels, TRIM_DB);
  if (!range) return channels.map(() => new Float32Array(0));
  const start = Math.max(0, range.start - pad), end = Math.min(channels[0].length, range.end + pad);
  return channels.map((channel) => channel.slice(start, end));
}

/**
 * Lays the sounds end to end. Each one starts on a whole millisecond, so the
 * Howler map (which counts in milliseconds) is exact, and the gap follows
 * every sound, including the last.
 */
export function layoutSprite(sounds: readonly SpriteSound[], options: SpriteOptions): { channels: Float32Array[]; entries: SpriteEntry[]; seconds: number } {
  const { sampleRate } = options;
  const pad = Math.round(sampleRate * 0.005);
  const prepared = sounds.map((sound) => {
    const mixed = toChannels(sound.channels, options.channels);
    return { ...sound, channels: options.trim && !sound.loop ? trimSilence(mixed, pad) : mixed };
  });
  const gapFrames = Math.round(options.gap * sampleRate);
  const entries: SpriteEntry[] = [];
  let cursor = 0;
  for (const sound of prepared) {
    const startMs = Math.max(0, Math.ceil((cursor / sampleRate) * 1000 - 1e-9));
    const startFrame = Math.round((startMs / 1000) * sampleRate);
    const frames = sound.channels[0]?.length ?? 0;
    entries.push({ key: sound.key, start: startMs / 1000, end: (startFrame + frames) / sampleRate, loop: sound.loop, startFrame, frames });
    cursor = startFrame + frames + gapFrames;
  }
  const out = Array.from({ length: options.channels }, () => new Float32Array(Math.max(1, cursor)));
  prepared.forEach((sound, index) => { for (let c = 0; c < out.length; c++) out[c].set(sound.channels[c] ?? sound.channels[0], entries[index].startFrame); });
  return { channels: out, entries, seconds: cursor / sampleRate };
}

/** File names to keys: no extension, letters, digits, _ and - only, and unique. */
export function spriteKeys(names: readonly string[]): string[] {
  const seen = new Set<string>();
  return names.map((name) => {
    const base = name.replace(/\.[^.]+$/, "").trim().replace(/[^A-Za-z0-9_-]+/g, "_").replace(/^[-_]+|[-_]+$/g, "") || "sound";
    let key = base;
    for (let n = 2; seen.has(key.toLowerCase()); n++) key = `${base}_${n}`;
    seen.add(key.toLowerCase());
    return key;
  });
}

const round3 = (value: number) => Math.round(value * 1000) / 1000;

/** Howler.js: `new Howl(json)`. Offsets and durations in milliseconds; a third `true` loops. */
export function howlerJson(files: readonly string[], entries: readonly SpriteEntry[]) {
  return {
    src: [...files],
    sprite: Object.fromEntries(entries.map((entry) => {
      const start = Math.round(entry.start * 1000), duration = Math.ceil(entry.end * 1000 - 1e-9) - start;
      return [entry.key, entry.loop ? [start, duration, true] : [start, duration]];
    })),
  };
}

/** Phaser 3: `this.load.audioSprite(key, json, files)`. Seconds. */
export function phaserJson(files: readonly string[], entries: readonly SpriteEntry[]) {
  return { resources: [...files], spritemap: Object.fromEntries(entries.map((entry) => [entry.key, { start: round3(entry.start), end: round3(entry.end), loop: entry.loop }])) };
}

/** PixiJS Sound: `sound.add(alias, { url, sprites })`. Seconds. */
export function pixiJson(entries: readonly SpriteEntry[]) {
  return { sprites: Object.fromEntries(entries.map((entry) => [entry.key, { start: round3(entry.start), end: round3(entry.end) }])) };
}

export function snippets(name: string, files: readonly string[], key: string): { howler: string; phaser: string; pixi: string } {
  const list = files.map((file) => `"${file}"`).join(", ");
  return {
    howler: `import { Howl } from "howler";\n\n// ${name}.howler.json holds src and sprite\nconst sfx = new Howl(await (await fetch("${name}.howler.json")).json());\nsfx.play("${key}");`,
    phaser: `// preload()\nthis.load.audioSprite("${name}", "${name}.phaser.json", [${list}]);\n\n// create()\nthis.sound.playAudioSprite("${name}", "${key}");`,
    pixi: `import { sound } from "@pixi/sound";\n\nconst { sprites } = await (await fetch("${name}.pixi.json")).json();\nsound.add("${name}", { url: "${files[0]}", sprites, preload: true, loaded: () => sound.play("${name}", "${key}") });`,
  };
}

/**
 * Where a sound really starts in decoded audio, relative to where the map
 * says: the lag (in frames) that best lines up the first `window` frames of
 * the sound with the decoded sprite, searched within ±`reach` frames.
 * Returns null when the sound is too quiet to place or doesn't match.
 */
export function measureLag(sound: Float32Array, decoded: Float32Array, at: number, reach: number, window = 1024): number | null {
  const length = Math.min(window, sound.length);
  let energy = 0;
  for (let i = 0; i < length; i++) energy += sound[i] * sound[i];
  if (energy < 1e-6) return null;
  const score = (lag: number) => {
    let dot = 0, power = 0;
    for (let i = 0; i < length; i++) { const d = decoded[at + lag + i] ?? 0; dot += sound[i] * d; power += d * d; }
    return power > 0 ? dot / Math.sqrt(power * energy) : -1;
  };
  // Every lag: noisy hits only line up at the exact sample. A steady tone scores almost the same one cycle
  // later, and a lossy codec can tip the balance, so any peak within 1% of the best counts as a tie and the
  // smallest shift wins.
  const scores = new Float64Array(reach * 2 + 1);
  let top = -Infinity;
  for (let lag = -reach; lag <= reach; lag++) { const value = score(lag); scores[lag + reach] = value; if (value > top) top = value; }
  let best = 0, found = false;
  for (let lag = -reach; lag <= reach; lag++) {
    const i = lag + reach, value = scores[i];
    const peak = value >= (scores[i - 1] ?? -Infinity) && value >= (scores[i + 1] ?? -Infinity);
    if (peak && value >= top - 0.01 && (!found || Math.abs(lag) < Math.abs(best))) { best = lag; found = true; }
  }
  return top > 0.5 ? best : null;
}
