"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { AudioLines, Check, CircleAlert, LoaderCircle, Music2, Play, Square, Trash2, X } from "lucide-react";
import { DropZone } from "@/components/tool/DropZone";
import { AdvancedPanel } from "@/components/tool/AdvancedPanel";
import { PresetPicker } from "@/components/tool/PresetPicker";
import { ResultList } from "@/components/tool/ResultList";
import { buttonClass } from "@/components/tool/buttons";
import { formatBytes } from "@/lib/format";
import { cn } from "@/lib/utils";
import { downloadBlob } from "@/tools/local-files/download";
import { NumberField, Panel, SelectField, SwitchField } from "@/tools/game-kit/ui";
import { useGameAudio } from "./useGameAudio";
import { LEVEL_RANGE, LEVEL_TARGETS, loudnessOf, planLevel, type LevelMeasure, type LevelSettings, type Loudness } from "./loudness";
import type { AudioItem, AudioSettings } from "./types";

const minus = (value: number, digits = 1) => `${value < 0 ? "−" : ""}${Math.abs(value).toFixed(digits)}`;
const signed = (value: number) => `${value >= 0 ? "+" : "−"}${Math.abs(value).toFixed(1)}`;
const lu = (value: number) => (Number.isFinite(value) ? `${minus(value)} LUFS` : "silent");
const tp = (value: number) => (Number.isFinite(value) ? `${minus(value)} dBTP` : "no peaks");
const time = (seconds: number) => seconds < 1 ? `${Math.max(1, Math.round(seconds * 1000))} ms` : seconds < 60 ? `${seconds.toFixed(seconds < 10 ? 2 : 1)} s` : `${Math.floor(seconds / 60)}:${Math.floor(seconds % 60).toString().padStart(2, "0")}`;
const MEASURES = [
  { value: "moment" as const, label: "Sound effects", hint: "Loudest moment" },
  { value: "whole" as const, label: "Music & ambience", hint: "Whole sound" },
];
const measureName: Record<LevelMeasure, string> = { moment: "loudest moment", whole: "whole sound" };

/** One shared player, so starting a preview stops the last one. */
function usePreview() {
  const audio = useRef<HTMLAudioElement | null>(null);
  const url = useRef("");
  const [playing, setPlaying] = useState<string | null>(null);
  const [unsupported, setUnsupported] = useState(false);
  const stop = useCallback(() => {
    audio.current?.pause();
    if (url.current) URL.revokeObjectURL(url.current);
    url.current = "";
    setPlaying(null);
  }, []);
  useEffect(() => stop, [stop]);
  const toggle = (id: string, blob: Blob) => {
    if (playing === id) { stop(); return; }
    stop();
    const element = audio.current ??= new Audio();
    url.current = URL.createObjectURL(blob);
    element.src = url.current;
    element.onended = stop;
    setPlaying(id);
    element.play().catch(() => { stop(); setUnsupported(true); });
  };
  return { playing, unsupported, toggle, stop };
}

/** −60 … 0 LUFS as a percentage along the meter. */
const along = (value: number) => Math.min(100, Math.max(0, ((value + 60) / 60) * 100));

