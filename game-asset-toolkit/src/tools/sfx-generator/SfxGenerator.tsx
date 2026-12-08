"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, type ComponentType } from "react";
import { ArrowBigUp, AudioWaveform, Bomb, Check, Coins, Dices, Download, HeartCrack, Link, MousePointerClick, Package, Play, Sparkles, Square, Trash2, Wand2, Zap } from "lucide-react";
import { PresetPicker } from "@/components/tool/PresetPicker";
import { buttonClass } from "@/components/tool/buttons";
import { formatBytes } from "@/lib/format";
import { cn } from "@/lib/utils";
import { createZip, downloadBlob } from "@/tools/local-files/download";
import { ErrorNote, Panel, SelectField, SwitchField, useToolShortcuts } from "@/tools/game-kit/ui";
import { downsample, applyGain, peak, dbToGain } from "@/tools/audio-kit/dsp";
import { useOggEncoder } from "@/tools/audio-kit/ogg";
import { useAudioPlayer } from "@/tools/audio-kit/player";
import { encodeWav } from "@/tools/audio-kit/wav";
import { computePeaks, drawWave, token, useElementWidth, useThemeVersion } from "@/tools/audio-kit/waveform";
import { KNOBS, PRESETS, SAMPLE_RATE, WAVES, clampParams, decodeParams, defaultParams, encodeParams, generate, mutate, seededRandom, synthesize, type PresetId, type SfxParams, type Wave } from "./sfxr";

const ICONS: Record<PresetId, ComponentType<{ className?: string; strokeWidth?: number }>> = {
  pickup: Coins, laser: Zap, explosion: Bomb, powerup: ArrowBigUp, hit: HeartCrack, jump: Sparkles, blip: MousePointerClick, random: Dices,
};
const TONES: Record<PresetId, string> = {
  pickup: "bg-pop-butter", laser: "bg-pop-pink", explosion: "bg-pop-carrot", powerup: "bg-pop-mint", hit: "bg-pop-pink", jump: "bg-pop-lavender", blip: "bg-pop-mint", random: "bg-pop-butter",
};
const HISTORY_LIMIT = 50;

interface Sound { id: string; name: string; params: SfxParams; seed: number }
interface Output { normalize: boolean; sampleRate: 44100 | 22050 | 11025; bitDepth: 8 | 16 }

const newSeed = () => crypto.getRandomValues(new Uint32Array(1))[0];

/** The exact samples that are previewed and exported. */
function render(sound: Sound, output: Output): Float32Array {
  const samples = synthesize(sound.params, seededRandom(sound.seed));
  if (output.normalize) {
    const loudest = peak([samples]);
    if (loudest > 0) applyGain([samples], dbToGain(-1) / loudest);
  }
  return downsample(samples, SAMPLE_RATE / output.sampleRate);
}

