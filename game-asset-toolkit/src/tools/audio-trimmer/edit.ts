/**
 * The audio trimmer's edit: cut, fade or loop, gain, and mono mix-down,
 * applied to decoded samples. Pure, so the tests run it in Node.
 */
import { applyFades, applyGain, dbToGain, mixToMono, peak, seamlessLoop, type FadeCurve } from "../audio-kit/dsp";

export interface AudioEdit {
  /** Selection in sample frames, end exclusive. */
  start: number;
  end: number;
  fadeInMs: number;
  fadeOutMs: number;
  curve: FadeCurve;
  /** Crossfade the end into the start so the clip loops without a seam. */
  loop: boolean;
  crossfadeMs: number;
  /** Scale so the loudest sample sits at -1 dBFS; otherwise apply `gainDb`. */
  normalize: boolean;
  gainDb: number;
  mono: boolean;
}

export const EDIT_DEFAULTS: Omit<AudioEdit, "start" | "end"> = {
  fadeInMs: 0, fadeOutMs: 0, curve: "smooth", loop: false, crossfadeMs: 250, normalize: false, gainDb: 0, mono: false,
};

export const TRIMMER_LIMITS = { bytes: 256 * 1024 * 1024, seconds: 30 * 60, channels: 8 } as const;

export interface RenderedAudio {
  channels: Float32Array[];
  /** Loop points for the WAV smpl chunk, when looping. */
  loop: { start: number; end: number } | null;
  peakDb: number;
  clipped: boolean;
  warnings: string[];
}

const frames = (ms: number, sampleRate: number) => Math.round((Math.max(0, ms) * sampleRate) / 1000);

export function renderEdit(source: readonly Float32Array[], sampleRate: number, edit: AudioEdit): RenderedAudio {
  const total = source[0]?.length ?? 0;
  const start = Math.max(0, Math.min(total, Math.round(edit.start)));
  const end = Math.max(0, Math.min(total, Math.round(edit.end)));
  if (end - start < 2) throw new Error("Select at least a few samples of audio.");
  if (!Number.isFinite(edit.gainDb) || edit.gainDb < -48 || edit.gainDb > 24) throw new Error("Gain must be between −48 and +24 dB.");
  const warnings: string[] = [];
  let channels: Float32Array[] = source.map((channel) => channel.slice(start, end));

  if (edit.loop) {
    const length = end - start;
    let crossfade = frames(edit.crossfadeMs, sampleRate);
    if (crossfade * 2 > length) {
      crossfade = Math.floor(length / 2);
      warnings.push(`The crossfade was shortened to ${Math.round((crossfade / sampleRate) * 1000)} ms, half of the selection.`);
    }
    if (crossfade >= 1) channels = seamlessLoop(channels, crossfade);
  } else {
    applyFades(channels, frames(edit.fadeInMs, sampleRate), frames(edit.fadeOutMs, sampleRate), edit.curve);
  }

  if (edit.mono && channels.length > 1) channels = [mixToMono(channels)];

  const loudest = peak(channels);
  if (edit.normalize) {
    if (loudest > 0) applyGain(channels, dbToGain(-1) / loudest);
  } else {
    applyGain(channels, dbToGain(edit.gainDb));
  }
  const after = peak(channels);
  const clipped = after > 1.0001;
  if (clipped) warnings.push(`The gain pushes peaks to ${(20 * Math.log10(after)).toFixed(1)} dB, above full scale, so they will clip. Lower the gain or use Normalize.`);
  return {
    channels,
    loop: edit.loop ? { start: 0, end: channels[0].length } : null,
    peakDb: after > 0 ? 20 * Math.log10(after) : -Infinity,
    clipped,
    warnings,
  };
}

/**
 * Reads the sample rate from common audio headers, so decoding can keep the
 * file's own rate instead of resampling to the browser's. Null when unknown.
 */
export function sniffSampleRate(bytes: Uint8Array): number | null {
  const text = (at: number, length: number) => String.fromCharCode(...bytes.subarray(at, at + length));
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length >= 12 && text(0, 4) === "RIFF" && text(8, 4) === "WAVE") {
    for (let at = 12; at + 8 <= bytes.length;) {
      const size = view.getUint32(at + 4, true);
      if (text(at, 4) === "fmt " && at + 16 <= bytes.length) return view.getUint32(at + 12, true);
      at += 8 + size + (size & 1);
    }
    return null;
  }
  if (bytes.length >= 22 && text(0, 4) === "fLaC") return (bytes[18] << 12) | (bytes[19] << 4) | (bytes[20] >> 4);
  if (text(0, 4) === "OggS") {
    const head = text(0, Math.min(bytes.length, 512));
    const vorbis = head.indexOf("\x01vorbis");
    if (vorbis >= 0 && vorbis + 16 <= bytes.length) return view.getUint32(vorbis + 12, true);
    if (head.includes("OpusHead")) return 48000; // Opus always decodes at 48 kHz
    return null;
  }
  // MP3: skip an ID3v2 tag, then read the first frame header.
  let at = 0;
  if (text(0, 3) === "ID3" && bytes.length >= 10) at = 10 + ((bytes[6] & 127) << 21 | (bytes[7] & 127) << 14 | (bytes[8] & 127) << 7 | (bytes[9] & 127));
  for (const limit = Math.min(bytes.length - 4, at + 4096); at < limit; at++) {
    if (bytes[at] !== 0xff || (bytes[at + 1] & 0xe0) !== 0xe0) continue;
    const version = (bytes[at + 1] >> 3) & 3, rate = (bytes[at + 2] >> 2) & 3;
    if (version === 1 || rate === 3) continue;
    const base = [44100, 48000, 32000][rate];
    return version === 3 ? base : version === 2 ? base / 2 : base / 4;
  }
  return null;
}

export interface EditRequest { channels: Float32Array[]; sampleRate: number; edit: AudioEdit; embedLoop: boolean }
export interface EditResult { wav: Blob; frames: number; channelCount: number; peakDb: number; loop: boolean; warnings: string[] }
