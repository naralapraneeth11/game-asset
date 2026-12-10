/**
 * Loudness and peak measurement after ITU-R BS.1770-4 and EBU R 128, plus the
 * gain and true-peak limiter that level a batch of sounds to one target.
 * Works on Float32Array channels. Pure, so the tests run it in Node.
 */

/** "moment": the loudest 400 ms (momentary max), for effects. "whole": gated integrated loudness, for music and ambience. */
export type LevelMeasure = "moment" | "whole";
/** What happens when the gain would push peaks over the ceiling. */
export type PeakMode = "limit" | "lower";

export interface LevelSettings {
  enabled: boolean;
  measure: LevelMeasure;
  /** Target loudness, LUFS. */
  target: number;
  /** Highest true peak allowed in the result, dBTP. */
  ceiling: number;
  peaks: PeakMode;
}

export const LEVEL_TARGETS: Record<LevelMeasure, number> = { moment: -16, whole: -18 };
export const LEVEL_DEFAULTS: LevelSettings = { enabled: false, measure: "moment", target: LEVEL_TARGETS.moment, ceiling: -1, peaks: "limit" };
/** `boost`: the most gain leveling adds. `limit`: the most the limiter may pull a peak down; past that the sound stays under the target. */
export const LEVEL_RANGE = { target: { min: -40, max: -6 }, ceiling: { min: -12, max: 0 }, boost: 40, limit: 12 } as const;

export interface Loudness {
  /** Gated integrated loudness, LUFS. A sound shorter than one 400 ms block counts as that one block. -Infinity when silent. */
  integrated: number;
  /** The loudest 400 ms window, LUFS, with the sound surrounded by silence as a meter would hear it. */
  momentaryMax: number;
  /** Oversampled peak, dBTP. */
  truePeak: number;
  samplePeak: number;
  duration: number;
}

export const dbToGain = (db: number) => 10 ** (db / 20);
const db = (linear: number) => (linear > 0 ? 20 * Math.log10(linear) : -Infinity);
const lufs = (power: number) => (power > 0 ? -0.691 + 10 * Math.log10(power) : -Infinity);

export interface Biquad { b0: number; b1: number; b2: number; a1: number; a2: number }

/**
 * The two K-weighting stages for any sample rate: the BS.1770 high shelf and
 * high pass, re-derived through the bilinear transform (as libebur128 does),
 * so 44.1 kHz and 22.05 kHz files measure the same as 48 kHz ones.
 */
export function kWeighting(sampleRate: number): [Biquad, Biquad] {
  let k = Math.tan((Math.PI * 1681.974450955533) / sampleRate);
  let q = 0.7071752369554196;
  const vh = 10 ** (3.999843853973347 / 20), vb = vh ** 0.4996667741545416;
  let a0 = 1 + k / q + k * k;
  const shelf = { b0: (vh + (vb * k) / q + k * k) / a0, b1: (2 * (k * k - vh)) / a0, b2: (vh - (vb * k) / q + k * k) / a0, a1: (2 * (k * k - 1)) / a0, a2: (1 - k / q + k * k) / a0 };
  k = Math.tan((Math.PI * 38.13547087602444) / sampleRate);
  q = 0.5003270373238773;
  a0 = 1 + k / q + k * k;
  const highpass = { b0: 1, b1: -2, b2: 1, a1: (2 * (k * k - 1)) / a0, a2: (1 - k / q + k * k) / a0 };
  return [shelf, highpass];
}

/** BS.1770 channel weights: surrounds count 1.41×, LFE not at all (5.1 and 7.1 in FFmpeg's order). */
export function channelWeights(count: number): number[] {
  if (count === 6) return [1, 1, 1, 0, 1.41, 1.41];
  if (count === 8) return [1, 1, 1, 0, 1.41, 1.41, 1.41, 1.41];
  return Array<number>(count).fill(1);
}

