/**
 * A retro sound synthesizer following the sfxr model by Tomas Pettersson
 * (DrPetter), MIT licensed: one oscillator with an attack/sustain/decay
 * envelope, pitch slides, vibrato, arpeggio, duty sweep, repeat, phaser and
 * low/high-pass filters, rendered with 8× oversampling at 44.1 kHz.
 *
 * Randomness comes from a seeded generator, so a preset plus a seed, or a
 * parameter list, always gives the same sound. Pure, so the tests run it in Node.
 */

export type Wave = 0 | 1 | 2 | 3;
export const WAVES: readonly { value: Wave; label: string }[] = [
  { value: 0, label: "Square" }, { value: 1, label: "Sawtooth" }, { value: 2, label: "Sine" }, { value: 3, label: "Noise" },
];

export interface SfxParams {
  wave: Wave;
  attack: number; sustain: number; punch: number; decay: number;
  baseFreq: number; freqLimit: number; freqRamp: number; freqDramp: number;
  vibStrength: number; vibSpeed: number;
  arpMod: number; arpSpeed: number;
  duty: number; dutyRamp: number;
  repeatSpeed: number;
  phaOffset: number; phaRamp: number;
  lpfFreq: number; lpfRamp: number; lpfResonance: number;
  hpfFreq: number; hpfRamp: number;
  volume: number;
}

type Knob = Exclude<keyof SfxParams, "wave">;

/** Slider groups in the order the editor shows them. Signed knobs run -1..1, the rest 0..1. */
export const KNOBS: readonly { group: string; items: readonly { key: Knob; label: string; signed?: boolean }[] }[] = [
  { group: "Envelope", items: [{ key: "attack", label: "Attack" }, { key: "sustain", label: "Sustain" }, { key: "punch", label: "Punch" }, { key: "decay", label: "Decay" }] },
  { group: "Pitch", items: [{ key: "baseFreq", label: "Start pitch" }, { key: "freqLimit", label: "Min pitch cut-off" }, { key: "freqRamp", label: "Slide", signed: true }, { key: "freqDramp", label: "Slide change", signed: true }] },
  { group: "Vibrato", items: [{ key: "vibStrength", label: "Depth" }, { key: "vibSpeed", label: "Speed" }] },
  { group: "Arpeggio", items: [{ key: "arpMod", label: "Pitch jump", signed: true }, { key: "arpSpeed", label: "Jump speed" }] },
  { group: "Tone", items: [{ key: "duty", label: "Square duty" }, { key: "dutyRamp", label: "Duty sweep", signed: true }, { key: "repeatSpeed", label: "Repeat speed" }] },
  { group: "Phaser", items: [{ key: "phaOffset", label: "Offset", signed: true }, { key: "phaRamp", label: "Sweep", signed: true }] },
  { group: "Filters", items: [{ key: "lpfFreq", label: "Low-pass cut-off" }, { key: "lpfRamp", label: "Low-pass sweep", signed: true }, { key: "lpfResonance", label: "Low-pass resonance" }, { key: "hpfFreq", label: "High-pass cut-off" }, { key: "hpfRamp", label: "High-pass sweep", signed: true }] },
];

const SIGNED = new Set<Knob>(KNOBS.flatMap((group) => group.items.filter((item) => item.signed).map((item) => item.key)));
/** Field order for share links. Append new fields at the end so old links keep working. */
const ORDER: readonly (keyof SfxParams)[] = ["wave", "attack", "sustain", "punch", "decay", "baseFreq", "freqLimit", "freqRamp", "freqDramp", "vibStrength", "vibSpeed", "arpMod", "arpSpeed", "duty", "dutyRamp", "repeatSpeed", "phaOffset", "phaRamp", "lpfFreq", "lpfRamp", "lpfResonance", "hpfFreq", "hpfRamp", "volume"];

export const SAMPLE_RATE = 44100;

export function defaultParams(): SfxParams {
  return {
    wave: 0, attack: 0, sustain: 0.3, punch: 0, decay: 0.4,
    baseFreq: 0.3, freqLimit: 0, freqRamp: 0, freqDramp: 0,
    vibStrength: 0, vibSpeed: 0, arpMod: 0, arpSpeed: 0,
    duty: 0, dutyRamp: 0, repeatSpeed: 0, phaOffset: 0, phaRamp: 0,
    lpfFreq: 1, lpfRamp: 0, lpfResonance: 0, hpfFreq: 0, hpfRamp: 0,
    volume: 0.5,
  };
}

/**
 * Keeps every knob inside its slider range, rounded to 4 decimals: exactly
 * what a share link stores, so a shared sound is the sound you heard.
 */