/** Where the sound sits now, where the target is, and what matching will do. */
function LoudnessLine({ item, level, previewKey }: { item: AudioItem; level: LevelSettings; previewKey: string }) {
  const done = item.result?.level;
  if (done) {
    const now = loudnessOf(done.after, done.measure);
    return <p className="mt-1 text-xs text-success">Now {lu(now)} {measureName[done.measure]} · peak {tp(done.after.truePeak)} · {signed(done.gain)} dB{done.limited > 0.05 ? `, peaks limited ${done.limited.toFixed(1)} dB` : ""}</p>;
  }
  if (item.loudness === undefined) return <p className="mt-1 text-xs text-muted-foreground">Measuring loudness…</p>;
  if (item.loudness === null) return <p className="mt-1 text-xs text-muted-foreground">{level.enabled ? "This browser can’t preview its loudness; it is measured during conversion." : "Loudness preview isn’t available for this file in this browser."}</p>;
  const loudness: Loudness = item.loudness;
  const measure = level.enabled ? level.measure : "moment";
  const current = loudnessOf(loudness, measure);
  // The dry run when there is one for these settings; otherwise the planner's estimate.
  const dry = item.preview && item.preview.key === previewKey ? item.preview.value : null;
  const plan = !level.enabled ? null : dry ? { gain: dry.gain, limit: dry.limited, short: Math.max(0, level.target - dry.reached), silent: !Number.isFinite(current) } : planLevel(loudness, level);
  const move = plan && !plan.silent ? `${signed(plan.gain)} dB${plan.limit > 0.05 ? `, limits peaks ${plan.limit.toFixed(1)} dB` : ""}${plan.short > 0.05 ? `, ends ${plan.short.toFixed(1)} dB under` : ""}` : "";
  const from = along(current), to = plan && !plan.silent ? along(current + plan.gain) : from;
  return <div className="mt-1.5">
    <p className="text-xs text-muted-foreground"><span className="tabular-nums text-foreground/85">{lu(current)}</span> {measureName[measure]} · peak <span className="tabular-nums">{tp(loudness.truePeak)}</span>{move && <> · <span className="font-medium text-foreground/85">{move}</span></>}</p>
    {Number.isFinite(current) && <div className="relative mt-2 h-1.5 max-w-md rounded-full bg-muted" aria-hidden>
      {to !== from && <span className="absolute inset-y-0 rounded-full bg-accent/45" style={{ left: `${Math.min(from, to)}%`, width: `${Math.abs(to - from)}%` }} />}
      <span className="absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-background bg-foreground/70" style={{ left: `${from}%` }} />
      {level.enabled && <span className="absolute -top-1 h-3.5 w-0.5 -translate-x-1/2 rounded-full bg-accent" style={{ left: `${along(level.target)}%` }} />}
    </div>}
  </div>;
}