/** Weighted K-filtered energy per 10 ms slice, summed over channels. */
function sliceEnergy(channels: readonly Float32Array[], sampleRate: number): Float64Array {
  const frames = channels[0]?.length ?? 0;
  const perSlice = sampleRate / 100;
  const slices = new Float64Array(Math.ceil(frames / perSlice));
  const weights = channelWeights(channels.length);
  const [s, h] = kWeighting(sampleRate);
  channels.forEach((channel, index) => {
    const weight = weights[index];
    if (!weight) return;
    let z1 = 0, z2 = 0, q1 = 0, q2 = 0, slice = 0, next = Math.floor(perSlice);
    for (let n = 0; n < frames; n++) {
      while (n >= next) { slice++; next = Math.floor((slice + 1) * perSlice); }
      const x = channel[n];
      const y = s.b0 * x + z1;
      z1 = s.b1 * x - s.a1 * y + z2;
      z2 = s.b2 * x - s.a2 * y;
      const v = h.b0 * y + q1;
      q1 = h.b1 * y - h.a1 * v + q2;
      q2 = h.b2 * y - h.a2 * v;
      slices[slice] += weight * v * v;
    }
  });
  return slices;
}

function loudnessFromSlices(slices: Float64Array, frames: number, sampleRate: number): { integrated: number; momentaryMax: number } {
  const window = 0.4 * sampleRate;
  // Momentary: every 400 ms window at 10 ms steps, including the ones that hang over either end.
  let sum = 0, max = 0;
  for (let end = 0; end < slices.length + 39; end++) {
    if (end < slices.length) sum += slices[end];
    if (end >= 40) sum -= slices[end - 40];
    if (sum > max) max = sum;
  }
  const momentaryMax = lufs(max / window);
  // Integrated: 400 ms blocks overlapping by 75%, absolute gate at -70 LUFS, relative gate 10 LU below.
  const blocks: number[] = [];
  const perSlice = sampleRate / 100;
  for (let start = 0; (start + 40) * perSlice <= frames + 1e-6; start += 10) {
    let energy = 0;
    for (let index = start; index < start + 40; index++) energy += slices[index];
    blocks.push(energy / window);
  }
  if (!blocks.length) return { integrated: momentaryMax, momentaryMax };
  const audible = blocks.filter((power) => lufs(power) > -70);
  if (!audible.length) return { integrated: -Infinity, momentaryMax };
  const relative = lufs(audible.reduce((a, b) => a + b, 0) / audible.length) - 10;
  const gated = audible.filter((power) => lufs(power) > relative);
  return { integrated: lufs(gated.reduce((a, b) => a + b, 0) / gated.length), momentaryMax };
}

const TAPS = 32;

/** Oversampling for true peak: at least 4× at 48 kHz, as BS.1770 asks, and up to 8× for low-rate files. */
export const oversampling = (sampleRate: number) => Math.min(8, Math.max(1, Math.round(192000 / sampleRate)));

function besselI0(x: number): number {
  let sum = 1, term = 1;
  for (let k = 1; k < 30; k++) { term *= (x / (2 * k)) ** 2; sum += term; }
  return sum;
}

/**
 * Kaiser-windowed sinc taps for the points between samples n and n+1. Phase p
 * reads x[n-15] … x[n+16] for the point at n + p/factor; each phase sums to 1. With
 * 32 taps and β = 5 the response stays within 0.05 dB up to 0.45 of the sample rate.
 */
function interpolator(factor: number): { phases: Float64Array[]; gain: number } {
  const half = TAPS / 2, beta = 5, phases: Float64Array[] = [];
  let gain = 1;
  for (let p = 1; p < factor; p++) {
    const taps = new Float64Array(TAPS);
    let total = 0;
    for (let j = 0; j < TAPS; j++) {
      const t = j - (half - 1) - p / factor;
      const sinc = Math.sin(Math.PI * t) / (Math.PI * t);
      const ratio = t / half;
      taps[j] = sinc * (Math.abs(ratio) < 1 ? besselI0(beta * Math.sqrt(1 - ratio * ratio)) / besselI0(beta) : 0);
      total += taps[j];
    }
    let absolute = 0;
    for (let j = 0; j < TAPS; j++) { taps[j] /= total; absolute += Math.abs(taps[j]); }
    gain = Math.max(gain, absolute);
    phases.push(taps);
  }
  return { phases, gain };
}

const BLOCK = 32;