export function clampParams(params: SfxParams): SfxParams {
  const out = { ...params };
  for (const key of ORDER) {
    if (key === "wave") { out.wave = ([0, 1, 2, 3].includes(params.wave) ? params.wave : 0) as Wave; continue; }
    const value = Number.isFinite(params[key]) ? params[key] : 0;
    out[key] = Math.round(Math.max(SIGNED.has(key) ? -1 : 0, Math.min(1, value)) * 1e4) / 1e4;
  }
  return out;
}

/** Mulberry32: tiny, fast and good enough for sound design. */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type PresetId = "pickup" | "laser" | "explosion" | "powerup" | "hit" | "jump" | "blip" | "random";
export const PRESETS: readonly { id: PresetId; label: string }[] = [
  { id: "pickup", label: "Coin" }, { id: "laser", label: "Laser" }, { id: "explosion", label: "Explosion" }, { id: "powerup", label: "Power-up" },
  { id: "hit", label: "Hit" }, { id: "jump", label: "Jump" }, { id: "blip", label: "Blip" }, { id: "random", label: "Random" },
];

/** sfxr's preset recipes: each picks random values inside a range that sounds like its name. */
export function generate(preset: PresetId, random: () => number): SfxParams {
  const f = (range: number) => random() * range; // float in 0..range
  const chance = (outOf: number) => Math.floor(random() * (outOf + 1)) === 0; // like sfxr's rnd(n) == 0
  const p = defaultParams();
  switch (preset) {
    case "pickup":
      p.baseFreq = 0.4 + f(0.5); p.sustain = f(0.1); p.decay = 0.1 + f(0.4); p.punch = 0.3 + f(0.3);
      if (!chance(1)) { p.arpSpeed = 0.5 + f(0.2); p.arpMod = 0.2 + f(0.4); }
      break;
    case "laser":
      p.wave = Math.floor(random() * 3) as Wave;
      if (p.wave === 2 && !chance(1)) p.wave = Math.floor(random() * 2) as Wave;
      p.baseFreq = 0.5 + f(0.5); p.freqLimit = Math.max(0.2, p.baseFreq - 0.2 - f(0.6)); p.freqRamp = -0.15 - f(0.2);
      if (chance(2)) { p.baseFreq = 0.3 + f(0.6); p.freqLimit = f(0.1); p.freqRamp = -0.35 - f(0.3); }
      if (!chance(1)) { p.duty = f(0.5); p.dutyRamp = f(0.2); } else { p.duty = 0.4 + f(0.5); p.dutyRamp = -f(0.7); }
      p.sustain = 0.1 + f(0.2); p.decay = f(0.4);
      if (!chance(1)) p.punch = f(0.3);
      if (chance(2)) { p.phaOffset = f(0.2); p.phaRamp = -f(0.2); }
      if (!chance(1)) p.hpfFreq = f(0.3);
      break;
    case "explosion":
      p.wave = 3;
      if (!chance(1)) { p.baseFreq = 0.1 + f(0.4); p.freqRamp = -0.1 + f(0.4); } else { p.baseFreq = 0.2 + f(0.7); p.freqRamp = -0.2 - f(0.2); }
      p.baseFreq *= p.baseFreq;
      if (chance(4)) p.freqRamp = 0;
      if (chance(2)) p.repeatSpeed = 0.3 + f(0.5);
      p.sustain = 0.1 + f(0.3); p.decay = f(0.5);
      if (chance(1)) { p.phaOffset = -0.3 + f(0.9); p.phaRamp = -f(0.3); }
      p.punch = 0.2 + f(0.6);
      if (!chance(1)) { p.vibStrength = f(0.7); p.vibSpeed = f(0.6); }
      if (chance(2)) { p.arpSpeed = 0.6 + f(0.3); p.arpMod = 0.8 - f(1.6); }
      break;
    case "powerup":
      if (!chance(1)) p.wave = 1; else p.duty = f(0.6);
      if (!chance(1)) { p.baseFreq = 0.2 + f(0.3); p.freqRamp = 0.1 + f(0.4); p.repeatSpeed = 0.4 + f(0.4); }
      else { p.baseFreq = 0.2 + f(0.3); p.freqRamp = 0.05 + f(0.2); if (!chance(1)) { p.vibStrength = f(0.7); p.vibSpeed = f(0.6); } }
      p.sustain = f(0.4); p.decay = 0.1 + f(0.4);
      break;
    case "hit":
      p.wave = Math.floor(random() * 3) as Wave;
      if (p.wave === 2) p.wave = 3;
      if (p.wave === 0) p.duty = f(0.6);
      p.baseFreq = 0.2 + f(0.6); p.freqRamp = -0.3 - f(0.4); p.sustain = f(0.1); p.decay = 0.1 + f(0.2);
      if (!chance(1)) p.hpfFreq = f(0.3);
      break;
    case "jump":
      p.wave = 0; p.duty = f(0.6); p.baseFreq = 0.3 + f(0.3); p.freqRamp = 0.1 + f(0.2); p.sustain = 0.1 + f(0.3); p.decay = 0.1 + f(0.2);
      if (!chance(1)) p.hpfFreq = f(0.3);
      if (!chance(1)) p.lpfFreq = 1 - f(0.6);
      break;
    case "blip":
      p.wave = Math.floor(random() * 2) as Wave;
      if (p.wave === 0) p.duty = f(0.6);
      p.baseFreq = 0.2 + f(0.4); p.sustain = 0.1 + f(0.1); p.decay = f(0.2); p.hpfFreq = 0.1;
      break;
    case "random": {
      const s = () => f(2) - 1; // -1..1
      p.wave = Math.floor(random() * 4) as Wave;
      p.baseFreq = s() ** 2; if (!chance(1)) p.baseFreq = s() ** 3 + 0.5;
      p.freqRamp = s() ** 5;
      if (p.baseFreq > 0.7 && p.freqRamp > 0.2) p.freqRamp = -p.freqRamp;
      if (p.baseFreq < 0.2 && p.freqRamp < -0.05) p.freqRamp = -p.freqRamp;
      p.freqDramp = s() ** 3; p.duty = s(); p.dutyRamp = s() ** 3;
      p.vibStrength = s() ** 3; p.vibSpeed = s();
      p.attack = s() ** 3; p.sustain = s() ** 2; p.decay = s(); p.punch = f(0.8) ** 2;
      if (p.attack + p.sustain + p.decay < 0.2) { p.sustain += 0.2 + f(0.3); p.decay += 0.2 + f(0.3); }
      p.lpfResonance = s(); p.lpfFreq = 1 - f(1) ** 3; p.lpfRamp = s() ** 3;
      if (p.lpfFreq < 0.1 && p.lpfRamp < -0.05) p.lpfRamp = -p.lpfRamp;
      p.hpfFreq = f(1) ** 5; p.hpfRamp = s() ** 5;
      p.phaOffset = s() ** 3; p.phaRamp = s() ** 3;
      p.repeatSpeed = s(); p.arpSpeed = s(); p.arpMod = s();
      break;
    }
  }
  return clampParams(p);
}