export default function SfxGenerator() {
  const [history, setHistory] = useState<Sound[]>([]);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [output, setOutput] = useState<Output>({ normalize: true, sampleRate: 44100, bitDepth: 16 });
  const [playOnChange, setPlayOnChange] = useState(true);
  const [error, setError] = useState("");
  const [packing, setPacking] = useState("");
  const [copied, setCopied] = useState(false);
  const counter = useRef(0);
  const player = useAudioPlayer();
  const ogg = useOggEncoder();

  const current = history.find((sound) => sound.id === currentId) ?? null;
  const samples = useMemo(() => (current ? render(current, output) : null), [current, output]);

  const playSamples = useCallback((data: Float32Array | null) => { if (data?.length) player.play([data], output.sampleRate); }, [player, output.sampleRate]);

  const add = useCallback((label: string, params: SfxParams, play = true) => {
    counter.current++;
    const sound: Sound = { id: crypto.randomUUID(), name: `${label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}_${counter.current}`, params, seed: newSeed() };
    setHistory((list) => [sound, ...list].slice(0, HISTORY_LIMIT));
    setCurrentId(sound.id);
    setError("");
    if (play) playSamples(render(sound, output));
  }, [output, playSamples]);

  // Open a shared sound from the link (#sfx=...); browsers need a click before it can play.
  useEffect(() => {
    const hash = new URLSearchParams(window.location.hash.slice(1));
    const shared = hash.get("sfx") && decodeParams(hash.get("sfx")!);
    if (shared) {
      const sound: Sound = { id: crypto.randomUUID(), name: "shared_sound", params: shared, seed: Number(hash.get("seed")) >>> 0 || 1 };
      setHistory([sound]); setCurrentId(sound.id);
    } else {
      add("Coin", generate("pickup", seededRandom(newSeed())), false);
    }
    // Runs once on load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Slider edits replay the sound once the hand pauses, like sfxr.
  const replay = useRef<ReturnType<typeof setTimeout> | null>(null);
  const edit = (patch: Partial<SfxParams>) => {
    if (!current) return;
    const next = { ...current, params: clampParams({ ...current.params, ...patch }) };
    setHistory((list) => list.map((sound) => (sound.id === current.id ? next : sound)));
    if (playOnChange) {
      if (replay.current) clearTimeout(replay.current);
      replay.current = setTimeout(() => playSamples(render(next, output)), 220);
    }
  };
  useEffect(() => () => { if (replay.current) clearTimeout(replay.current); }, []);

  const play = useCallback(() => playSamples(samples), [playSamples, samples]);
  useToolShortcuts(play, player.stop, player.playing);

  const fileName = (sound: Sound) => sound.name.replace(/[^\w.-]+/g, "_") || "sound";
  const wavFor = (sound: Sound) => new Blob([encodeWav({ channels: [render(sound, output)], sampleRate: output.sampleRate, bitDepth: output.bitDepth }) as Uint8Array<ArrayBuffer>], { type: "audio/wav" });

  const download = async (format: "wav" | "ogg") => {
    if (!current) return;
    setError("");
    try {
      const wav = wavFor(current);
      if (format === "wav") downloadBlob(wav, `${fileName(current)}.wav`);
      else downloadBlob(await ogg.encode(wav, fileName(current)), `${fileName(current)}.ogg`);
    } catch (problem) {
      if (problem instanceof DOMException && problem.name === "AbortError") return;
      setError(problem instanceof Error ? problem.message : "The sound could not be exported.");
    }
  };

  const downloadPack = async (format: "wav" | "ogg") => {
    if (!history.length) return;
    setError("");
    try {
      const files = [];
      for (const [index, sound] of history.entries()) {
        setPacking(`${format === "ogg" ? "Encoding" : "Rendering"} ${index + 1} of ${history.length}`);
        const wav = wavFor(sound);
        files.push({ name: `${fileName(sound)}.${format}`, blob: format === "wav" ? wav : await ogg.encode(wav, fileName(sound)) });
      }
      setPacking("Zipping");
      downloadBlob(await createZip(files), `sound-pack-${format}.zip`);
    } catch (problem) {
      if (!(problem instanceof DOMException && problem.name === "AbortError")) setError(problem instanceof Error ? problem.message : "The pack could not be created.");
    } finally { setPacking(""); }
  };

  const copyLink = () => {
    if (!current) return;
    const url = `${window.location.origin}${window.location.pathname}#sfx=${encodeParams(current.params)}&seed=${current.seed}`;
    void navigator.clipboard?.writeText(url).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }).catch(() => setError("Copying is blocked in this browser. The link is in the address bar instead."));
    window.history.replaceState(null, "", url);
  };

  const busy = ogg.busy || !!packing;

  return (
    <div className="grid gap-4">
      <section aria-label="Sound presets" className="panel bg-tone-butter p-4 sm:p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="display text-[22px]">Pick a sound</h2>
          <p className="text-xs text-muted-foreground">Every click makes a new variation.</p>
        </div>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-8">
          {PRESETS.map((preset) => {
            const Icon = ICONS[preset.id];
            return (
              <button key={preset.id} type="button" disabled={busy} onClick={() => add(preset.label, generate(preset.id, seededRandom(newSeed())))} className="group flex flex-col items-center gap-1.5 rounded-2xl border-2 border-line bg-surface-elevated px-2 py-3 font-display text-sm font-bold shadow-pop transition-transform hover:-translate-y-0.5 active:translate-x-[2px] active:translate-y-[2px] active:shadow-none disabled:opacity-50">
                <span className={cn("flex h-10 w-10 items-center justify-center rounded-xl border-2 border-pop-ink text-pop-ink transition-transform group-hover:-rotate-6", TONES[preset.id])}><Icon className="h-5 w-5" strokeWidth={2.2} /></span>
                {preset.label}
              </button>
            );
          })}
        </div>
      </section>

      {current && samples && (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.25fr)_minmax(320px,1fr)]">
          <div className="grid gap-4">
            <Panel title="Waveform" actions={<span className="text-xs text-muted-foreground tabular-nums">{(samples.length / output.sampleRate).toFixed(2)} s · {output.sampleRate / 1000} kHz</span>}>
              <WaveView samples={samples} seconds={samples.length / output.sampleRate} />
              <div className="mt-4 flex flex-wrap gap-2">
                <button type="button" className={buttonClass("primary", "md")} onClick={() => (player.playing ? player.stop() : play())}>
                  {player.playing ? <><Square className="h-4 w-4" aria-hidden />Stop</> : <><Play className="h-4 w-4" aria-hidden />Play</>}
                </button>
                <button type="button" className={buttonClass("secondary", "md")} disabled={busy} onClick={() => add(`${current.name.replace(/_\d+$/, "")}`, mutate(current.params, seededRandom(newSeed())))}>
                  <Wand2 className="h-4 w-4" aria-hidden />Mutate
                </button>
                <button type="button" className={buttonClass("ghost", "md")} onClick={copyLink}>
                  {copied ? <Check className="h-4 w-4" aria-hidden /> : <Link className="h-4 w-4" aria-hidden />}{copied ? "Link copied" : "Copy link"}
                </button>
              </div>
              <p className="mt-2 text-xs text-muted-foreground">⌘ / Ctrl + Enter plays · Esc stops</p>
            </Panel>

            <Panel title="Shape the sound" actions={<label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground"><input type="checkbox" checked={playOnChange} onChange={(event) => setPlayOnChange(event.target.checked)} />Play on change</label>}>
              <div className="grid gap-5">
                <div className="grid gap-1.5">
                  <p className="text-[13px] font-medium text-foreground/85">Wave</p>
                  <PresetPicker size="sm" label="Waveform" value={current.params.wave} onChange={(wave) => wave !== null && edit({ wave: wave as Wave })} options={WAVES.map((wave) => ({ value: wave.value, label: wave.label }))} />
                </div>
                <div className="grid gap-5 sm:grid-cols-2">
                  {KNOBS.map((group) => (
                    <fieldset key={group.group} className="grid content-start gap-2.5 rounded-2xl border-2 border-dashed border-border p-3.5">
                      <legend className="px-1 font-display text-[13px] font-bold">{group.group}</legend>
                      {group.items.map((item) => <Knob key={item.key} label={item.label} signed={!!item.signed} value={current.params[item.key]} onChange={(value) => edit({ [item.key]: value })} />)}
                    </fieldset>
                  ))}
                  {!output.normalize && (
                    <fieldset className="grid content-start gap-2.5 rounded-2xl border-2 border-dashed border-border p-3.5">
                      <legend className="px-1 font-display text-[13px] font-bold">Volume</legend>
                      <Knob label="Master volume" signed={false} value={current.params.volume} onChange={(volume) => edit({ volume })} />
                    </fieldset>
                  )}
                </div>
                <button type="button" className="justify-self-start text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground" onClick={() => edit(defaultParams())}>Reset all knobs</button>
              </div>
            </Panel>
          </div>

          <div className="grid gap-4 lg:sticky lg:top-24">
            <Panel title="Export">
              <div className="grid gap-4">
                <div className="grid gap-1.5">
                  <label htmlFor="sfx-name" className="text-[13px] font-medium text-foreground/85">File name</label>
                  <input id="sfx-name" className="h-10 w-full rounded-xl border-2 border-border bg-background px-3 text-sm focus-visible:border-line focus-visible:outline-none" value={current.name} maxLength={60} onChange={(event) => { const name = event.target.value; setHistory((list) => list.map((sound) => (sound.id === current.id ? { ...sound, name } : sound))); }} />
                </div>
                <SwitchField label="Normalize loudness" hint="Peaks at −1 dB. Classic sfxr output is much quieter." checked={output.normalize} onChange={(normalize) => setOutput({ ...output, normalize })} />
                <div className="grid grid-cols-2 gap-3">
                  <SelectField label="Sample rate" value={output.sampleRate} onChange={(sampleRate) => setOutput({ ...output, sampleRate })} options={[{ value: 44100, label: "44.1 kHz" }, { value: 22050, label: "22 kHz (retro)" }, { value: 11025, label: "11 kHz (crunchy)" }]} />
                  <SelectField label="WAV bit depth" value={output.bitDepth} onChange={(bitDepth) => setOutput({ ...output, bitDepth })} options={[{ value: 16, label: "16-bit" }, { value: 8, label: "8-bit" }]} />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button type="button" className={buttonClass("primary", "md")} disabled={busy} onClick={() => void download("wav")}><Download className="h-4 w-4" aria-hidden />WAV</button>
                  <button type="button" className={buttonClass("primary", "md")} disabled={busy} onClick={() => void download("ogg")}><Download className="h-4 w-4" aria-hidden />OGG</button>
                </div>
                {(ogg.phase || packing) && <p role="status" className="text-xs text-muted-foreground">{packing || ogg.phase}… <button type="button" className="underline underline-offset-4" onClick={ogg.cancel}>Cancel</button></p>}
                <p className="text-xs leading-relaxed text-muted-foreground">OGG export is free and local. The first one loads the audio engine (about 30 MB) once.</p>
              </div>
            </Panel>

            <Panel title={`Sound pack · ${history.length}`} actions={<span className="text-xs text-muted-foreground">This session</span>}>
              <ul className="-mx-1 max-h-[300px] divide-y-2 divide-dashed divide-border overflow-y-auto">
                {history.map((sound) => (
                  <li key={sound.id} className={cn("flex items-center gap-2 rounded-xl px-1 py-1.5", sound.id === current.id && "bg-tone-carrot")}>
                    <button type="button" className={buttonClass("ghost", "sm", "min-w-0 flex-1 justify-start")} onClick={() => { setCurrentId(sound.id); playSamples(render(sound, output)); }}>
                      <AudioWaveform className="h-4 w-4 shrink-0" aria-hidden /><span className="truncate">{sound.name}</span>
                    </button>
                    <button type="button" className={buttonClass("ghost", "sm")} aria-label={`Remove ${sound.name}`} onClick={() => { setHistory((list) => list.filter((item) => item.id !== sound.id)); if (sound.id === current.id) setCurrentId(history.find((item) => item.id !== sound.id)?.id ?? null); }}>
                      <Trash2 className="h-4 w-4" aria-hidden />
                    </button>
                  </li>
                ))}
              </ul>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button type="button" className={buttonClass("secondary", "sm")} disabled={busy || !history.length} onClick={() => void downloadPack("wav")}><Package className="h-4 w-4" aria-hidden />Pack as WAV</button>
                <button type="button" className={buttonClass("secondary", "sm")} disabled={busy || !history.length} onClick={() => void downloadPack("ogg")}><Package className="h-4 w-4" aria-hidden />Pack as OGG</button>
              </div>
              <p className="mt-2 text-xs text-muted-foreground">Sounds stay until you leave the page. {history.length >= HISTORY_LIMIT ? `The pack keeps the newest ${HISTORY_LIMIT}.` : ""}</p>
            </Panel>
          </div>
        </div>
      )}

      {error && <ErrorNote>{error}</ErrorNote>}
      {current && samples && <p className="text-xs text-muted-foreground">Current WAV: {formatBytes(samples.length * (output.bitDepth / 8) + 44)} · Sound model based on sfxr by Tomas Pettersson.</p>}
    </div>
  );
}

