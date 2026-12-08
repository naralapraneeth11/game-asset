"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AudioLines, Maximize2, Play, Repeat, Scissors, Square, ZoomIn, ZoomOut } from "lucide-react";
import { DropZone } from "@/components/tool/DropZone";
import { PresetPicker } from "@/components/tool/PresetPicker";
import { ResultList } from "@/components/tool/ResultList";
import { buttonClass } from "@/components/tool/buttons";
import { formatBytes } from "@/lib/format";
import { useObjectUrl } from "@/lib/useObjectUrl";
import { downloadBlob } from "@/tools/local-files/download";
import { ErrorNote, FileBar, JobProgressBar, NumberField, Panel, SelectField, ShortcutHint, SwitchField, useToolShortcuts } from "@/tools/game-kit/ui";
import { useWorkerJob } from "@/tools/game-kit/useWorkerJob";
import { audibleRange, nearestZeroCrossing } from "@/tools/audio-kit/dsp";
import { useOggEncoder } from "@/tools/audio-kit/ogg";
import { useAudioPlayer } from "@/tools/audio-kit/player";
import { computePeaks } from "@/tools/audio-kit/waveform";
import { EDIT_DEFAULTS, TRIMMER_LIMITS, renderEdit, sniffSampleRate, type AudioEdit, type EditRequest, type EditResult } from "./edit";
import { WaveEditor, type Range } from "./WaveEditor";

const ACCEPT = "audio/*,.wav,.mp3,.ogg,.oga,.opus,.flac,.m4a,.aac,.webm";
const SILENCE_DB = -50;

interface Decoded { buffer: AudioBuffer; channels: Float32Array[]; sampleRate: number }
interface Output { blob: Blob; name: string; seconds: number; channels: number; sampleRate: number; loop: boolean; peakDb: number; warnings: string[] }

