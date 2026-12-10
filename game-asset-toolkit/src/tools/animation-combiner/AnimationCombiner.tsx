"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Copy, Download, FolderOpen, Grid3X3, Pause, Play, PersonStanding, RotateCcw, Trash2, X } from "lucide-react";
import { DropZone } from "@/components/tool/DropZone";
import { ResultList } from "@/components/tool/ResultList";
import { buttonClass } from "@/components/tool/buttons";
import { formatBytes } from "@/lib/format";
import { useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";
import { downloadBlob } from "@/tools/local-files/download";
import { ErrorNote, JobProgressBar, Panel, SelectField, SwitchField } from "@/tools/game-kit/ui";
import { useWorkerJob } from "@/tools/game-kit/useWorkerJob";
import { droppedFiles } from "@/tools/image-compressor/input";
import { OPTIMIZE_DEFAULTS, defaultScale, extension, formatCount, unitOptions, type ModelStats, type OptimizeRequest, type OptimizeResult } from "@/tools/3d-converter/model";
import type { LoadedModel, Viewer } from "@/tools/3d-converter/viewer";
import type { Object3D } from "three";
import type { ClipSettings, ClipSource, ProcessedClip, Rig } from "./animation";
import type { BoneMap, Slot } from "./retarget";
import { MappingPanel, type MappedRig } from "./MappingPanel";

type Lib = typeof import("@/tools/3d-converter/viewer") & typeof import("./animation") & typeof import("./retarget");
let libPromise: Promise<Lib> | null = null;
/** three.js and the animation code load only once a file is dropped. */
const loadLib = () => (libPromise ??= Promise.all([import("@/tools/3d-converter/viewer"), import("./animation"), import("./retarget")]).then(([viewer, animation, retarget]) => ({ ...viewer, ...animation, ...retarget })).catch((error: unknown) => { libPromise = null; throw error; }));

const MODEL_FILE = /^(glb|vrm|gltf|fbx)$/;
/** Files a model links to: textures and glTF buffers. */
const SUPPORT_FILE = /^(bin|png|jpe?g|webp|tga|bmp|gif)$/;
const ACCEPT = ".glb,.vrm,.gltf,.fbx,.bin,.png,.jpg,.jpeg,.webp,.tga,.bmp";
const RETARGET_ACCEPT = `${ACCEPT},.bvh`;
const MAX_CLIPS = 80;
const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2].map((value) => ({ value, label: value === 1 ? "Normal (1×)" : `${value}×` }));
const FPS = 30;

/** An animation file's skeleton, kept for retargeting. */
interface SourceRig { id: number; file: string; scene: Object3D; bones: MappedRig["bones"] }
interface Entry { id: number; source: ClipSource; settings: ClipSettings; rigId?: number }
/** A clip retargeted onto the character, and how many body parts carried over. */
interface Baked { key: string; clip: import("three").AnimationClip | null; slots: number; error: string }
interface Character { model: LoadedModel; rig: Rig; stats: ModelStats; skinned: number; bones: number; files: File[] }
interface Options { fit: boolean; loopSuffix: boolean; cleanNames: boolean }

const seconds = (value: number) => `${value.toFixed(2)} s`;
const meters = (value: number) => (value >= 10 ? `${value.toFixed(0)} m` : value >= 1 ? `${value.toFixed(1)} m` : `${Math.round(value * 100)} cm`);

function ToggleIcon({ label, pressed, onClick, children }: { label: string; pressed?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} aria-pressed={pressed} onClick={onClick} className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border-2 transition-colors", pressed ? "border-pop-ink bg-accent text-accent-foreground" : "border-transparent text-muted-foreground hover:bg-hover hover:text-foreground")}>
      {children}
    </button>
  );
}

