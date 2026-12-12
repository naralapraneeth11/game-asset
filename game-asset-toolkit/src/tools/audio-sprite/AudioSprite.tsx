"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AudioLines, Check, Copy, LoaderCircle, Music2, Play, Repeat, Square, Trash2, X } from "lucide-react";
import { DropZone } from "@/components/tool/DropZone";
import { PresetPicker } from "@/components/tool/PresetPicker";
import { ResultList } from "@/components/tool/ResultList";
import { buttonClass } from "@/components/tool/buttons";
import { cn } from "@/lib/utils";
import { createZip, downloadBlob } from "@/tools/local-files/download";
import { encodeWav } from "@/tools/audio-kit/wav";
import { useAudioPlayer } from "@/tools/audio-kit/player";
import { AudioWorkerClient } from "@/tools/game-audio/engine/client";
import { DEFAULT_SETTINGS } from "@/tools/game-audio/types";
import { LEVEL_DEFAULTS, level } from "@/tools/game-audio/loudness";
import { ErrorNote, JobProgressBar, NumberField, Panel, SelectField, ShortcutHint, SwitchField, inputClass, useToolShortcuts } from "@/tools/game-kit/ui";
import type { JobProgress } from "@/tools/game-kit/job";
import { SPRITE_DEFAULTS, SPRITE_LIMITS, howlerJson, layoutSprite, measureLag, phaserJson, pixiJson, snippets, spriteKeys, toChannels, type SpriteEntry, type SpriteOptions } from "./sprite";

const ACCEPT = "audio/*,.wav,.wave,.mp3,.ogg,.oga,.opus,.aac,.m4a,.flac,.aiff,.aif";
type Format = "ogg" | "mp3";
interface Sound { id: string; file: File; key: string; loop: boolean; status: "decoding" | "ready" | "error"; channels?: Float32Array[]; rate?: number; error?: string }
interface Check { format: Format; worst: number | null; worstKey: string; unplaced: number; lags: Record<string, number | null> }
interface Built { name: string; files: { name: string; blob: Blob; label: string }[]; entries: SpriteEntry[]; seconds: number; checks: Check[]; buffer: AudioBuffer | null; code: ReturnType<typeof snippets> }

const seconds = (value: number) => (value < 1 ? `${Math.round(value * 1000)} ms` : value < 60 ? `${value.toFixed(2)} s` : `${Math.floor(value / 60)}:${Math.round(value % 60).toString().padStart(2, "0")}`);
const pause = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Decodes in the browser at the sprite's rate; falls back to the FFmpeg engine for formats the browser can't read. */
async function decodeSound(file: File, rate: number, engine: () => AudioWorkerClient): Promise<Float32Array[]> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    const buffer = await new OfflineAudioContext(1, 1, rate).decodeAudioData(bytes.buffer.slice(0));
    return Array.from({ length: buffer.numberOfChannels }, (_, index) => buffer.getChannelData(index).slice());
  } catch {
    return engine().decode(file, rate, 2);
  }
}