const clock = (seconds: number) => {
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${(seconds - minutes * 60).toFixed(3).padStart(6, "0")}`;
};

export default function AudioTrimmer() {
  const [file, setFile] = useState<File | null>(null);
  const [audio, setAudio] = useState<Decoded | null>(null);
  const [loadError, setLoadError] = useState("");
  const [selection, setSelection] = useState<Range>({ start: 0, end: 0 });
  const [view, setView] = useState<Range>({ start: 0, end: 0 });
  const [edit, setEditState] = useState(EDIT_DEFAULTS);
  const [snap, setSnap] = useState(true);
  const [loopPlayback, setLoopPlayback] = useState(false);
  const [format, setFormat] = useState<"wav" | "ogg">("wav");
  const [quality, setQuality] = useState(5);
  const [embedLoop, setEmbedLoop] = useState(true);
  const [output, setOutput] = useState<Output | null>(null);
  const [playhead, setPlayhead] = useState<number | null>(null);
  const playing = useRef<{ base: number } | null>(null);
  const player = useAudioPlayer();
  const ogg = useOggEncoder();
  const job = useWorkerJob<EditRequest, EditResult>(() => new Worker(new URL("./audio-edit.worker.ts", import.meta.url), { type: "module" }), "The audio worker stopped. Try a shorter selection.");
  const outputUrl = useObjectUrl(output?.blob);

  const setEdit = (patch: Partial<typeof EDIT_DEFAULTS>) => { setEditState((current) => ({ ...current, ...patch })); setOutput(null); };
  const peaks = useMemo(() => (audio ? computePeaks(audio.channels) : null), [audio]);
  const total = audio?.channels[0].length ?? 0;
  const rate = audio?.sampleRate ?? 48000;

  // Decode at the file's own sample rate when its header says what that is.
  useEffect(() => {
    if (!file) return;
    let cancelled = false;
    setLoadError(""); setAudio(null); setOutput(null); player.stop();
    (async () => {
      if (file.size > TRIMMER_LIMITS.bytes) throw new Error("Choose an audio file up to 256 MB.");
      const bytes = new Uint8Array(await file.arrayBuffer());
      const sniffed = sniffSampleRate(bytes.subarray(0, 65536));
      const sampleRate = sniffed && sniffed >= 8000 && sniffed <= 192000 ? sniffed : 48000;
      let buffer: AudioBuffer;
      try { buffer = await new OfflineAudioContext(1, 1, sampleRate).decodeAudioData(bytes.buffer); }
      catch { throw new Error("This browser cannot decode that file. Try WAV, MP3, OGG or FLAC, or convert it with the WAV to OGG tool first."); }
      if (buffer.duration > TRIMMER_LIMITS.seconds) throw new Error("Choose audio up to 30 minutes long.");
      if (buffer.numberOfChannels > TRIMMER_LIMITS.channels) throw new Error("Choose audio with up to 8 channels.");
      if (cancelled) return;
      const channels = Array.from({ length: buffer.numberOfChannels }, (_, index) => buffer.getChannelData(index));
      setAudio({ buffer, channels, sampleRate: buffer.sampleRate });
      setSelection({ start: 0, end: buffer.length });
      setView({ start: 0, end: buffer.length });
    })().catch((error: unknown) => { if (!cancelled) setLoadError(error instanceof Error ? error.message : "This audio could not be read."); });
    return () => { cancelled = true; };
    // The player is stable; this runs per file.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file]);

  // Follow playback with the playhead.
  const { playing: isPlaying, position } = player;
  useEffect(() => {
    if (!isPlaying) { setPlayhead(null); return; }
    let frame = 0;
    const tick = () => {
      const seconds = position();
      if (seconds !== null && playing.current) setPlayhead(playing.current.base + seconds * rate);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [isPlaying, position, rate]);

  const select = useCallback((range: Range, done: boolean) => {
    if (!audio) return;
    let next = range;
    if (done && snap) {
      const radius = Math.round(audio.sampleRate * 0.005);
      next = { start: nearestZeroCrossing(audio.channels, range.start, radius), end: nearestZeroCrossing(audio.channels, range.end, radius) };
      if (next.end - next.start < 2) next = range;
    }
    setSelection(next); setOutput(null);
  }, [audio, snap]);

  const fullEdit = (): AudioEdit => ({ ...edit, start: selection.start, end: selection.end });
  const crossfadeFrames = edit.loop ? Math.min(Math.round((edit.crossfadeMs * rate) / 1000), Math.floor((selection.end - selection.start) / 2)) : 0;

  const playSelection = () => {
    if (!audio) return;
    playing.current = { base: 0 };
    const start = selection.start / rate, end = selection.end / rate;
    player.play(audio.buffer, rate, loopPlayback ? { offset: start, loop: { start, end } } : { offset: start, duration: end - start });
  };
  const playResult = () => {
    if (!audio) return;
    try {
      const rendered = renderEdit(audio.channels, rate, fullEdit());
      playing.current = { base: selection.start };
      const length = rendered.channels[0].length / rate;
      player.play(rendered.channels, rate, edit.loop || loopPlayback ? { loop: { start: 0, end: length } } : {});
    } catch (error) { job.setError(error instanceof Error ? error.message : "The result could not be previewed."); }
  };

  const zoom = (factor: number) => {
    const span = Math.max(64, Math.min(total, Math.round((view.end - view.start) / factor)));
    const center = (selection.start + selection.end) / 2;
    const start = Math.max(0, Math.min(total - span, Math.round(center - span / 2)));
    setView({ start, end: start + span });
  };
  const fitSelection = () => {
    const margin = Math.round((selection.end - selection.start) * 0.05);
    setView({ start: Math.max(0, selection.start - margin), end: Math.min(total, selection.end + margin) });
  };

  const run = useCallback(async () => {
    if (!audio || !file || job.busy || ogg.busy) return;
    setOutput(null);
    const channels = audio.channels.map((channel) => channel.slice(selection.start, selection.end));
    const result = await job.run({ channels, sampleRate: rate, edit: { ...edit, start: 0, end: selection.end - selection.start }, embedLoop: embedLoop && format === "wav" }, "Preparing audio", channels.map((channel) => channel.buffer));
    if (!result) return;
    const base = `${file.name.replace(/\.[^.]+$/, "").replace(/[^\w.-]+/g, "_") || "audio"}-${result.loop ? "loop" : "trimmed"}`;
    let blob = result.wav;
    if (format === "ogg") {
      try { blob = await ogg.encode(result.wav, base, quality); }
      catch (error) { if (!(error instanceof DOMException && error.name === "AbortError")) job.setError(error instanceof Error ? error.message : "OGG export failed."); return; }
    }
    setOutput({ blob, name: `${base}.${format}`, seconds: result.frames / rate, channels: result.channelCount, sampleRate: rate, loop: result.loop, peakDb: result.peakDb, warnings: result.warnings });
  }, [audio, file, job, ogg, selection, rate, edit, embedLoop, format, quality]);
  useToolShortcuts(run, () => { job.cancel(); ogg.cancel(); player.stop(); }, job.busy || ogg.busy || player.playing);

  const busy = job.busy || ogg.busy;
  const seconds = (selection.end - selection.start) / rate;

  return (
    <div className="grid gap-4">
      <DropZone
        accept={ACCEPT}
        multiple={false}
        disabled={busy}
        compact={!!file}
        onFiles={(files) => setFile(files[0] ?? null)}
        title="Drop audio to trim or loop"
        hint={file ? "Drop another file to replace this one" : "WAV, MP3, OGG, FLAC or M4A · up to 30 minutes"}
        icon={<AudioLines aria-hidden />}
        buttonLabel="Choose audio"
        footer={<span className="text-muted-foreground">Cut, fade and make seamless loops for music and ambience. Nothing is uploaded.</span>}
      />

      {file && <FileBar name={file.name} busy={!audio && !loadError} onRemove={() => { player.stop(); job.cancel(); setFile(null); setAudio(null); setOutput(null); }} detail={`${formatBytes(file.size)}${audio ? ` · ${clock(audio.buffer.duration)} · ${audio.sampleRate / 1000} kHz · ${audio.channels.length === 1 ? "mono" : audio.channels.length === 2 ? "stereo" : `${audio.channels.length} channels`}` : loadError ? "" : " · Decoding…"}`} />}
      {loadError && <ErrorNote>{loadError}</ErrorNote>}

      {audio && peaks && (
        <>
          <Panel title="Selection" actions={<span className="text-xs tabular-nums text-muted-foreground">{clock(selection.start / rate)} – {clock(selection.end / rate)} · {seconds.toFixed(3)} s</span>}>
            <WaveEditor channels={audio.channels} peaks={peaks} selection={selection} onSelect={select} view={view} playhead={playhead} crossfade={crossfadeFrames} label={`Waveform with a selection from ${clock(selection.start / rate)} to ${clock(selection.end / rate)}`} />
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {player.playing
                ? <button type="button" className={buttonClass("primary", "sm")} onClick={player.stop}><Square className="h-4 w-4" aria-hidden />Stop</button>
                : <>
                  <button type="button" className={buttonClass("primary", "sm")} onClick={playSelection}><Play className="h-4 w-4" aria-hidden />Play selection</button>
                  <button type="button" className={buttonClass("secondary", "sm")} onClick={playResult}><Play className="h-4 w-4" aria-hidden />Play result</button>
                </>}
              <label className="ml-1 flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground"><input type="checkbox" checked={loopPlayback} onChange={(event) => setLoopPlayback(event.target.checked)} />Loop playback</label>
              <div className="ml-auto flex gap-1">
                <button type="button" className={buttonClass("ghost", "sm")} aria-label="Zoom in" onClick={() => zoom(2)}><ZoomIn className="h-4 w-4" aria-hidden /></button>
                <button type="button" className={buttonClass("ghost", "sm")} aria-label="Zoom out" onClick={() => zoom(0.5)}><ZoomOut className="h-4 w-4" aria-hidden /></button>
                <button type="button" className={buttonClass("ghost", "sm")} onClick={fitSelection}>Fit selection</button>
                <button type="button" className={buttonClass("ghost", "sm")} aria-label="Show the whole file" onClick={() => setView({ start: 0, end: total })}><Maximize2 className="h-4 w-4" aria-hidden /></button>
              </div>
            </div>
            {view.end - view.start < total && (
              <input type="range" aria-label="Scroll the waveform" className="mt-2 w-full" min={0} max={total - (view.end - view.start)} step={1} value={view.start} onChange={(event) => { const start = Number(event.target.value); setView({ start, end: start + (view.end - view.start) }); }} />
            )}
            <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
              <NumberField label="Start" suffix="seconds" step={0.001} min={0} max={total / rate} value={Number((selection.start / rate).toFixed(3))} onChange={(value) => Number.isFinite(value) && select({ start: Math.max(0, Math.min(selection.end - 2, Math.round(value * rate))), end: selection.end }, true)} />
              <NumberField label="End" suffix="seconds" step={0.001} min={0} max={total / rate} value={Number((selection.end / rate).toFixed(3))} onChange={(value) => Number.isFinite(value) && select({ start: selection.start, end: Math.min(total, Math.max(selection.start + 2, Math.round(value * rate))) }, true)} />
              <div className="flex flex-wrap gap-2">
                <button type="button" className={buttonClass("secondary", "md")} onClick={() => { const range = audibleRange(audio.channels, SILENCE_DB); if (range) select(range, true); else job.setError("The whole file is quieter than −50 dB."); }}><Scissors className="h-4 w-4" aria-hidden />Trim silence</button>
                <button type="button" className={buttonClass("ghost", "md")} onClick={() => select({ start: 0, end: total }, false)}>Select all</button>
              </div>
            </div>
            <div className="mt-4"><SwitchField label="Snap to zero crossings" hint="Moves cut points up to 5 ms to where the wave crosses zero, so cuts do not click." checked={snap} onChange={setSnap} /></div>
          </Panel>

          <div className="grid items-start gap-4 lg:grid-cols-3">
            <Panel title="Loop">
              <fieldset disabled={busy} className="grid gap-4">
                <SwitchField label="Make a seamless loop" hint="Blends the end into the start so the clip repeats without a click or gap." checked={edit.loop} onChange={(loop) => setEdit({ loop })} />
                {edit.loop && <>
                  <NumberField label="Crossfade" suffix="ms" value={edit.crossfadeMs} min={1} max={10000} onChange={(crossfadeMs) => Number.isFinite(crossfadeMs) && setEdit({ crossfadeMs })} hint="Shaded purple on the waveform. Longer crossfades suit music and ambience." />
                  <PresetPicker size="sm" label="Common crossfades" value={edit.crossfadeMs} onChange={(crossfadeMs) => crossfadeMs && setEdit({ crossfadeMs })} options={[50, 250, 1000, 2000].map((ms) => ({ value: ms, label: ms < 1000 ? `${ms} ms` : `${ms / 1000} s` }))} />
                </>}
              </fieldset>
            </Panel>

            <Panel title="Fades & level">
              <fieldset disabled={busy} className="grid gap-4">
                {edit.loop
                  ? <p className="text-xs leading-relaxed text-muted-foreground">Fades are off while looping: a fade would make the loop dip every time it repeats.</p>
                  : <div className="grid grid-cols-2 gap-3">
                    <NumberField label="Fade in" suffix="ms" value={edit.fadeInMs} max={60000} onChange={(fadeInMs) => Number.isFinite(fadeInMs) && setEdit({ fadeInMs })} />
                    <NumberField label="Fade out" suffix="ms" value={edit.fadeOutMs} max={60000} onChange={(fadeOutMs) => Number.isFinite(fadeOutMs) && setEdit({ fadeOutMs })} />
                  </div>}
                <SwitchField label="Normalize" hint="Raises or lowers the clip so its loudest peak is −1 dB." checked={edit.normalize} onChange={(normalize) => setEdit({ normalize })} />
                {!edit.normalize && (
                  <div className="grid gap-1">
                    <div className="flex justify-between text-xs"><label htmlFor="gain" className="font-medium text-foreground/85">Gain</label><span className="tabular-nums text-muted-foreground">{edit.gainDb > 0 ? "+" : ""}{edit.gainDb.toFixed(1)} dB</span></div>
                    <input id="gain" type="range" min={-24} max={12} step={0.5} value={edit.gainDb} onChange={(event) => setEdit({ gainDb: Number(event.target.value) })} />
                  </div>
                )}
                {audio.channels.length > 1 && <SwitchField label="Mix down to mono" hint="Halves the size; most sound effects do not need stereo." checked={edit.mono} onChange={(mono) => setEdit({ mono })} />}
              </fieldset>
            </Panel>

            <Panel title="Export">
              <fieldset disabled={busy} className="grid gap-4">
                <PresetPicker size="sm" label="Format" value={format} onChange={(value) => value && setFormat(value)} options={[{ value: "wav", label: "WAV" }, { value: "ogg", label: "OGG Vorbis" }]} />
                {format === "ogg"
                  ? <SelectField label="OGG quality" value={quality} onChange={setQuality} options={[{ value: 3, label: "Small (q3)" }, { value: 5, label: "Balanced (q5)" }, { value: 7, label: "High (q7)" }, { value: 9, label: "Best (q9)" }]} />
                  : edit.loop && <SwitchField label="Embed loop points" hint="Godot reads them with loop mode “Detect From WAV”." checked={embedLoop} onChange={setEmbedLoop} />}
                <div>
                  <button type="button" className={buttonClass("primary", "lg", "w-full")} disabled={busy} onClick={() => void run()}>
                    {edit.loop ? <Repeat className="h-4 w-4" aria-hidden /> : <Scissors className="h-4 w-4" aria-hidden />}{edit.loop ? "Export loop" : "Export clip"}
                  </button>
                  <ShortcutHint action="export" />
                </div>
              </fieldset>
            </Panel>
          </div>
        </>
      )}

      {job.busy && <JobProgressBar progress={job.progress} onCancel={job.cancel} />}
      {ogg.busy && <JobProgressBar progress={{ value: 0.5, label: ogg.phase || "Encoding OGG" }} onCancel={ogg.cancel} />}
      {job.error && <ErrorNote>{job.error}</ErrorNote>}

      {output && (
        <div className="grid gap-4">
          {outputUrl && <audio controls loop={output.loop} src={outputUrl} className="w-full" aria-label="Exported audio" />}
          <ResultList
            title={output.loop ? "Loop ready" : "Clip ready"}
            compare={false}
            items={[{
              id: output.name, name: output.name, before: file?.size ?? 0, after: output.blob.size,
              detail: `${clock(output.seconds)} · ${output.sampleRate / 1000} kHz · ${output.channels === 1 ? "mono" : output.channels === 2 ? "stereo" : `${output.channels} ch`} · peak ${Number.isFinite(output.peakDb) ? output.peakDb.toFixed(1) : "−∞"} dB${output.loop ? " · loops seamlessly" : ""}`,
              warnings: output.warnings,
              onDownload: () => downloadBlob(output.blob, output.name),
            }]}
          />
        </div>
      )}
    </div>
  );
}