/** Play, pause and scrub, polling the viewer each frame without re-rendering the page. */
function Timeline({ viewer, duration, playing, onPlaying, resetKey }: { viewer: Viewer | null; duration: number; playing: boolean; onPlaying: (playing: boolean) => void; resetKey: unknown }) {
  const [time, setTime] = useState(0);
  useEffect(() => {
    let frame = 0;
    const tick = () => { setTime(viewer?.clipTime() ?? 0); frame = requestAnimationFrame(tick); };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [viewer, resetKey]);
  return (
    <div className="flex items-center gap-2">
      <ToggleIcon label={playing ? "Pause" : "Play"} onClick={() => onPlaying(!playing)}>{playing ? <Pause className="h-4 w-4" aria-hidden /> : <Play className="h-4 w-4" aria-hidden />}</ToggleIcon>
      <input type="range" aria-label="Animation time" className="min-w-0 flex-1" min={0} max={Math.max(duration, 0.001)} step={1 / 120} value={Math.min(time, duration)} onChange={(event) => { onPlaying(false); viewer?.seek(Number(event.target.value)); }} />
      <span className="w-[92px] shrink-0 text-right text-xs tabular-nums text-muted-foreground">{time.toFixed(2)} / {duration.toFixed(2)} s</span>
    </div>
  );
}

/** Bones in parent-first order with their depth, for the matching menus. */
function boneList(lib: Lib, scene: Object3D): MappedRig["bones"] {
  const bones = lib.skeletonBones(scene), set = new Set(bones);
  return bones.map((bone) => { let depth = 0; for (let parent = bone.parent; parent; parent = parent.parent) if (set.has(parent)) depth++; return { name: bone.name, depth }; }).filter((bone, i, all) => bone.name && all.findIndex((other) => other.name === bone.name) === i);
}

export default function AnimationCombiner({ mode = "combine" }: { mode?: "combine" | "retarget" }) {
  const retarget = mode === "retarget";
  const { resolvedTheme } = useTheme();
  const [rigs, setRigs] = useState<SourceRig[]>([]);
  const [maps, setMaps] = useState<Record<string, BoneMap>>({});
  const [target, setTarget] = useState<{ scene: Object3D; bones: MappedRig["bones"] } | null>(null);
  const [lib, setLib] = useState<Lib | null>(null);
  const [character, setCharacter] = useState<Character | null>(null);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [options, setOptions] = useState<Options>({ fit: true, loopSuffix: true, cleanNames: false });
  const [scale, setScale] = useState(1);
  const [loading, setLoading] = useState<string | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [playing, setPlaying] = useState(true);
  const [grid, setGrid] = useState(true);
  const [result, setResult] = useState<{ blob: Blob; name: string; clips: number; bones: number; before: number } | null>(null);
  const [preparing, setPreparing] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const viewer = useRef<Viewer | null>(null);
  const [viewerReady, setViewerReady] = useState<Viewer | null>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const nextId = useRef(1);
  const held = useRef<Character | null>(null);
  const focus = useRef<"start" | "end" | null>(null);
  const job = useWorkerJob<OptimizeRequest, OptimizeResult>(() => new Worker(new URL("../3d-converter/optimize.worker.ts", import.meta.url), { type: "module" }), "The exporter stopped. The model may be too large for this device.");

  useEffect(() => { folderInput.current?.setAttribute("webkitdirectory", ""); }, []);
  useEffect(() => () => {
    viewer.current?.dispose();
    const last = held.current;
    if (last) void loadLib().then((loaded) => loaded.disposeModel(last.model)).catch(() => {});
  }, []);
  useEffect(() => { viewer.current?.setTheme(resolvedTheme === "dark"); }, [resolvedTheme, character]);
  useEffect(() => { viewer.current?.setGrid(grid); }, [grid]);

  const entry = entries.find((item) => item.id === selected) ?? null;
  const previewOptions = useMemo(() => ({ fit: options.fit, loopSuffix: false }), [options.fit]);
  /**
   * Every clip processed for the character, for match counts, travel and the
   * preview. Kept between renders while the settings that change the motion
   * stay the same, so renaming a clip does not restart its preview.
   */
  const cache = useRef<{ rig: Rig | null; clips: Map<number, { key: string; value: ProcessedClip }> }>({ rig: null, clips: new Map() });
  const bakes = useRef(new Map<number, Baked>());
  /**
   * In retarget mode, each clip from another skeleton is first baked onto the character (kept until
   * the bone matching changes); the result then goes through trimming and the rest like the
   * character's own clips.
   */
  const baked = useMemo(() => {
    const result = new Map<number, Baked>();
    if (!retarget || !lib || !character || !target) return result;
    for (const item of entries) {
      const rig = rigs.find((candidate) => candidate.id === item.rigId);
      if (item.source.own || !rig) continue;
      const key = JSON.stringify([maps.character, maps[`rig-${rig.id}`]]);
      const held = bakes.current.get(item.id);
      if (held && held.key === key) { result.set(item.id, held); continue; }
      let value: Baked;
      try {
        const done = lib.retargetClip(rig.scene, item.source.clip, maps[`rig-${rig.id}`] ?? {}, target.scene, maps.character ?? {}, { fps: FPS });
        value = { key, clip: done.clip, slots: done.slots.filter((slot) => !/\d$/.test(slot)).length, error: "" };
      } catch (problem) { value = { key, clip: null, slots: 0, error: problem instanceof Error ? problem.message : "This animation could not be retargeted." }; }
      bakes.current.set(item.id, value);
      result.set(item.id, value);
    }
    return result;
  }, [retarget, lib, character, target, entries, rigs, maps]);
  /** The source a clip is processed from: a retargeted clip counts as the character's own. */
  const sourceOf = (item: Entry): ClipSource | null => {
    if (!retarget || item.source.own || !character) return item.source;
    const bake = baked.get(item.id);
    return bake?.clip ? { clip: bake.clip, rig: character.rig, file: item.source.file, own: true } : null;
  };
  const processed = useMemo(() => {
    const map = new Map<number, ProcessedClip>();
    if (!lib || !character) return map;
    if (cache.current.rig !== character.rig) cache.current = { rig: character.rig, clips: new Map() };
    const next = new Map<number, { key: string; value: ProcessedClip }>();
    for (const item of entries) {
      const source = sourceOf(item);
      if (!source) continue;
      const { start, end, speed, inPlace } = item.settings, key = `${start}|${end}|${speed}|${inPlace}|${previewOptions.fit}|${retarget ? baked.get(item.id)?.key ?? "" : ""}`;
      const held = cache.current.clips.get(item.id);
      const value = held && held.key === key ? held.value : lib.processClip(source, item.settings, character.rig, previewOptions);
      next.set(item.id, { key, value });
      map.set(item.id, value);
    }
    cache.current.clips = next;
    return map;
    // sourceOf reads `baked`, which is listed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lib, character, entries, previewOptions, baked]);
  const preview = entry ? processed.get(entry.id) ?? null : null;

  // Play the selected clip as edited. Dragging a trim handle shows that end of the clip.
  useEffect(() => {
    const view = viewer.current;
    if (!view) return;
    if (!preview || !preview.clip.tracks.length) { view.playClip(null); return; }
    view.playClip(preview.clip, entry?.settings.loop ?? true);
    if (focus.current) {
      view.seek(focus.current === "end" ? Math.max(0, preview.clip.duration - 1e-4) : 0);
      view.setPaused(true);
      setPlaying(false);
      focus.current = null;
    } else view.setPaused(!playing);
    // `playing` is applied by its own effect; restarting here on every pause would lose the frame.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preview, entry?.settings.loop, viewerReady]);
  useEffect(() => { viewer.current?.setPaused(!playing); }, [playing]);
  // A newly picked clip or character starts playing.
  useEffect(() => { if (!focus.current) setPlaying(true); }, [selected, character]);

  const update = (id: number, patch: Partial<ClipSettings>, edge?: "start" | "end") => {
    focus.current = edge ?? null;
    setEntries((current) => current.map((item) => (item.id === id ? { ...item, settings: { ...item.settings, ...patch } } : item)));
    setResult(null);
  };

  const sourcesFrom = (loaded: Lib, model: LoadedModel, rig: Rig, file: string, own: boolean): Entry[] => {
    const clips = loaded.usableClips(model.animations);
    return clips.map((clip, index) => {
      const name = loaded.clipName(clip, file, clips.length, index);
      return { id: nextId.current++, source: { clip, rig, file, own }, settings: loaded.defaultSettings(clip, name) };
    });
  };

  const open = async (dropped: File[]) => {
    const models = dropped.filter((file) => MODEL_FILE.test(extension(file.name)));
    const captures = retarget ? dropped.filter((file) => extension(file.name) === "bvh") : [];
    const support = dropped.filter((file) => SUPPORT_FILE.test(extension(file.name)));
    const strangers = dropped.filter((file) => !MODEL_FILE.test(extension(file.name)) && !SUPPORT_FILE.test(extension(file.name)) && !captures.includes(file)).map((file) => file.name);
    const kinds = retarget ? "FBX, GLB, glTF or BVH" : "FBX, GLB or glTF";
    const skipped = strangers.length ? [`${strangers.slice(0, 3).join(", ")}${strangers.length > 3 ? ` and ${strangers.length - 3} more` : ""} ${strangers.length === 1 ? "is not a" : "are not"} character or animation ${strangers.length === 1 ? "file" : "files"}. Drop ${kinds}.`] : [];
    if (!models.length && !captures.length && !(character && support.length)) { setProblems(skipped.length ? skipped : [`Drop ${kinds} files: a rigged character and its animations.`]); return; }
    setProblems([]); setResult(null); job.cancel();
    const loaded = await loadLib().catch(() => null);
    if (!loaded) { setProblems(["The 3D viewer could not load. Check your connection and try again."]); return; }
    setLib(loaded);
    // Textures on their own belong to the character: open it again with them.
    if (!models.length && character) {
      setLoading("Adding the textures");
      try {
        const files = [...character.files, ...support];
        const model = await loaded.loadFiles(files);
        const next: Character = { ...character, model, stats: loaded.modelStats(model), files };
        held.current = next;
        if (retarget) { const scene = loaded.restCopy(model); setTarget({ scene, bones: boneList(loaded, scene) }); }
        viewer.current?.show(model);
        loaded.disposeModel(character.model);
        setCharacter(next);
        setProblems(skipped);
      } catch (problem) { setProblems([...skipped, problem instanceof Error ? problem.message : "The character could not be opened again with these files."]); }
      finally { setLoading(null); }
      return;
    }
    let nextCharacter = character;
    const added: Entry[] = [], issues: string[] = [], newRigs: SourceRig[] = [], newMaps: Record<string, BoneMap> = {};
    let nextTarget: { scene: Object3D; bones: MappedRig["bones"] } | null = null;
    // Motion capture files: a skeleton and one animation each.
    for (const file of captures) {
      try {
        const { scene, clip } = loaded.readBvh(await file.text());
        const id = nextId.current++;
        newRigs.push({ id, file: file.name, scene, bones: boneList(loaded, scene) });
        newMaps[`rig-${id}`] = loaded.autoMap(scene);
        const name = loaded.clipName(clip, file.name, 1, 0);
        added.push({ id: nextId.current++, rigId: id, source: { clip, rig: loaded.readRig(scene), file: file.name, own: false }, settings: loaded.defaultSettings(clip, name) });
      } catch (problem) { issues.push(`${file.name}: ${problem instanceof Error ? problem.message : "could not be read."}`); }
    }
    for (const [index, file] of models.entries()) {
      setLoading(models.length > 1 ? `Opening ${index + 1} of ${models.length}: ${file.name}` : `Opening ${file.name}`);
      let model: LoadedModel;
      try { model = await loaded.loadFiles([file, ...support]); }
      catch (problem) { issues.push(`${file.name}: ${problem instanceof Error ? problem.message : "could not be opened."}`); continue; }
      let skinned = 0, bones = 0;
      model.root.traverse((object) => { if ((object as { isSkinnedMesh?: boolean }).isSkinnedMesh) skinned++; if ((object as { isBone?: boolean }).isBone) bones++; });
      const animated = loaded.usableClips(model.animations).length > 0;
      if (!bones && !animated) { issues.push(`${file.name} has no skeleton or animations, so it is neither a rigged character nor an animation for one.`); loaded.disposeModel(model); continue; }
      // Animation-only files (an armature exported without its mesh) have plain nodes instead of bones.
      const rig = loaded.readRig(model.root, !bones);
      if (!nextCharacter && skinned) {
        nextCharacter = { model, rig, stats: loaded.modelStats(model), skinned, bones: rig.bones.size, files: [file, ...support] };
        if (retarget) { const scene = loaded.restCopy(model); nextTarget = { scene, bones: boneList(loaded, scene) }; newMaps.character = loaded.autoMap(scene); }
        added.unshift(...sourcesFrom(loaded, model, rig, file.name, true));
        continue;
      }
      const clips = sourcesFrom(loaded, model, rig, file.name, false);
      if (!clips.length) issues.push(`${file.name} has no animations${skinned ? ". To use it as the character, remove the current one first" : ""}.`);
      if (retarget && clips.length) {
        // The skeleton stays for sampling; its meshes and textures are freed.
        const scene = loaded.skeletonOnly(model), id = nextId.current++;
        newRigs.push({ id, file: file.name, scene, bones: boneList(loaded, scene) });
        newMaps[`rig-${id}`] = loaded.autoMap(scene);
        clips.forEach((clip) => { clip.rigId = id; });
      } else loaded.disposeModel(model);
      added.push(...clips);
    }
    setLoading(null);
    if (newRigs.length) setRigs((current) => [...current, ...newRigs]);
    if (Object.keys(newMaps).length) setMaps((current) => ({ ...current, ...newMaps }));
    if (nextTarget) setTarget(nextTarget);
    if (nextCharacter && nextCharacter !== character) {
      held.current = nextCharacter;
      if (!viewer.current && container.current) { viewer.current = new loaded.Viewer(container.current); setViewerReady(viewer.current); }
      viewer.current?.setTheme(resolvedTheme === "dark");
      viewer.current?.show(nextCharacter.model);
      setCharacter(nextCharacter);
      setScale(defaultScale(nextCharacter.model.metersPerUnit, nextCharacter.model.kind, "fbx-to-glb"));
    }
    const room = MAX_CLIPS - entries.length;
    if (added.length > room) issues.push(`Up to ${MAX_CLIPS} animations fit in one file; ${added.length - Math.max(0, room)} were left out.`);
    const kept = added.slice(0, Math.max(0, room));
    setEntries((current) => [...current, ...kept]);
    if (kept.length && (selected === null || !entries.some((item) => item.id === selected))) setSelected(kept.find((item) => !item.source.own)?.id ?? kept[0].id);
    if (!nextCharacter && kept.length) issues.push(`Now drop the character these animations are for: an FBX or GLB with its mesh${retarget ? ", rigged any way" : ""}.`);
    setProblems([...skipped, ...issues]);
  };

  const reset = () => {
    job.cancel();
    const last = held.current;
    held.current = null;
    if (last && lib) lib.disposeModel(last.model);
    viewer.current?.dispose();
    viewer.current = null;
    setViewerReady(null);
    setCharacter(null); setEntries([]); setSelected(null); setResult(null); setProblems([]);
    setRigs([]); setMaps({}); setTarget(null); bakes.current.clear();
  };

  const remove = (id: number) => {
    setEntries((current) => {
      const index = current.findIndex((item) => item.id === id);
      const next = current.filter((item) => item.id !== id);
      if (selected === id) setSelected(next[Math.min(index, next.length - 1)]?.id ?? null);
      return next;
    });
    setResult(null);
  };

  const duplicate = (id: number) => {
    const original = entries.find((item) => item.id === id);
    if (!original || entries.length >= MAX_CLIPS) return;
    const copy: Entry = { id: nextId.current++, source: original.source, settings: { ...original.settings, name: `${original.settings.name} copy` } };
    setEntries((current) => { const index = current.findIndex((item) => item.id === id); return [...current.slice(0, index + 1), copy, ...current.slice(index + 1)]; });
    setSelected(copy.id);
    setResult(null);
  };

  const usable = entries.filter((item) => item.settings.include && (processed.get(item.id)?.clip.tracks.length ?? 0) > 0);

  const exportGlb = async () => {
    if (!lib || !character || !usable.length) return;
    setResult(null);
    setPreparing(true);
    let bytes: Uint8Array;
    const rename = options.cleanNames ? lib.cleanBoneName : undefined;
    let clips: import("three").AnimationClip[];
    try {
      // Retargeted clips already fit the character, so they go through as its own.
      clips = lib.combineClips(usable.map((item) => ({ source: sourceOf(item)!, settings: item.settings })), character.rig, { fit: options.fit, loopSuffix: options.loopSuffix, rename });
      bytes = await lib.toGlb(character.model, { animations: clips, renameBones: rename });
    } catch { job.setError("The animations could not be written to GLB."); return; }
    finally { setPreparing(false); }
    const name = `${character.model.name}${character.model.kind === "glb" ? "-animated" : ""}`;
    const next = await job.run({ source: { kind: "glb", bytes }, settings: { ...OPTIMIZE_DEFAULTS, scale }, name }, "Packing the GLB");
    if (!next) return;
    setResult({ blob: next.glb, name: `${name}.glb`, clips: clips.length, bones: character.bones, before: character.model.bytes });
  };

  const busy = job.busy || preparing;
  const unitNote = character && character.model.metersPerUnit && character.model.metersPerUnit !== 1 && scale !== 1
    ? `This ${character.model.kind.toUpperCase()} is in ${character.model.metersPerUnit === 0.01 ? "centimeters" : "its own units"}, so it is scaled to meters, the unit glTF uses.`
    : undefined;
  const travel = preview && character ? preview.travel * scale : 0;
  const frameHint = (value: number) => `${seconds(value)} · frame ${Math.round(value * FPS)}`;

  return (
    <div className="grid gap-4">
      <DropZone
        accept={retarget ? RETARGET_ACCEPT : ACCEPT}
        compact={!!character || entries.length > 0}
        disabled={busy || !!loading}
        onFiles={(incoming) => void open(incoming)}
        onDropTransfer={async (transfer) => { const items = await droppedFiles(transfer); await open(items.map((item) => item.file)); }}
        title={retarget ? "Drop a character and animations from any rig" : "Drop a rigged character and its animations"}
        hint={character ? "Drop more animations, or the character's textures" : retarget ? "FBX, GLB, VRM or BVH · Mixamo, Unreal, Blender, VRoid, Biped and motion capture skeletons" : "FBX or GLB · Mixamo downloads work as they are · add as many animation files as you like"}
        icon={<PersonStanding aria-hidden />}
        buttonLabel={character ? "Add animations" : "Choose files"}
        actions={<>
          <button type="button" className={buttonClass("secondary", "md")} disabled={busy || !!loading} onClick={() => folderInput.current?.click()}><FolderOpen className="h-4 w-4" aria-hidden />Choose folder</button>
          <input ref={folderInput} type="file" multiple className="sr-only" tabIndex={-1} aria-label="Animation folder" onChange={(event) => { void open(Array.from(event.target.files ?? [])); event.target.value = ""; }} />
        </>}
        footer={<span className="text-muted-foreground">Character and animations stay on your device.</span>}
      />
      {loading && <p role="status" className="text-sm text-muted-foreground">{loading}…</p>}
      {problems.map((problem) => <ErrorNote key={problem}>{problem}</ErrorNote>)}

      <div className={cn("grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(360px,1fr)]", !character && !entries.length && "hidden")}>
        <div className="grid min-w-0 gap-4">
          {character && (
            <Panel title="Character" actions={<button type="button" className={buttonClass("ghost", "sm")} onClick={reset}><X className="h-3.5 w-3.5" aria-hidden />Remove all</button>}>
              <div className="grid gap-2 text-sm">
                <p className="font-semibold">{character.files[0]?.name ?? `${character.model.name}.${character.model.kind}`}</p>
                <p className="text-muted-foreground">{character.bones} bones · {formatCount(character.stats.triangles)} triangles · {character.stats.materials} {character.stats.materials === 1 ? "material" : "materials"} · {formatBytes(character.model.bytes)}</p>
                {character.model.missing.length > 0 && <p className="rounded-xl border-2 border-dashed border-border px-3 py-2 text-xs text-muted-foreground"><strong className="font-semibold text-foreground">Missing textures:</strong> {character.model.missing.slice(0, 6).join(", ")}{character.model.missing.length > 6 ? ` and ${character.model.missing.length - 6} more` : ""}. Drop them here to add them.</p>}
              </div>
            </Panel>
          )}

          {entries.length > 0 && (
            <Panel title={`Animations (${entries.length})`} actions={<span className="text-xs text-muted-foreground">{usable.length} in the export</span>}>
              <ul className="grid gap-2" aria-label="Animations">
                {entries.map((item) => {
                  const info = processed.get(item.id), matched = info ? info.bones : 0, active = item.id === selected;
                  const bake = baked.get(item.id);
                  const none = !!character && (retarget && !item.source.own ? !bake?.clip : !matched && !info?.clip.tracks.length);
                  return (
                    <li key={item.id} className={cn("rounded-xl border-2 px-3 py-2 transition-colors", active ? "border-pop-ink bg-surface-elevated" : "border-border hover:border-border-strong")} onClick={() => setSelected(item.id)}>
                      <div className="flex items-center gap-2">
                        <input type="checkbox" aria-label={`Include ${item.settings.name}`} checked={item.settings.include && !none} disabled={none} onChange={(event) => update(item.id, { include: event.target.checked })} onClick={(event) => event.stopPropagation()} className="h-4 w-4 shrink-0 accent-[var(--accent)]" />
                        <input aria-label="Animation name" value={item.settings.name} onChange={(event) => update(item.id, { name: event.target.value })} onFocus={() => setSelected(item.id)} className="h-8 min-w-0 flex-1 rounded-lg border-2 border-transparent bg-transparent px-1.5 text-sm font-semibold hover:border-border focus-visible:border-line focus-visible:outline-none" />
                        {item.settings.loop && <span className="shrink-0 rounded-full bg-tone-butter px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide">Loop</span>}
                        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{seconds((item.settings.end - item.settings.start) / item.settings.speed)}</span>
                        <button type="button" aria-label={`Remove ${item.settings.name}`} title="Remove" onClick={(event) => { event.stopPropagation(); remove(item.id); }} className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-hover hover:text-foreground"><Trash2 className="h-3.5 w-3.5" aria-hidden /></button>
                      </div>
                      <p className={cn("mt-0.5 truncate pl-6 text-xs", none ? "font-semibold text-danger" : "text-muted-foreground")}>
                        {item.source.own ? "From the character" : item.source.file}
                        {character && (retarget && !item.source.own
                          ? (bake?.error ? ` · ${bake.error}` : bake ? ` · ${bake.slots} of 22 body parts carried over` : "")
                          : none ? " · no bones match this character" : ` · moves ${matched} of ${character.bones} bones`)}
                        {info && info.missing.length > 0 && ` · ${info.missing.length} not in the character`}
                      </p>
                    </li>
                  );
                })}
              </ul>
            </Panel>
          )}

          {retarget && character && target && (rigs.length > 0 || entries.length > 0) && (
            <MappingPanel
              rigs={[
                { key: "character", label: `Character: ${character.files[0]?.name ?? character.model.name}`, bones: target.bones, map: maps.character ?? {} },
                ...rigs.map((rig) => ({ key: `rig-${rig.id}`, label: `Animation: ${rig.file}`, bones: rig.bones, map: maps[`rig-${rig.id}`] ?? {} })),
              ]}
              onChange={(key, slot: Slot, bone) => {
                setMaps((current) => { const next = { ...(current[key] ?? {}) }; if (bone) next[slot] = bone; else delete next[slot]; return { ...current, [key]: next }; });
                setResult(null);
              }}
              onReset={(key) => {
                if (!lib) return;
                const scene = key === "character" ? target.scene : rigs.find((rig) => `rig-${rig.id}` === key)?.scene;
                if (scene) setMaps((current) => ({ ...current, [key]: lib.autoMap(scene) }));
                setResult(null);
              }}
            />
          )}

          {entry && (
            <Panel title={`Edit “${entry.settings.name}”`} actions={<button type="button" className={buttonClass("ghost", "sm")} disabled={entries.length >= MAX_CLIPS} onClick={() => duplicate(entry.id)}><Copy className="h-3.5 w-3.5" aria-hidden />Make a copy</button>}>
              <div className="grid gap-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  {(["start", "end"] as const).map((edge) => (
                    <div key={edge} className="grid gap-1">
                      <div className="flex justify-between text-xs"><label htmlFor={`trim-${edge}`} className="font-medium text-foreground/85">{edge === "start" ? "Start" : "End"}</label><span className="tabular-nums text-muted-foreground">{frameHint(entry.settings[edge])}</span></div>
                      <input id={`trim-${edge}`} type="range" min={0} max={entry.source.clip.duration} step={1 / FPS} value={entry.settings[edge]} onChange={(event) => {
                        const value = Number(event.target.value);
                        const gap = Math.min(1 / FPS, entry.source.clip.duration);
                        update(entry.id, edge === "start" ? { start: Math.min(value, entry.settings.end - gap) } : { end: Math.max(value, entry.settings.start + gap) }, edge);
                      }} />
                    </div>
                  ))}
                </div>
                <p className="-mt-2 text-xs text-muted-foreground">Trim to a part of the take; make a copy to cut one long recording into several animations.</p>
                <SelectField label="Speed" value={entry.settings.speed} onChange={(speed) => update(entry.id, { speed: Number(speed) })} options={SPEEDS} />
                <SwitchField label="Loop" hint={options.loopSuffix ? "Plays on repeat. The name gets -loop on export, which Godot reads as looping." : "Plays on repeat in the preview. Set looping in your engine."} checked={entry.settings.loop} onChange={(loop) => update(entry.id, { loop })} />
                <SwitchField label="In place" hint={travel > 0.01 ? `Travels ${meters(travel)}. In place takes out the travel and keeps the sway, for games that move the character in code.` : "This animation does not travel across the floor."} checked={entry.settings.inPlace} disabled={travel <= 0.01 && !entry.settings.inPlace} onChange={(inPlace) => update(entry.id, { inPlace })} />
              </div>
            </Panel>
          )}

          {character && (
            <Panel title="Export GLB">
              <div className="grid gap-4">
                <SelectField label="Units" value={scale} onChange={(value) => { setScale(Number(value)); setResult(null); }} options={unitOptions("glb")} hint={unitNote} />
                {!retarget && <SwitchField label="Fit animations to this character" hint="Uses rotations only, with the hips' movement scaled to this character's height, so animations made for other Mixamo characters keep this one's proportions." checked={options.fit} onChange={(fit) => { setOptions((current) => ({ ...current, fit })); setResult(null); }} />}
                <SwitchField label="Mark loops for Godot" hint="Adds -loop to looping animation names; Godot imports those with looping on." checked={options.loopSuffix} onChange={(loopSuffix) => { setOptions((current) => ({ ...current, loopSuffix })); setResult(null); }} />
                <SwitchField label="Remove the mixamorig prefix from bone names" hint="mixamorig:Hips becomes Hips. Leave off if other files or scripts use the original names." checked={options.cleanNames} onChange={(cleanNames) => { setOptions((current) => ({ ...current, cleanNames })); setResult(null); }} />
                <button type="button" className={buttonClass("primary", "lg", "w-full")} disabled={busy || !!loading || !usable.length} onClick={() => void exportGlb()}>
                  <Download className="h-4 w-4" aria-hidden />{usable.length ? `Export GLB with ${usable.length} ${usable.length === 1 ? "animation" : "animations"}` : "Add an animation to export"}
                </button>
              </div>
            </Panel>
          )}
        </div>

        <div className="order-first grid min-w-0 gap-4 lg:sticky lg:top-24 lg:order-none">
          <Panel title="Preview" bodyClassName="p-0" actions={character && (
            <div className="flex items-center gap-1">
              <ToggleIcon label="Floor grid" pressed={grid} onClick={() => setGrid((value) => !value)}><Grid3X3 className="h-4 w-4" aria-hidden /></ToggleIcon>
              <ToggleIcon label="Reset view" onClick={() => viewer.current?.resetView()}><RotateCcw className="h-4 w-4" aria-hidden /></ToggleIcon>
            </div>
          )}>
            <div className="relative h-[min(58vh,500px)] bg-[radial-gradient(circle_at_50%_35%,var(--surface-elevated),var(--muted))]">
              <div ref={container} className="absolute inset-0" role="img" aria-label={character ? `3D preview of ${character.model.name}${entry ? ` playing ${entry.settings.name}` : ""}. Drag to orbit, scroll to zoom.` : "3D preview"} />
              {!character && <p className="absolute inset-0 flex items-center justify-center px-6 text-center text-sm text-muted-foreground">{loading ? "Opening…" : "Drop the character to preview the animations on it"}</p>}
            </div>
            {character && (
              <div className="grid gap-2 border-t-2 border-dashed border-border px-4 py-3">
                {preview && preview.clip.tracks.length > 0
                  ? <Timeline viewer={viewerReady} duration={preview.clip.duration} playing={playing} onPlaying={setPlaying} resetKey={preview} />
                  : <p className="text-xs text-muted-foreground">{entries.length ? "Pick an animation to play it." : "Drop animation files to add them."}</p>}
                <p className="text-xs text-muted-foreground">Drag to orbit · scroll to zoom</p>
              </div>
            )}
          </Panel>
        </div>
      </div>

      {busy && <JobProgressBar progress={preparing ? { value: 0.05, label: "Writing animations" } : job.progress} onCancel={job.cancel} />}
      {job.error && <ErrorNote>{job.error}</ErrorNote>}
      {result && (
        <ResultList
          title="GLB ready"
          compare={false}
          items={[{
            id: "glb", name: result.name, before: result.before, after: result.blob.size,
            detail: `${result.clips} ${result.clips === 1 ? "animation" : "animations"} · ${result.bones} bones`,
            onDownload: () => downloadBlob(result.blob, result.name),
          }]}
        />
      )}
    </div>
  );
}