function Knob({ label, value, signed, onChange }: { label: string; value: number; signed: boolean; onChange: (value: number) => void }) {
  const id = useId();
  return (
    <div className="grid gap-1">
      <div className="flex justify-between gap-2 text-xs">
        <label htmlFor={id} className="font-medium text-foreground/85">{label}</label>
        <span className="tabular-nums text-muted-foreground">{value.toFixed(2)}</span>
      </div>
      <input id={id} type="range" min={signed ? -1 : 0} max={1} step={0.005} value={value} onChange={(event) => onChange(Number(event.target.value))} className="w-full cursor-pointer" />
    </div>
  );
}

function WaveView({ samples, seconds }: { samples: Float32Array; seconds: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const theme = useThemeVersion();
  const width = useElementWidth(canvas);
  useEffect(() => {
    const element = canvas.current;
    const ctx = element?.getContext("2d");
    if (!element || !ctx || !width) return;
    const ratio = window.devicePixelRatio || 1;
    const height = element.clientHeight;
    element.width = Math.round(width * ratio); element.height = Math.round(height * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = token(element, "--border");
    ctx.fillRect(0, height / 2, width, 1);
    drawWave(ctx, [samples], computePeaks([samples], 64), 0, samples.length, width, height, token(element, "--accent"));
  }, [samples, theme, width]);
  return <canvas ref={canvas} className="h-36 w-full rounded-xl border-2 border-border bg-background" role="img" aria-label={`Waveform, ${seconds.toFixed(2)} seconds`} />;
}
