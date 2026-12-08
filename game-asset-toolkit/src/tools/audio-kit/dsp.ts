/**
 * Small, exact audio operations on Float32Array channels. Pure, so the tests
 * run them in Node.
 */

export type FadeCurve = "linear" | "smooth";

export const dbToGain = (db: number) => 10 ** (db / 20);
export const gainToDb = (gain: number) => (gain > 0 ? 20 * Math.log10(gain) : -Infinity);

export function peak(channels: readonly Float32Array[]): number {
  let max = 0;
  for (const channel of channels) for (let index = 0; index < channel.length; index++) { const value = Math.abs(channel[index]); if (value > max) max = value; }
  return max;
}

/**
 * The first and last frames louder than `thresholdDb` on any channel, as a
 * half-open range. Null when everything is quieter.
 */
export function audibleRange(channels: readonly Float32Array[], thresholdDb: number): { start: number; end: number } | null {
  const limit = dbToGain(thresholdDb);
  const frames = channels[0]?.length ?? 0;
  const loud = (frame: number) => channels.some((channel) => Math.abs(channel[frame]) > limit);
  let start = 0;
  while (start < frames && !loud(start)) start++;
  if (start === frames) return null;
  let end = frames;
  while (end > start && !loud(end - 1)) end--;
  return { start, end };
}

/**
 * The nearest frame within `radius` where the channel mix crosses zero, so a
 * cut there does not click. Returns `frame` unchanged when none is close.
 */
export function nearestZeroCrossing(channels: readonly Float32Array[], frame: number, radius: number): number {
  const frames = channels[0]?.length ?? 0;
  if (frame <= 0 || frame >= frames) return Math.max(0, Math.min(frames, frame));
  const mix = (at: number) => { let sum = 0; for (const channel of channels) sum += channel[at]; return sum; };
  const crosses = (at: number) => at > 0 && at < frames && (mix(at - 1) <= 0) !== (mix(at) <= 0);
  for (let offset = 0; offset <= radius; offset++) {
    if (crosses(frame - offset)) return frame - offset;
    if (crosses(frame + offset)) return frame + offset;
  }
  return frame;
}

const curve = (position: number, shape: FadeCurve) => (shape === "smooth" ? Math.sin((position * Math.PI) / 2) : position);

/** Fades in over the first `fadeIn` frames and out over the last `fadeOut`, in place. */
export function applyFades(channels: Float32Array[], fadeIn: number, fadeOut: number, shape: FadeCurve): void {
  const frames = channels[0]?.length ?? 0;
  const inFrames = Math.min(fadeIn, frames), outFrames = Math.min(fadeOut, frames);
  for (const channel of channels) {
    for (let index = 0; index < inFrames; index++) channel[index] *= curve(index / inFrames, shape);
    for (let index = 0; index < outFrames; index++) channel[frames - 1 - index] *= curve(index / outFrames, shape);
  }
}

/**
 * Makes a selection loop seamlessly. The last `crossfade` frames are blended
 * into the start with an equal-power crossfade, and the result is that many
 * frames shorter. Its end runs straight into its start: the final sample is
 * followed, in the original, by exactly the audio the loop restarts with.
 */
export function seamlessLoop(channels: readonly Float32Array[], crossfade: number): Float32Array[] {
  const frames = channels[0]?.length ?? 0;
  if (!Number.isInteger(crossfade) || crossfade < 1) throw new Error("The loop crossfade must be at least one sample.");
  if (crossfade * 2 > frames) throw new Error("The crossfade can be at most half the selection. Shorten it or select more audio.");
  const length = frames - crossfade;
  return channels.map((channel) => {
    const out = channel.slice(0, length);
    for (let index = 0; index < crossfade; index++) {
      const position = index / crossfade;
      out[index] = channel[index] * Math.sin((position * Math.PI) / 2) + channel[length + index] * Math.cos((position * Math.PI) / 2);
    }
    return out;
  });
}

export function mixToMono(channels: readonly Float32Array[]): Float32Array {
  const frames = channels[0]?.length ?? 0;
  const out = new Float32Array(frames);
  for (const channel of channels) for (let index = 0; index < frames; index++) out[index] += channel[index] / channels.length;
  return out;
}

export function applyGain(channels: Float32Array[], gain: number): void {
  if (gain === 1) return;
  for (const channel of channels) for (let index = 0; index < channel.length; index++) channel[index] *= gain;
}

/** Averages blocks of `factor` samples, as sfxr does for lower sample rates. */
export function downsample(samples: Float32Array, factor: number): Float32Array {
  if (factor <= 1) return samples;
  const out = new Float32Array(Math.floor(samples.length / factor));
  for (let index = 0; index < out.length; index++) {
    let sum = 0;
    for (let step = 0; step < factor; step++) sum += samples[index * factor + step];
    out[index] = sum / factor;
  }
  return out;
}