export default function AudioSprite() {
  const [sounds, setSounds] = useState<Sound[]>([]);
  const soundsRef = useRef<Sound[]>([]);
  const [options, setOptions] = useState<SpriteOptions>(SPRITE_DEFAULTS);
  const [match, setMatch] = useState({ enabled: false, target: -16 });
  const [formats, setFormats] = useState<Record<Format, boolean>>({ ogg: true, mp3: true });
  const [quality, setQuality] = useState(5);
  const [name, setName] = useState("sprite");
  const [progress, setProgress] = useState<JobProgress | null>(null);
  const [built, setBuilt] = useState<Built | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [zipping, setZipping] = useState(false);
  const [codeTab, setCodeTab] = useState<keyof Built["code"]>("howler");
  const [copied, setCopied] = useState(false);
  const [playing, setPlaying] = useState<string | null>(null);
  const client = useRef<AudioWorkerClient | null>(null);
  const run = useRef(0);
  const player = useAudioPlayer();
  const engine = () => (client.current ??= new AudioWorkerClient());

  const replace = useCallback((next: Sound[]) => { soundsRef.current = next; setSounds(next); }, []);
  const patch = useCallback((id: string, values: Partial<Sound>) => replace(soundsRef.current.map((sound) => (sound.id === id ? { ...sound, ...values } : sound))), [replace]);
  useEffect(() => () => { client.current?.cancel(); }, []);
  useEffect(() => { if (!player.playing) setPlaying(null); }, [player.playing]);

  // One decode at a time, in order: new sounds, then every sound again when the sample rate changes.
  const decoding = useRef(false);
  const rateRef = useRef(options.sampleRate);
  rateRef.current = options.sampleRate;
  const decodeQueue = useCallback(async () => {
    if (decoding.current) return;
    decoding.current = true;
    try {
      for (;;) {
        const rate = rateRef.current;
        const sound = soundsRef.current.find((entry) => entry.status === "decoding" || (entry.status === "ready" && entry.rate !== rate));
        if (!sound) break;
        try {
          const channels = await decodeSound(sound.file, rate, () => (client.current ??= new AudioWorkerClient()));
          if (!channels[0]?.length) throw new Error("This file has no audio.");
          patch(sound.id, { status: "ready", channels, rate, error: undefined });
        } catch (cause) {
          patch(sound.id, { status: "error", error: cause instanceof Error ? cause.message : "This file couldn't be decoded." });
        }
      }
    } finally { decoding.current = false; }
  }, [patch]);
  useEffect(() => { void decodeQueue(); }, [options.sampleRate, decodeQueue]);

  const add = (files: File[]) => {
    const audio = files.filter((file) => file.type.startsWith("audio/") || /\.(wav|wave|mp3|ogg|oga|opus|aac|m4a|flac|aiff?)$/i.test(file.name));
    const skipped = files.length - audio.length;
    const room = SPRITE_LIMITS.sounds - soundsRef.current.length;
    const taken = audio.slice(0, Math.max(0, room));
    const keys = spriteKeys([...soundsRef.current.map((sound) => sound.key), ...taken.map((file) => file.name)]).slice(soundsRef.current.length);
    replace([...soundsRef.current, ...taken.map((file, index) => ({ id: crypto.randomUUID(), file, key: keys[index], loop: false, status: "decoding" as const }))]);
    void decodeQueue();
    setBuilt(null);
    setError([skipped ? `${skipped} file${skipped === 1 ? " isn't" : "s aren't"} audio and ${skipped === 1 ? "was" : "were"} skipped.` : "", audio.length > taken.length ? `A sprite holds up to ${SPRITE_LIMITS.sounds} sounds.` : ""].filter(Boolean).join(" "));
  };

  const setKey = (id: string, key: string) => { patch(id, { key: key.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 64) }); setBuilt(null); };
  const remove = (id: string) => { player.stop(); replace(soundsRef.current.filter((sound) => sound.id !== id)); setBuilt(null); };
  const clear = () => { player.stop(); replace([]); setBuilt(null); setError(""); };

  const listen = (id: string, play: () => void) => {
    if (playing === id) { player.stop(); setPlaying(null); return; }
    play(); setPlaying(id);
  };

  const ready = sounds.filter((sound) => sound.status === "ready" && sound.channels && sound.rate === options.sampleRate);
  const keys = sounds.map((sound) => sound.key);
  const duplicate = keys.find((key, index) => !key || keys.indexOf(key) !== index);
  const total = sounds.reduce((sum, sound) => sum + (sound.channels && sound.rate ? sound.channels[0].length / sound.rate : 0) + options.gap, 0);
  const anyFormat = formats.ogg || formats.mp3;
  const safeName = name.replace(/[^A-Za-z0-9_-]/g, "_").replace(/^_+|_+$/g, "") || "sprite";
  const canBuild = ready.length > 0 && ready.length === sounds.length && !duplicate && anyFormat && !progress && total <= SPRITE_LIMITS.seconds && (!match.enabled || (match.target >= -40 && match.target <= -6));

  const build = useCallback(async () => {
    if (!canBuild) return;
    const id = ++run.current;
    player.stop(); setError(""); setNotice(""); setBuilt(null);
    const step = (value: number, label: string) => { if (run.current === id) setProgress({ value, label }); };
    try {
      step(0.02, "Laying out the sprite");
      const list = soundsRef.current.filter((sound) => sound.channels);
      const prepared = [];
      for (const [index, sound] of list.entries()) {
        let channels = toChannels(sound.channels!, options.channels);
        if (match.enabled) {
          step(0.02 + (index / list.length) * 0.2, `Matching volume: ${sound.key}`);
          channels = level(channels, options.sampleRate, { ...LEVEL_DEFAULTS, enabled: true, measure: sound.loop ? "whole" : "moment", target: match.target }).channels;
          await pause();
        }
        prepared.push({ key: sound.key, channels, loop: sound.loop });
      }
      const layout = layoutSprite(prepared, options);
      if (run.current !== id) return;
      const wav = new File([encodeWav({ channels: layout.channels, sampleRate: options.sampleRate, bitDepth: 16 }) as Uint8Array<ArrayBuffer>], `${safeName}.wav`, { type: "audio/wav" });
      const chosen = (["ogg", "mp3"] as const).filter((format) => formats[format]);
      const files: Built["files"] = [];
      for (const [index, format] of chosen.entries()) {
        const base = 0.25 + (index / chosen.length) * 0.55;
        const result = await engine().convert(wav, { ...DEFAULT_SETTINGS, quality, format }, (phase, value) => step(base + (value ?? 0) * (0.55 / chosen.length), `${format.toUpperCase()}: ${phase}`));
        if (run.current !== id) return;
        files.push({ name: `${safeName}.${format}`, blob: result.blob, label: format === "ogg" ? "Ogg Vorbis" : "MP3" });
      }
      // Decode each result and find where every sound really starts.
      step(0.85, "Checking every sound’s timing");
      const checks: Check[] = [];
      let buffer: AudioBuffer | null = null;
      const reach = Math.round(options.sampleRate * 0.03);
      for (const file of files) {
        const format = file.name.endsWith(".mp3") ? "mp3" : "ogg";
        try {
          const decoded = await new OfflineAudioContext(1, 1, options.sampleRate).decodeAudioData(await file.blob.arrayBuffer());
          buffer ??= decoded;
          const mono = toChannels(Array.from({ length: decoded.numberOfChannels }, (_, c) => decoded.getChannelData(c)), 1)[0];
          const source = toChannels(layout.channels, 1)[0];
          let worst: number | null = null, worstKey = "", unplaced = 0;
          const lags: Record<string, number | null> = {};
          for (const entry of layout.entries) {
            const lag = measureLag(source.subarray(entry.startFrame, entry.startFrame + entry.frames), mono, entry.startFrame, reach);
            lags[entry.key] = lag === null ? null : (lag / options.sampleRate) * 1000;
            if (lag === null) { unplaced++; continue; }
            const ms = (Math.abs(lag) / options.sampleRate) * 1000;
            if (worst === null || ms > worst) { worst = ms; worstKey = entry.key; }
          }
          checks.push({ format, worst, worstKey, unplaced, lags });
        } catch { checks.push({ format, worst: null, worstKey: "", unplaced: layout.entries.length, lags: {} }); }
        await pause();
      }
      const audio = files.map((file) => file.name);
      const json = (value: unknown) => new Blob([`${JSON.stringify(value, null, 2)}\n`], { type: "application/json" });
      files.push(
        { name: `${safeName}.howler.json`, blob: json(howlerJson(audio, layout.entries)), label: "Howler.js map" },
        { name: `${safeName}.phaser.json`, blob: json(phaserJson(audio, layout.entries)), label: "Phaser 3 audio sprite" },
        { name: `${safeName}.pixi.json`, blob: json(pixiJson(layout.entries)), label: "PixiJS Sound sprites" },
      );
      if (run.current !== id) return;
      setBuilt({ name: safeName, files, entries: layout.entries, seconds: layout.seconds, checks, buffer, code: snippets(safeName, audio, layout.entries[0].key) });
      setNotice(`Sprite built: ${layout.entries.length} sounds, ${seconds(layout.seconds)}.`);
    } catch (cause) {
      if (run.current === id && !(cause instanceof DOMException && cause.name === "AbortError")) setError(cause instanceof Error ? cause.message : "The sprite couldn't be built.");
    } finally { if (run.current === id) setProgress(null); }
  }, [canBuild, formats, match, options, player, quality, safeName]);

  const cancel = useCallback(() => { if (!progress) return; run.current++; client.current?.cancel(); client.current = null; setProgress(null); setNotice("Build cancelled."); }, [progress]);
  useToolShortcuts(() => void build(), cancel, Boolean(progress));

  const downloadZip = async () => {
    if (!built) return;
    setZipping(true);
    try { downloadBlob(await createZip(built.files.map(({ name: file, blob }) => ({ name: file, blob }))), `${built.name}-audio-sprite.zip`); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "The ZIP couldn't be made."); }
    finally { setZipping(false); }
  };

  const copy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1500); }
    catch { setError("The browser blocked copying. Select the code and copy it by hand."); }
  };

  const locked = Boolean(progress);

  return (
    <div className="space-y-5">
      <DropZone accept={ACCEPT} title="Drop the sounds for one sprite" hint={sounds.length ? "Add more sounds · WAV, MP3, OGG, FLAC, M4A or AIFF" : `Up to ${SPRITE_LIMITS.sounds} sounds · WAV, MP3, OGG, FLAC, M4A or AIFF`} icon={<AudioLines className="h-6 w-6" aria-hidden />} compact={sounds.length > 0} disabled={locked} buttonLabel="Choose sounds" onFiles={add} />
      <div className="sr-only" role="status" aria-live="polite">{notice}</div>
      {error && <ErrorNote>{error}</ErrorNote>}

      {sounds.length > 0 && (
        <Panel title={`${sounds.length} sound${sounds.length === 1 ? "" : "s"} · about ${seconds(total)} with gaps`} actions={<button type="button" className={buttonClass("ghost", "sm")} disabled={locked} onClick={clear}><Trash2 className="h-3.5 w-3.5" aria-hidden />Clear</button>} bodyClassName="p-0 sm:p-0">
          <ul className="max-h-[26rem] divide-y-2 divide-dashed divide-border overflow-y-auto">
            {sounds.map((sound) => (
              <li key={sound.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5 sm:px-5">
                <button type="button" className={buttonClass("ghost", "sm")} disabled={sound.status !== "ready"} aria-label={`${playing === sound.id ? "Stop" : "Play"} ${sound.file.name}`} onClick={() => listen(sound.id, () => player.play(sound.channels!, sound.rate!))}>
                  {sound.status === "decoding" ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> : playing === sound.id ? <Square className="h-4 w-4" aria-hidden /> : <Play className="h-4 w-4" aria-hidden />}
                </button>
                <div className="grid min-w-0 flex-[1_1_12rem] gap-0.5">
                  <input className={cn(inputClass, "h-9 font-mono text-[13px]", (!sound.key || keys.indexOf(sound.key) !== keys.lastIndexOf(sound.key)) && "border-[var(--warning)]")} value={sound.key} disabled={locked} aria-label={`Name in the sprite for ${sound.file.name}`} onChange={(event) => setKey(sound.id, event.target.value)} />
                  <p className="truncate text-xs text-muted-foreground" title={sound.file.name}>{sound.file.name}{sound.channels && sound.rate ? ` · ${seconds(sound.channels[0].length / sound.rate)}` : ""}{sound.error ? "" : sound.status === "decoding" || sound.rate !== options.sampleRate ? " · decoding…" : ""}</p>
                  {sound.error && <p role="alert" className="text-xs text-warning">{sound.error}</p>}
                </div>
                <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground"><input type="checkbox" checked={sound.loop} disabled={locked} onChange={(event) => { patch(sound.id, { loop: event.target.checked }); setBuilt(null); }} className="accent-[var(--accent)]" /><Repeat className="h-3.5 w-3.5" aria-hidden />Loop</label>
                <button type="button" className={buttonClass("ghost", "sm")} disabled={locked} aria-label={`Remove ${sound.file.name}`} onClick={() => remove(sound.id)}><X className="h-4 w-4" aria-hidden /></button>
              </li>
            ))}
          </ul>
          {duplicate !== undefined && <p role="alert" className="border-t-2 border-dashed border-border px-4 py-2.5 text-xs text-warning sm:px-5">{duplicate ? `Two sounds are named “${duplicate}”. Each name must be unique.` : "Every sound needs a name."}</p>}
        </Panel>
      )}

      {sounds.length > 0 && (
        <fieldset disabled={locked} className="grid min-w-0 items-start gap-5 lg:grid-cols-2">
          <legend className="sr-only">Sprite settings</legend>
          <Panel title="Sprite">
            <div className="grid gap-4">
              <div className="grid gap-1">
                <div className="flex justify-between text-xs"><label htmlFor="gap" className="font-medium text-foreground/85">Silence between sounds</label><span className="tabular-nums text-muted-foreground">{options.gap.toFixed(2)} s</span></div>
                <input id="gap" type="range" min={0.1} max={2} step={0.05} value={options.gap} onChange={(event) => { setOptions((current) => ({ ...current, gap: Number(event.target.value) })); setBuilt(null); }} />
                <p className="text-xs text-muted-foreground">The gap keeps neighbours out if a browser starts a sound a few milliseconds early or late.</p>
              </div>
              <SwitchField label="Trim silence" hint="Cuts quiet lead-ins and tails (below −60 dB), keeping 5 ms. Loops are never trimmed." checked={options.trim} onChange={(trim) => { setOptions((current) => ({ ...current, trim })); setBuilt(null); }} />
              <div className="grid gap-4 sm:grid-cols-2">
                <SelectField label="Channels" value={options.channels} onChange={(channels) => { setOptions((current) => ({ ...current, channels })); setBuilt(null); }} options={[{ value: 1, label: "Mono (smaller)" }, { value: 2, label: "Stereo" }]} />
                <SelectField label="Sample rate" value={options.sampleRate} onChange={(sampleRate) => { setOptions((current) => ({ ...current, sampleRate })); setBuilt(null); }} options={[{ value: 44100, label: "44.1 kHz" }, { value: 48000, label: "48 kHz" }]} />
              </div>
              <SwitchField label="Match volume" hint="Brings every sound to one loudness first: effects by their loudest moment, loops by their whole length." checked={match.enabled} onChange={(enabled) => { setMatch((current) => ({ ...current, enabled })); setBuilt(null); }} />
              {match.enabled && <NumberField label="Target" suffix="LUFS" value={match.target} min={-40} max={-6} step={0.5} onChange={(target) => { setMatch((current) => ({ ...current, target })); setBuilt(null); }} hint="−16 suits most effects. Peaks stay under −1 dBTP." />}
            </div>
          </Panel>
          <Panel title="Output">
            <div className="grid gap-4">
              <div className="grid gap-1.5">
                <label htmlFor="sprite-name" className="text-[13px] font-medium text-foreground/85">File name</label>
                <input id="sprite-name" className={cn(inputClass, "font-mono")} value={name} onChange={(event) => { setName(event.target.value); setBuilt(null); }} />
              </div>
              <div className="grid gap-1.5">
                <p className="text-[13px] font-medium text-foreground/85">Formats</p>
                <div className="flex flex-wrap gap-4">
                  {(["ogg", "mp3"] as const).map((format) => <label key={format} className="flex cursor-pointer items-center gap-2 text-sm"><input type="checkbox" checked={formats[format]} onChange={(event) => { setFormats((current) => ({ ...current, [format]: event.target.checked })); setBuilt(null); }} className="accent-[var(--accent)]" />{format === "ogg" ? "OGG (Vorbis)" : "MP3"}</label>)}
                </div>
                <p className="text-xs text-muted-foreground">{anyFormat ? "Ship both: browsers take the first one they can play, and older Safari needs the MP3." : "Choose at least one format."}</p>
              </div>
              <div className="grid gap-1.5">
                <p className="text-[13px] font-medium text-foreground/85">Quality</p>
                <PresetPicker size="sm" label="Quality" value={quality} onChange={(value) => { if (value !== null) { setQuality(value); setBuilt(null); } }} options={[{ value: 2, label: "Compact" }, { value: 5, label: "Balanced" }, { value: 8, label: "High" }]} />
              </div>
              <div>
                <button type="button" className={buttonClass("primary", "lg", "w-full")} disabled={!canBuild} onClick={() => void build()}><AudioLines className="h-4 w-4" aria-hidden />Build sprite</button>
                <ShortcutHint action="build" />
                {total > SPRITE_LIMITS.seconds && <p role="alert" className="mt-2 text-xs text-warning">A sprite can be up to 10 minutes long. Remove some sounds or split them into two sprites.</p>}
                {ready.length < sounds.length && !sounds.some((sound) => sound.status === "error") && <p className="mt-2 text-xs text-muted-foreground">Decoding sounds…</p>}
                {sounds.some((sound) => sound.status === "error") && <p className="mt-2 text-xs text-warning">Remove the sounds that couldn’t be decoded to build the sprite.</p>}
              </div>
            </div>
          </Panel>
        </fieldset>
      )}

      {progress && <JobProgressBar progress={progress} onCancel={cancel} />}

      {built && (
        <>
          <ResultList title="Audio sprite ready" compare={false} onDownloadAll={() => void downloadZip()} downloadAllBusy={zipping}
            items={built.files.map((file) => ({ id: file.name, name: file.name, before: 0, after: file.blob.size, detail: file.label, onDownload: () => downloadBlob(file.blob, file.name) }))}
            footer={`${built.entries.length} sounds in ${seconds(built.seconds)}. The first sound starts at 0; each starts on a whole millisecond.`} />
          <div className="grid items-start gap-5 lg:grid-cols-2">
            <Panel title="Listen from the sprite">
              <div className="grid gap-3">
                <ul className="grid gap-1.5" aria-label="Timing check" data-lags={JSON.stringify(Object.fromEntries(built.checks.map((check) => [check.format, check.lags])))}>
                  {built.checks.map((check) => (
                    <li key={check.format} className={cn("flex items-start gap-2 text-xs", check.worst !== null && check.worst <= 5 && !check.unplaced ? "text-success" : "text-muted-foreground")}>
                      <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                      <span>{check.format.toUpperCase()}: {check.worst === null ? "this browser can’t decode it to check the timing." : `every sound starts within ${Math.max(0.1, check.worst).toFixed(1)} ms of its listed time in this browser.${check.unplaced ? ` ${check.unplaced} too quiet to check.` : ""}${check.worst > 5 ? " The gap between sounds absorbs that." : ""}`}</span>
                    </li>
                  ))}
                </ul>
                {built.buffer ? (
                  <ul className="max-h-80 divide-y-2 divide-dashed divide-border overflow-y-auto rounded-xl border-2 border-border">
                    {built.entries.map((entry) => (
                      <li key={entry.key} className="flex items-center gap-2 px-3 py-1.5">
                        <button type="button" className={buttonClass("ghost", "sm")} aria-label={`${playing === `sprite:${entry.key}` ? "Stop" : "Play"} ${entry.key} from the sprite`} onClick={() => listen(`sprite:${entry.key}`, () => player.play(built.buffer!, options.sampleRate, entry.loop ? { offset: entry.start, loop: { start: entry.start, end: entry.end } } : { offset: entry.start, duration: entry.end - entry.start }))}>
                          {playing === `sprite:${entry.key}` ? <Square className="h-3.5 w-3.5" aria-hidden /> : <Play className="h-3.5 w-3.5" aria-hidden />}
                        </button>
                        <span className="min-w-0 flex-1 truncate font-mono text-[13px]">{entry.key}{entry.loop && <Repeat className="ml-1.5 inline h-3 w-3 text-muted-foreground" aria-label="loops" />}</span>
                        <span className="text-xs tabular-nums text-muted-foreground">{entry.start.toFixed(3)}–{entry.end.toFixed(3)} s</span>
                      </li>
                    ))}
                  </ul>
                ) : <p className="text-xs text-muted-foreground">This browser can’t decode the result to play it here. The files are fine; try them in your game.</p>}
              </div>
            </Panel>
            <Panel title="Use it in your game" actions={<button type="button" className={buttonClass("ghost", "sm")} onClick={() => void copy(built.code[codeTab])}>{copied ? <Check className="h-3.5 w-3.5" aria-hidden /> : <Copy className="h-3.5 w-3.5" aria-hidden />}{copied ? "Copied" : "Copy"}</button>}>
              <div className="grid gap-3">
                <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Engine">
                  {([["howler", "Howler.js"], ["phaser", "Phaser 3"], ["pixi", "PixiJS"]] as const).map(([value, label]) => <button key={value} type="button" role="tab" aria-selected={codeTab === value} onClick={() => setCodeTab(value)} className={cn(buttonClass(codeTab === value ? "secondary" : "ghost", "sm"), codeTab === value && "border-line bg-accent-soft")}>{label}</button>)}
                </div>
                <pre className="overflow-x-auto rounded-xl border-2 border-border bg-muted p-3 font-mono text-[12px] leading-relaxed"><code>{built.code[codeTab]}</code></pre>
                <p className="text-xs text-muted-foreground"><Music2 className="mr-1 inline h-3.5 w-3.5" aria-hidden />Loops are marked in the Howler and Phaser maps. PixiJS sprites don’t carry a loop flag; pass <code className="font-mono">loop: true</code> when you play one.</p>
              </div>
            </Panel>
          </div>
        </>
      )}
    </div>
  );
}