function blockPeaks(channel: Float32Array): Float32Array {
  const out = new Float32Array(Math.ceil(channel.length / BLOCK));
  for (let n = 0; n < channel.length; n++) { const value = Math.abs(channel[n]); if (value > out[(n / BLOCK) | 0]) out[(n / BLOCK) | 0] = value; }
  return out;
}

/** The highest interpolated value between frames n and n+1 of one channel. */
function between(channel: Float32Array, n: number, phases: Float64Array[]): number {
  let best = 0;
  const first = n - (TAPS / 2 - 1), frames = channel.length;
  for (const taps of phases) {
    let sum = 0;
    for (let j = 0; j < TAPS; j++) { const at = first + j; if (at >= 0 && at < frames) sum += taps[j] * channel[at]; }
    if (Math.abs(sum) > best) best = Math.abs(sum);
  }
  return best;
}

/**
 * Calls `visit(n, peak)` with the oversampled peak around each frame where it
 * could exceed `floor`. Blocks whose neighbourhood is too quiet to reach it,
 * even with the interpolator's largest overshoot, are skipped.
 */
function scanPeaks(channels: readonly Float32Array[], sampleRate: number, floor: () => number, visit: (frame: number, peak: number) => void): void {
  const factor = oversampling(sampleRate);
  const { phases, gain } = interpolator(factor);
  for (const channel of channels) {
    const peaks = blockPeaks(channel);
    for (let block = 0; block < peaks.length; block++) {
      const near = Math.max(peaks[block], peaks[block - 1] ?? 0, peaks[block + 1] ?? 0);
      if (near * gain <= floor()) continue;
      const end = Math.min(channel.length, (block + 1) * BLOCK);
      for (let n = block * BLOCK; n < end; n++) {
        const here = Math.abs(channel[n]);
        // Real audio overshoots its samples by far less than 6 dB, so only interpolate next to loud ones.
        if (Math.max(here, Math.abs(channel[n + 1] ?? 0)) * 2 <= floor()) continue;
        const peak = Math.max(here, factor > 1 ? between(channel, n, phases) : 0);
        if (peak > floor()) visit(n, peak);
      }
    }
  }
}

export function truePeak(channels: readonly Float32Array[], sampleRate: number): number {
  let best = 0;
  for (const channel of channels) for (let n = 0; n < channel.length; n++) { const value = Math.abs(channel[n]); if (value > best) best = value; }
  scanPeaks(channels, sampleRate, () => best, (_, peak) => { best = peak; });
  return best;
}

export function measure(channels: readonly Float32Array[], sampleRate: number): Loudness {
  const frames = channels[0]?.length ?? 0;
  let sample = 0;
  for (const channel of channels) for (let n = 0; n < frames; n++) { const value = Math.abs(channel[n]); if (value > sample) sample = value; }
  const { integrated, momentaryMax } = loudnessFromSlices(sliceEnergy(channels, sampleRate), frames, sampleRate);
  return { integrated, momentaryMax, truePeak: db(truePeak(channels, sampleRate)), samplePeak: db(sample), duration: frames / sampleRate };
}

export const loudnessOf = (loudness: Pick<Loudness, "integrated" | "momentaryMax">, measure: LevelMeasure) => (measure === "moment" ? loudness.momentaryMax : loudness.integrated);

export interface LevelPlan {
  /** Gain to apply, dB. */
  gain: number;
  /** How far the limiter must pull the loudest peak down, dB (0 when it has nothing to do). */
  limit: number;
  /** How far the result lands under the target, dB: when peaks would go over in "lower" mode, or the boost cap was reached. */
  short: number;
  silent: boolean;
}

/** What leveling will do to a sound, from its measurement. */
export function planLevel(loudness: Loudness, settings: LevelSettings): LevelPlan {
  const current = loudnessOf(loudness, settings.measure);
  if (!Number.isFinite(current) || !Number.isFinite(loudness.truePeak)) return { gain: 0, limit: 0, short: 0, silent: true };
  const wanted = settings.target - current;
  let gain = Math.min(wanted, LEVEL_RANGE.boost);
  const over = loudness.truePeak + gain - settings.ceiling;
  let limit = 0;
  if (over > 0) {
    if (settings.peaks === "limit") { limit = Math.min(over, LEVEL_RANGE.limit); gain -= over - limit; }
    else gain -= over;
  }
  return { gain, limit, short: Math.max(0, wanted - gain), silent: false };
}

