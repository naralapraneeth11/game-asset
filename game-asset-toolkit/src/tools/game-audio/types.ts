import { LEVEL_DEFAULTS, type LevelMeasure, type LevelSettings, type Loudness } from "./loudness";
import type { Preview } from "./engine/analyze.worker";

export interface AudioSettings {
  quality: number;
  sampleRate: 0 | 44100 | 48000;
  channels: 0 | 1 | 2;
  start: number;
  end: number;
  /** Manual gain, 0–2. Ignored while volume matching is on. */
  volume: number;
  level: LevelSettings;
  /** Output codec: Ogg Vorbis, or MP3 for browsers without Vorbis (older Safari). */
  format: "ogg" | "mp3";
}

export const DEFAULT_SETTINGS: AudioSettings = {
  quality: 5, sampleRate: 0, channels: 0, start: 0, end: 0, volume: 1, level: { ...LEVEL_DEFAULTS }, format: "ogg",
};

/** `levelSeconds`: volume matching decodes the whole sound into memory, so it stops at 10 minutes. `measureBytes`: larger files are measured during conversion instead of on drop. */
export const AUDIO_LIMITS = { input: 256 * 1024 ** 2, output: 128 * 1024 ** 2, retained: 256 * 1024 ** 2, queue: 20, levelSeconds: 600, measureBytes: 100 * 1024 ** 2 } as const;

export interface AudioInfo { duration: number; channels: number; sampleRate: number; codec: string; tracks: number }

/** What volume matching did, measured on the encoded OGG. */
export interface LevelResult { measure: LevelMeasure; target: number; ceiling: number; before: Loudness; after: Loudness; gain: number; limited: number }

export interface AudioResult { blob: Blob; name: string; info: AudioInfo; warnings: string[]; level?: LevelResult }
export type WorkerRequest =
  | { type: "convert"; id: string; file: File; settings: AudioSettings }
  | { type: "decode"; id: string; file: File; sampleRate: number; channels: number }
  | { type: "cancel" };
export type WorkerReply =
  | { type: "progress"; id: string; phase: string; progress: number | null }
  | { type: "decoded"; id: string; channels: Float32Array[]; sampleRate: number }
  | { type: "result"; id: string; result: AudioResult }
  | { type: "error"; id: string; message: string }
  | { type: "cancelled" };

export interface AudioItem {
  id: string; file: File; status: "ready" | "processing" | "done" | "error" | "cancelled";
  phase: string; progress: number | null; error?: string; result?: AudioResult;
  /** Measured in the browser when the file is added. Undefined while waiting, null when this browser cannot decode it. */
  loudness?: Loudness | null;
  /** A dry run of leveling with the settings in `key` (short sounds only; null when the samples weren't kept). */
  preview?: { key: string; value: Preview | null };
}