/** Nudges about half the knobs a little, like sfxr's Mutate button. */
export function mutate(params: SfxParams, random: () => number): SfxParams {
  const out = { ...params };
  for (const key of ORDER) {
    if (key === "wave" || key === "volume") continue;
    if (random() < 0.5) out[key] += random() * 0.1 - 0.05;
  }
  return clampParams(out);
}

/** Longest possible sound: three envelope stages of up to 100,000 samples each. */
export const MAX_SAMPLES = 3 * 100_000 + 3;

/**
 * Renders the sound at 44.1 kHz. `random` drives the noise waveform; pass a
 * seeded generator for repeatable output.
 */
export function synthesize(input: SfxParams, random: () => number = Math.random): Float32Array {
  const p = clampParams(input);
  const out = new Float32Array(MAX_SAMPLES);
  const noise = new Float32Array(32);
  const refillNoise = () => { for (let index = 0; index < 32; index++) noise[index] = random() * 2 - 1; };
  const phaser = new Float32Array(1024);

  let period = 0, fperiod = 0, fmaxperiod = 0, fslide = 0, fdslide = 0;
  let squareDuty = 0, squareSlide = 0, arpMod = 0, arpTime = 0, arpLimit = 0;
  const reset = () => {
    fperiod = 100 / (p.baseFreq * p.baseFreq + 0.001);
    period = Math.floor(fperiod);
    fmaxperiod = 100 / (p.freqLimit * p.freqLimit + 0.001);
    fslide = 1 - p.freqRamp ** 3 * 0.01;
    fdslide = -(p.freqDramp ** 3) * 0.000001;
    squareDuty = 0.5 - p.duty * 0.5;
    squareSlide = -p.dutyRamp * 0.00005;
    arpMod = p.arpMod >= 0 ? 1 - p.arpMod ** 2 * 0.9 : 1 + p.arpMod ** 2 * 10;
    arpTime = 0;
    arpLimit = p.arpSpeed === 1 ? 0 : Math.floor((1 - p.arpSpeed) ** 2 * 20000 + 32);
  };
  reset();

  // Filters
  let fltp = 0, fltdp = 0, fltw = p.lpfFreq ** 3 * 0.1;
  const fltwD = 1 + p.lpfRamp * 0.0001;
  const fltdmp = Math.min(0.8, (5 / (1 + p.lpfResonance ** 2 * 20)) * (0.01 + fltw));
  let fltphp = 0, flthp = p.hpfFreq ** 2 * 0.1;
  const flthpD = 1 + p.hpfRamp * 0.0003;
  // Vibrato
  let vibPhase = 0;
  const vibSpeed = p.vibSpeed ** 2 * 0.01, vibAmp = p.vibStrength * 0.5;
  // Envelope
  let envVol = 0, envStage = 0, envTime = 0;
  const envLength = [Math.floor(p.attack ** 2 * 100000), Math.floor(p.sustain ** 2 * 100000), Math.floor(p.decay ** 2 * 100000)];
  // Phaser
  let fphase = p.phaOffset ** 2 * 1020 * Math.sign(p.phaOffset);
  const fdphase = p.phaRamp ** 2 * Math.sign(p.phaRamp);
  let iphase = Math.abs(Math.floor(fphase)), ipp = 0;
  refillNoise();
  // Repeat
  let repTime = 0;
  const repLimit = p.repeatSpeed === 0 ? 0 : Math.floor((1 - p.repeatSpeed) ** 2 * 20000 + 32);

  let phase = 0, length = 0;
  for (let index = 0; index < MAX_SAMPLES; index++) {
    repTime++;
    if (repLimit && repTime >= repLimit) { repTime = 0; reset(); }

    arpTime++;
    if (arpLimit && arpTime >= arpLimit) { arpLimit = 0; fperiod *= arpMod; }
    fslide += fdslide;
    fperiod *= fslide;
    if (fperiod > fmaxperiod) { fperiod = fmaxperiod; if (p.freqLimit > 0) break; }
    let rfperiod = fperiod;
    if (vibAmp > 0) { vibPhase += vibSpeed; rfperiod = fperiod * (1 + Math.sin(vibPhase) * vibAmp); }
    period = Math.max(8, Math.floor(rfperiod));
    squareDuty = Math.max(0, Math.min(0.5, squareDuty + squareSlide));

    envTime++;
    if (envTime > envLength[envStage]) { envTime = 0; envStage++; if (envStage === 3) break; }
    // A zero-length stage counts as already finished (the original divided 0 by 0 here).
    const progress = envLength[envStage] ? envTime / envLength[envStage] : 1;
    if (envStage === 0) envVol = progress;
    else if (envStage === 1) envVol = 1 + (1 - progress) * 2 * p.punch;
    else envVol = 1 - progress;

    fphase += fdphase;
    iphase = Math.min(1023, Math.abs(Math.floor(fphase)));
    if (flthpD !== 0) flthp = Math.max(0.00001, Math.min(0.1, flthp * flthpD));

    let total = 0;
    for (let step = 0; step < 8; step++) {
      phase++;
      if (phase >= period) { phase %= period; if (p.wave === 3) refillNoise(); }
      const fp = phase / period;
      let sample = p.wave === 0 ? (fp < squareDuty ? 0.5 : -0.5)
        : p.wave === 1 ? 1 - fp * 2
        : p.wave === 2 ? Math.sin(fp * 2 * Math.PI)
        : noise[Math.floor((phase * 32) / period)];
      // Low-pass
      const previous = fltp;
      fltw = Math.max(0, Math.min(0.1, fltw * fltwD));
      if (p.lpfFreq !== 1) { fltdp += (sample - fltp) * fltw; fltdp -= fltdp * fltdmp; }
      else { fltp = sample; fltdp = 0; }
      fltp += fltdp;
      // High-pass
      fltphp += fltp - previous;
      fltphp -= fltphp * flthp;
      sample = fltphp;
      // Phaser
      phaser[ipp & 1023] = sample;
      sample += phaser[(ipp - iphase + 1024) & 1023];
      ipp = (ipp + 1) & 1023;
      total += sample * envVol;
    }
    out[index] = Math.max(-1, Math.min(1, (total / 8) * 0.05 * 2 * p.volume));
    length = index + 1;
  }
  return out.slice(0, length);
}

/** Compact, versioned text for share links: "1:" then every value, in ORDER. */
export function encodeParams(params: SfxParams): string {
  return "1:" + ORDER.map((key) => Number(params[key].toFixed(4))).join(",");
}

export function decodeParams(text: string): SfxParams | null {
  const match = /^1:([-\d.,e]+)$/.exec(text.trim());
  if (!match) return null;
  const values = match[1].split(",").map(Number);
  if (values.length < ORDER.length || values.some((value) => !Number.isFinite(value))) return null;
  const params = defaultParams();
  ORDER.forEach((key, index) => { (params as unknown as Record<string, number>)[key] = values[index]; });
  params.wave = Math.round(params.wave) as Wave;
  return clampParams(params);
}