/**
 * Pulls every oversampled peak down to `ceiling` (linear) with a look-ahead
 * limiter, in place. The gain needed at each frame is held over the look-ahead,
 * released smoothly, then averaged over the same length: at every frame the
 * result is at or below what that frame needs, so no peak gets through.
 * Returns the largest reduction in dB (0 when nothing was over).
 */
export function limitPeaks(channels: Float32Array[], sampleRate: number, ceiling: number, { lookaheadMs = 3, releaseMs = 80 } = {}): number {
  const frames = channels[0]?.length ?? 0;
  const needed = new Float32Array(frames).fill(1);
  let any = false;
  scanPeaks(channels, sampleRate, () => ceiling, (n, peak) => { const gain = ceiling / peak; if (gain < needed[n]) { needed[n] = gain; any = true; } });
  if (!any) return 0;
  const length = Math.max(1, Math.round((lookaheadMs * sampleRate) / 1000));
  // Index i stands for frame i - pad, so the ramp can start before the first frame.
  const pad = length - 1, total = frames + pad;
  const need = (i: number) => (i < pad ? 1 : needed[i - pad]);
  // Hold: entry i is the smallest gain frames i-pad … i need.
  const held = new Float32Array(total);
  const queue = new Int32Array(total);
  let head = 0, tail = 0;
  for (let i = 0; i < total + length - 1; i++) {
    if (i < total) { const value = need(i); while (tail > head && need(queue[tail - 1]) >= value) tail--; queue[tail++] = i; }
    const start = i - length + 1;
    if (start >= 0) { while (queue[head] < start) head++; held[start] = need(queue[head]); }
  }
  // Release: drop at once, recover gently, never above the held value.
  const recover = 1 - Math.exp(-1000 / (releaseMs * sampleRate));
  let level = 1;
  for (let i = 0; i < total; i++) { const target = held[i]; level = target < level ? target : level + (target - level) * recover; held[i] = level; }
  // Smooth: frame n averages entries n … n+pad. Every one of them covers frame n, so none exceeds what it needs.
  let sum = 0, lowest = 1;
  for (let i = 0; i < pad; i++) sum += held[i];
  for (let n = 0; n < frames; n++) {
    sum += held[n + pad];
    const gain = Math.min(1, sum / length);
    if (gain < lowest) lowest = gain;
    for (const channel of channels) channel[n] *= gain;
    sum -= held[n];
  }
  return -db(lowest);
}

export interface LevelReport {
  measure: LevelMeasure;
  target: number;
  before: Loudness;
  after: Loudness;
  /** Gain applied, dB. */
  gain: number;
  /** Largest peak reduction by the limiter, dB. */
  limited: number;
  warnings: string[];
}

const copyOf = (channels: readonly Float32Array[]) => channels.map((channel) => channel.slice());

function scaled(channels: readonly Float32Array[], gain: number): Float32Array[] {
  const linear = dbToGain(gain);
  return channels.map((channel) => { const out = new Float32Array(channel.length); for (let n = 0; n < channel.length; n++) out[n] = channel[n] * linear; return out; });
}

/** Limits until the true peak is at the ceiling; a second pass catches what gain changes between samples let through. */
function limitTo(channels: Float32Array[], sampleRate: number, ceilingDb: number): number {
  let reduction = 0, aim = ceilingDb;
  for (let pass = 0; pass < 4; pass++) {
    reduction += limitPeaks(channels, sampleRate, dbToGain(aim) * 0.9999);
    const over = db(truePeak(channels, sampleRate)) - ceilingDb;
    if (over <= 0.005) break;
    aim -= over + 0.01;
  }
  return reduction;
}

/**
 * Levels a sound to the target and returns the new channels. With "limit",
 * the gain is refined after limiting so the result still reads the target;
 * with "lower", the sound is only turned down as far as its peaks allow.
 * `ceilingDb` can be set below the setting to leave room for the encoder.
 */