export default function GameAudioConverter({ input = "wav" }: { input?: "wav" | "mp3" }) {
  const preview = usePreview();
  const tool = useGameAudio(input === "wav" ? { level: { enabled: true, measure: "moment", target: LEVEL_TARGETS.moment, ceiling: -1, peaks: "limit" } } : {});
  const id = useId();
  const locked = tool.busy || tool.zipBusy;
  const done = tool.items.filter((item) => item.result);
  const { settings } = tool;
  const level = settings.level;
  const update = <K extends keyof AudioSettings>(key: K, value: AudioSettings[K]) => tool.setSettings((current) => ({ ...current, [key]: value }));
  const setLevel = (patch: Partial<LevelSettings>) => tool.setSettings((current) => ({ ...current, level: { ...current.level, ...patch } }));
  const total = tool.items.reduce((sum, item) => sum + item.file.size, 0);
  const qualityLabel = settings.quality <= 2 ? "Compact" : settings.quality <= 6 ? "Balanced" : "High fidelity";
  const measured = tool.items.flatMap((item) => item.loudness ? [loudnessOf(item.loudness, level.enabled ? level.measure : "moment")] : []).filter(Number.isFinite);
  const spread = measured.length > 1 ? Math.max(...measured) - Math.min(...measured) : null;
  const levelInvalid = level.enabled && (!Number.isFinite(level.target) || level.target < LEVEL_RANGE.target.min || level.target > LEVEL_RANGE.target.max || !Number.isFinite(level.ceiling) || level.ceiling < LEVEL_RANGE.ceiling.min || level.ceiling > LEVEL_RANGE.ceiling.max);
  const convert = () => { if (!locked && !levelInvalid && tool.items.length) { preview.stop(); void tool.convertAll(); } };

  return <div className="space-y-5" onKeyDown={(event) => { if ((event.metaKey || event.ctrlKey) && event.key === "Enter") { event.preventDefault(); convert(); } }}>
    <DropZone
      accept="audio/*,.wav,.wave,.mp3,.ogg,.oga,.opus,.aac,.m4a,.flac,.aiff,.aif"
      title={input === "wav" ? "Drop WAV sound effects or music" : "Drop MP3 files to make game-ready OGG audio"}
      hint={tool.items.length ? "Add more audio · WAV, MP3, OGG, AAC, M4A, FLAC or AIFF" : "Up to 20 files at once · WAV, MP3, OGG, AAC, M4A, FLAC and AIFF"}
      icon={<AudioLines className="h-6 w-6" aria-hidden />}
      compact={tool.items.length > 0}
      disabled={locked}
      buttonLabel="Choose audio files"
      onFiles={tool.addFiles}
    />

    <div className="sr-only" role="status" aria-live="polite">{tool.notice}</div>
    {tool.error && <p role="alert" className="rounded-xl border-2 border-[var(--warning)] bg-card px-4 py-3 text-sm text-warning">{tool.error}</p>}

    {tool.items.length > 0 && <Panel
      title={`${tool.items.length} sound${tool.items.length === 1 ? "" : "s"} · ${formatBytes(total)}`}
      actions={<button type="button" className={buttonClass("ghost", "sm")} disabled={locked} onClick={() => { preview.stop(); tool.clear(); }}><Trash2 className="h-3.5 w-3.5" aria-hidden />Clear files</button>}
      bodyClassName="p-0 sm:p-0"
    >
      {spread !== null && <p className="border-b-2 border-dashed border-border px-4 py-2.5 text-xs text-muted-foreground sm:px-5">
        These sounds are <span className="font-medium text-foreground/85">{spread.toFixed(1)} dB apart</span> in loudness{level.enabled ? `. Matching brings each one to ${minus(level.target)} LUFS.` : "."}
      </p>}
      <ul className="max-h-[28rem] divide-y-2 divide-dashed divide-border overflow-y-auto">
        {tool.items.map((item) => <li key={item.id} className="px-4 py-3 sm:px-5">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground" aria-hidden>{item.status === "processing" ? <LoaderCircle className="h-4 w-4 animate-spin" /> : item.status === "done" ? <Check className="h-4 w-4 text-success" /> : item.status === "error" ? <CircleAlert className="h-4 w-4 text-warning" /> : <Music2 className="h-4 w-4" />}</span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium" title={item.file.name}>{item.file.name}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">{formatBytes(item.file.size)}{item.loudness ? ` · ${time(item.loudness.duration)}` : ""} · {item.phase}{item.status === "processing" && item.progress !== null ? ` · ${Math.round(item.progress * 100)}%` : ""}</p>
              <LoudnessLine item={item} level={level} previewKey={tool.previewKey} />
            </div>
            <button type="button" className={buttonClass("ghost", "sm")} aria-label={`Remove ${item.file.name}`} disabled={locked} onClick={() => { if (preview.playing === item.id) preview.stop(); tool.remove(item.id); }}><X className="h-4 w-4" aria-hidden /></button>
          </div>
          {item.status === "processing" && <progress aria-label={`Converting ${item.file.name}`} className="mt-3 h-1.5 w-full accent-primary" max={1} value={item.progress ?? undefined} />}
          {item.error && <p role="alert" className="mt-2 break-words text-sm text-warning">{item.error}</p>}
        </li>)}
      </ul>
    </Panel>}

    <fieldset disabled={locked} className="grid min-w-0 items-start gap-5 lg:grid-cols-2">
      <legend className="sr-only">OGG conversion settings</legend>
      <Panel title="Volume">
        <div className="grid gap-5">
          <SwitchField label="Match volume" hint="Turns each sound up or down to one loudness, so the whole batch plays evenly in your game." checked={level.enabled} disabled={locked} onChange={(enabled) => setLevel({ enabled })} />
          {level.enabled ? <>
            <PresetPicker label="Measure loudness for" options={MEASURES} value={level.measure} disabled={locked} onChange={(measure) => measure && setLevel({ measure, target: LEVEL_TARGETS[measure] })} />
            <div className="grid gap-4 sm:grid-cols-2">
              <NumberField label="Target" suffix="LUFS" value={level.target} min={LEVEL_RANGE.target.min} max={LEVEL_RANGE.target.max} step={0.5} disabled={locked} onChange={(target) => setLevel({ target })} hint={level.measure === "moment" ? "−16 suits most effects. Lower leaves more room in the mix." : "−18 is common for game music. −23 leaves console-style headroom."} />
              <NumberField label="Peak ceiling" suffix="dBTP" value={level.ceiling} min={LEVEL_RANGE.ceiling.min} max={LEVEL_RANGE.ceiling.max} step={0.1} disabled={locked} onChange={(ceiling) => setLevel({ ceiling })} hint="−1 leaves room for the encoder, which can raise peaks slightly." />
            </div>
            <SelectField label="When peaks would go over the ceiling" value={level.peaks} disabled={locked} onChange={(peaks) => setLevel({ peaks })} options={[{ value: "limit", label: "Limit just the peaks (stays on target)" }, { value: "lower", label: "Turn the sound down instead (no limiting)" }]} />
            {levelInvalid && <p role="alert" className="text-sm text-warning">Choose a target from {LEVEL_RANGE.target.min} to {LEVEL_RANGE.target.max} LUFS and a ceiling from {LEVEL_RANGE.ceiling.min} to {LEVEL_RANGE.ceiling.max} dBTP.</p>}
            <p className="text-xs leading-relaxed text-muted-foreground">Loudness is measured the way broadcast meters measure it (ITU-R BS.1770). <strong className="font-medium text-foreground/80">Sound effects</strong> uses each sound’s loudest 0.4 seconds, so short hits and long whooshes line up. <strong className="font-medium text-foreground/80">Music &amp; ambience</strong> averages the whole track. Every result is measured again after encoding.</p>
          </> : <div>
            <label htmlFor={`${id}-volume`} className="flex justify-between text-[13px] font-medium text-foreground/85"><span>Volume</span><span className="tabular-nums text-muted-foreground">{Math.round(settings.volume * 100)}%</span></label>
            <input id={`${id}-volume`} className="mt-3 w-full accent-primary" type="range" min={0} max={2} step={0.05} value={settings.volume} onChange={(event) => update("volume", Number(event.target.value))} />
            <p className="mt-2 text-xs text-muted-foreground">The same change for every file. Turn on Match volume to even out a batch instead.</p>
          </div>}
        </div>
      </Panel>

      <Panel title="OGG quality" actions={<span className="rounded-full border-2 border-border bg-muted px-2.5 py-0.5 text-xs font-medium">Variable bitrate</span>}>
        <div className="grid grid-cols-3 gap-2" role="group" aria-label="Quality presets">
          {[{ label: "Compact", quality: 2, detail: "Smallest files" }, { label: "Balanced", quality: 5, detail: "Most game audio" }, { label: "High fidelity", quality: 8, detail: "Music and detail" }].map((preset) => <button type="button" key={preset.label} aria-pressed={settings.quality === preset.quality} onClick={() => update("quality", preset.quality)} className={cn("rounded-xl border-2 p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", settings.quality === preset.quality ? "border-line bg-accent-soft" : "border-border bg-background hover:bg-muted")}>
            <span className="block text-[13px] font-semibold">{preset.label}</span><span className="mt-1 hidden text-xs text-muted-foreground sm:block">{preset.detail}</span>
          </button>)}
        </div>
        <label htmlFor={`${id}-quality-slider`} className="mt-5 flex justify-between gap-4 text-[13px] font-medium text-foreground/85"><span>Quality</span><span className="tabular-nums text-muted-foreground">{qualityLabel} · {settings.quality}/10</span></label>
        <input id={`${id}-quality-slider`} type="range" min={0} max={10} step={1} value={settings.quality} onChange={(event) => update("quality", Number(event.target.value))} className="mt-3 w-full accent-primary" aria-valuetext={`${settings.quality} out of 10, ${qualityLabel}`} />
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">Vorbis is lossy and sized by quality, not bitrate. Start from WAV or FLAC when you can: converting an MP3 can’t restore what it already lost.</p>
      </Panel>
    </fieldset>

    <AdvancedPanel title="Audio options" summary={`${settings.sampleRate ? `${settings.sampleRate / 1000} kHz` : "Original sample rate"} · ${settings.channels === 1 ? "Mono" : settings.channels === 2 ? "Stereo" : "Original channels"}`}>
      <fieldset disabled={locked} className="grid min-w-0 gap-4 sm:grid-cols-2">
        <legend className="sr-only">Sample rate, channels and trim</legend>
        <SelectField label="Sample rate" value={settings.sampleRate} onChange={(value) => update("sampleRate", value)} options={[{ value: 0, label: "Keep original" }, { value: 44100, label: "44.1 kHz" }, { value: 48000, label: "48 kHz" }]} />
        <SelectField label="Channels" value={settings.channels} onChange={(value) => update("channels", value)} options={[{ value: 0, label: "Keep original" }, { value: 1, label: "Mono" }, { value: 2, label: "Stereo" }]} hint="Mono halves the size of effects that don’t need stereo." />
        <NumberField label="Start time" suffix="seconds" value={settings.start} min={0} step={0.01} onChange={(value) => update("start", Number.isFinite(value) ? value : 0)} />
        <NumberField label="End time" suffix="seconds" value={settings.end} min={0} step={0.01} onChange={(value) => update("end", Number.isFinite(value) ? value : 0)} hint="0 keeps each file to its end. The same trim applies to every file." />
      </fieldset>
    </AdvancedPanel>

    <div className="flex flex-wrap items-center gap-3">
      {tool.busy ? <button type="button" className={buttonClass("secondary", "lg")} onClick={tool.cancel}><X className="h-4 w-4" aria-hidden />Cancel conversion</button> : <button type="button" className={buttonClass("primary", "lg")} disabled={!tool.items.length || tool.zipBusy || levelInvalid} onClick={convert}><AudioLines className="h-4 w-4" aria-hidden />{done.length ? "Convert again" : `Convert${tool.items.length > 1 ? ` ${tool.items.length} files` : ""} to OGG`}</button>}
      <p className="text-xs text-muted-foreground">{tool.busy ? "Keep this tab open while encoding." : "⌘ / Ctrl + Enter to convert"}</p>
    </div>
    {tool.notice && <p className="text-sm text-muted-foreground">{tool.notice}</p>}

    <ResultList
      title="OGG audio ready"
      compare={false}
      items={done.flatMap((item) => {
        const result = item.result;
        if (!result) return [];
        const listening = preview.playing === item.id;
        return [{
          id: item.id, name: result.name, before: item.file.size, after: result.blob.size,
          detail: `${time(result.info.duration)} · ${result.info.sampleRate / 1000} kHz · ${result.info.channels === 1 ? "mono" : result.info.channels === 2 ? "stereo" : `${result.info.channels} channels`}${result.level ? ` · ${lu(loudnessOf(result.level.after, result.level.measure))}, peak ${tp(result.level.after.truePeak)}` : ""}`,
          warnings: result.warnings,
          actions: <button type="button" className={buttonClass("ghost", "sm")} aria-pressed={listening} aria-label={`${listening ? "Stop" : "Play"} ${result.name}`} onClick={() => preview.toggle(item.id, result.blob)}>{listening ? <Square className="h-3.5 w-3.5" aria-hidden /> : <Play className="h-3.5 w-3.5" aria-hidden />}{listening ? "Stop" : "Play"}</button>,
          onDownload: () => downloadBlob(result.blob, result.name),
        }];
      })}
      onDownloadAll={() => void tool.downloadAll()}
      downloadAllBusy={tool.zipBusy || tool.busy}
      footer={preview.unsupported ? "This browser can’t play OGG, so previews are off. The files are fine: download them to listen in your game engine or audio player." : "Play each result to compare levels before you import. Results stay in memory until you leave this page; ZIP downloads are limited to 128 MiB."}
    />
    <p className="text-xs leading-relaxed text-muted-foreground">Processing stays in your browser. The first conversion downloads this site’s audio engine (about 30 MB, once), never your audio. Up to 20 files per batch; 256 MiB per source, 128 MiB per output and 10 minutes per sound when matching volume.</p>
  </div>;
}