export function level(channels: readonly Float32Array[], sampleRate: number, settings: LevelSettings, { ceilingDb = settings.ceiling, before = measure(channels, sampleRate) }: { ceilingDb?: number; before?: Loudness } = {}): { channels: Float32Array[]; report: LevelReport } {
  const plan = planLevel(before, { ...settings, ceiling: ceilingDb });
  const warnings: string[] = [];
  const report = (out: Float32Array[], gain: number, limited: number) => ({ channels: out, report: { measure: settings.measure, target: settings.target, before, after: measure(out, sampleRate), gain, limited, warnings } });
  if (plan.silent) { warnings.push("This sound is silent, so its level was left as it is."); return report(copyOf(channels), 0, 0); }
  let gain = plan.gain;
  if (plan.limit <= 0) {
    if (plan.short > 0.05) warnings.push(gain === LEVEL_RANGE.boost ? `Reaching the target needed more than +${LEVEL_RANGE.boost} dB, so this sound stays ${plan.short.toFixed(1)} dB under it. Is it mostly silence?` : `Turned down by its peaks: this sound sits ${plan.short.toFixed(1)} dB under the target.`);
    return report(scaled(channels, gain), gain, 0);
  }
  // Limiting lowers loudness a little, so search for the gain that still reads the target. Short, spiky sounds
  // hit a wall: once the limiter is squashing the whole sound, more gain only distorts. Each dB of extra gain
  // must still buy a quarter dB of loudness, or the search settles on the cleaner, quieter result.
  type Try = { gain: number; reached: number; limited: number; out: Float32Array[] | null };
  const current = loudnessOf(before, settings.measure);
  const clean = ceilingDb - before.truePeak - 0.001;
  const most = Math.min(LEVEL_RANGE.boost, clean + LEVEL_RANGE.limit);
  let low: Try = { gain: clean, reached: current + clean, limited: 0, out: null };
  let high: Try | null = null, hit: Try | null = null, next = gain;
  for (let pass = 0; pass < 6; pass++) {
    const out = scaled(channels, next);
    const limited = limitTo(out, sampleRate, ceilingDb);
    const attempt: Try = { gain: next, reached: loudnessOf(measure(out, sampleRate), settings.measure), limited, out };
    const miss = settings.target - attempt.reached;
    if (Math.abs(miss) <= 0.1) { hit = attempt; break; }
    const slope = (attempt.reached - low.reached) / (attempt.gain - low.gain);
    if (miss > 0 && slope >= 0.25) {
      low = attempt;
      if (attempt.gain >= most - 0.01) break;
      next = Math.min(most, attempt.gain + miss / Math.min(1, slope));
    } else {
      high = attempt;
      if (attempt.gain - low.gain < 0.5) break;
      next = miss < 0 ? low.gain + (settings.target - low.reached) / Math.max(0.25, slope) : (low.gain + attempt.gain) / 2;
    }
    if (high) next = Math.min(next, high.gain - 0.05);
  }
  const chosen = hit ?? low;
  const out = chosen.out ?? scaled(channels, chosen.gain), limited = chosen.limited;
  gain = chosen.gain;
  const miss = settings.target - chosen.reached;
  if (miss > 0.3) warnings.push(gain >= LEVEL_RANGE.boost - 0.01 ? `Reaching the target needed more than +${LEVEL_RANGE.boost} dB, so this sound stays ${miss.toFixed(1)} dB under it.` : `Its peaks keep this sound ${miss.toFixed(1)} dB under the target: limiting it harder would only distort it.`);
  if (limited > 6) warnings.push(`Peaks were pulled down by ${limited.toFixed(1)} dB to reach the target. Listen for dulled hits, or choose "Turn the sound down instead".`);
  return report(out, gain, limited);
}

export function deinterleave(samples: Float32Array, count: number): Float32Array[] {
  const frames = Math.floor(samples.length / count);
  const channels = Array.from({ length: count }, () => new Float32Array(frames));
  for (let n = 0, at = 0; n < frames; n++) for (let c = 0; c < count; c++) channels[c][n] = samples[at++];
  return channels;
}

export function interleave(channels: readonly Float32Array[]): Float32Array {
  const count = channels.length, frames = channels[0]?.length ?? 0;
  const out = new Float32Array(frames * count);
  for (let n = 0, at = 0; n < frames; n++) for (let c = 0; c < count; c++) out[at++] = channels[c][n];
  return out;
}
