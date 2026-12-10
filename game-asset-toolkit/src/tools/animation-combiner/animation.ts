/**
 * The animation side of the combiner: matching clips from other files to a
 * character's bones, trimming, speed, root motion and naming. Pure three.js
 * with no DOM, so Node tests run it.
 *
 * Root motion is worked out in world space. Mixamo files differ in how
 * they hold the skeleton: in centimeters at the top level (FBX), or under
 * an armature scaled by 0.01 and sometimes turned 90° (GLB from Blender).
 * Going through each file's world space makes them agree.
 */

import * as THREE from "three";

/** Clip names exporters give when the animation has no name of its own. */
const GENERIC_NAME = /^(mixamo\.com|take\s*\d*|animation\s*\d*|default|unreal take|armature\|.*|)$/i;
/** Names of motions that usually repeat. */
const LOOPING_NAME = /idle|walk|run|jog|sprint|strafe|loop|cycle|breath|swim|fly|hover|danc|crawl|sneak|march/i;

/** "mixamorig:LeftArm", "mixamorig1LeftArm" and "LeftArm" all give "leftarm". */
export function boneKey(name: string): string {
  return name.replace(/^mixamorig\d*[:_]?/i, "").replace(/[^a-z0-9]/gi, "").toLowerCase();
}

/** A bone name without Mixamo's prefix, for engines and tools that expect plain names. */
export function cleanBoneName(name: string): string {
  const clean = name.replace(/^mixamorig\d*[:_]?/i, "");
  return clean || name;
}

/** What the combiner needs to know about a skeleton, kept as plain data so the file it came from can be freed. */
export interface Rig {
  /** Bone names by key; the first bone with a key wins (Mixamo FBX repeats each bone as its own child). */
  bones: Map<string, string>;
  /** Names of every other object, for tracks that drive meshes (morph targets) rather than bones. */
  nodes: Set<string>;
  /** Key of the root bone, which carries the root motion. */
  rootKey: string | null;
  /** World matrix of the root bone's parent, in the file's own space. */
  parentMatrix: THREE.Matrix4;
  /** The rotation part of that matrix. */
  parentRotation: THREE.Quaternion;
  /** How high the root bone sits, in the file's world units. Hip height, for humanoids. */
  height: number;
}

/**
 * Reads a skeleton in its rest pose. A file with animations but no skinned
 * mesh, such as an armature exported from Blender on its own, has plain
 * nodes rather than bones; with `nodesAsBones`, those stand in for bones.
 */
export function readRig(scene: THREE.Object3D, nodesAsBones = false): Rig {
  scene.updateMatrixWorld(true);
  const bones = new Map<string, string>(), nodes = new Set<string>();
  const found: { top: THREE.Object3D | null; hips: THREE.Object3D | null } = { top: null, hips: null };
  const isBone = (object: THREE.Object3D | null) => !!object && object !== scene && ((object as THREE.Bone).isBone || (nodesAsBones && !(object as THREE.Mesh).isMesh && !!object.name));
  scene.traverse((object) => {
    if (!isBone(object)) { if (object.name) nodes.add(object.name); return; }
    const key = boneKey(object.name);
    if (!key) return;
    if (!bones.has(key)) bones.set(key, object.name);
    if (!found.hips && key === "hips") found.hips = object;
    if (!found.top && !isBone(object.parent)) found.top = object;
  });
  const root = found.hips ?? found.top;
  const parentMatrix = root?.parent ? root.parent.matrixWorld.clone() : new THREE.Matrix4();
  const parentRotation = new THREE.Quaternion();
  parentMatrix.decompose(new THREE.Vector3(), parentRotation, new THREE.Vector3());
  const position = root ? root.getWorldPosition(new THREE.Vector3()) : new THREE.Vector3();
  const height = position.y > 1e-6 ? position.y : position.length();
  return { bones, nodes, rootKey: root ? boneKey(root.name) : null, parentMatrix, parentRotation, height };
}

/** One animation as it arrived, with the skeleton it was made for. */
export interface ClipSource {
  clip: THREE.AnimationClip;
  rig: Rig;
  /** The file it came from. */
  file: string;
  /** Whether it came with the character itself, so it already fits. */
  own: boolean;
}

export interface ClipSettings {
  name: string;
  include: boolean;
  loop: boolean;
  /** Takes out the root's travel across the floor, keeping its sway. */
  inPlace: boolean;
  /** Seconds into the source clip. */
  start: number;
  end: number;
  speed: number;
}

export interface CombineOptions {
  /**
   * Fits clips made for another character: only rotations are used, and the
   * root's movement is scaled by hip height, so the character keeps its own
   * proportions.
   */
  fit: boolean;
  /** Adds "-loop" to looping clips, which Godot reads as its loop flag. */
  loopSuffix: boolean;
  /** Renames bones on export, such as removing the Mixamo prefix. */
  rename?: (bone: string) => string;
}

/** A clip's name from its own name, or its file's when the exporter gave it a stock one. */
export function clipName(clip: THREE.AnimationClip, file: string, count: number, index: number): string {
  const base = file.replace(/\.[^.]+$/, "").replace(/\s*\(\d+\)$/, "").trim() || "Animation";
  if (!GENERIC_NAME.test(clip.name.trim())) return clip.name.trim();
  return count > 1 ? `${base} ${index + 1}` : base;
}

/** The clips in a file worth listing: exporters add empty takes, and poses of a single frame are still useful. */
export function usableClips(clips: readonly THREE.AnimationClip[]): THREE.AnimationClip[] {
  return clips.filter((clip) => clip.tracks.length > 0);
}

/**
 * Whether a clip seems meant to repeat: its name says so, or it is a cycle.
 * A cycle ends in the pose it starts in and is still moving there; a gesture
 * such as a nod also ends where it starts, but at rest. On Mixamo clips, the
 * fastest quarter of the bones turn at 2 to 5.5 rad/s at the ends of walks,
 * runs and dances, and under 0.25 rad/s at the ends of gestures and idles.
 */
export function looksLooping(clip: THREE.AnimationClip, name = clip.name): boolean {
  if (clip.duration < 0.25) return false;
  if (LOOPING_NAME.test(name)) return true;
  let difference = 0, count = 0;
  const starts: number[] = [], ends: number[] = [];
  const a = new THREE.Quaternion(), b = new THREE.Quaternion();
  for (const track of clip.tracks) {
    if (!track.name.endsWith(".quaternion") || track.times.length < 3) continue;
    const values = track.values, last = values.length - 4, times = track.times;
    a.fromArray(values, 0).normalize(); b.fromArray(values, last).normalize();
    difference += a.angleTo(b);
    count++;
    b.fromArray(values, 4).normalize();
    starts.push(a.angleTo(b) / Math.max(times[1] - times[0], 1e-6));
    a.fromArray(values, last - 4).normalize(); b.fromArray(values, last).normalize();
    ends.push(a.angleTo(b) / Math.max(times[times.length - 1] - times[times.length - 2], 1e-6));
  }
  if (!count || difference / count >= 0.08) return false;
  const fastest = (speeds: number[]) => { const top = speeds.sort((x, y) => y - x).slice(0, Math.ceil(speeds.length / 4)); return top.reduce((sum, value) => sum + value, 0) / top.length; };
  return fastest(starts) > 1 && fastest(ends) > 1;
}

/** Starting settings for a newly added clip. */
export function defaultSettings(clip: THREE.AnimationClip, name: string): ClipSettings {
  return { name, include: true, loop: looksLooping(clip, name), inPlace: false, start: 0, end: clip.duration, speed: 1 };
}

/** Gives each name its own, adding " 2", " 3" to repeats. */
export function uniqueNames(names: readonly string[]): string[] {
  const used = new Set<string>();
  return names.map((wanted) => {
    const base = wanted.trim() || "Animation";
    let name = base;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base} ${n}`;
    used.add(name.toLowerCase());
    return name;
  });
}

/** The name Godot reads as looping: it loops clips whose names start or end with "loop" or "cycle". */
export function loopName(name: string): string {
  return /^(loop|cycle)|(loop|cycle)$/i.test(name.trim()) ? name : `${name}-loop`;
}

/** A track cut to [start, end] and moved to begin at 0, with keys added at both ends so the cut is exact. */
function trimTrack(track: THREE.KeyframeTrack, start: number, end: number): THREE.KeyframeTrack {
  const size = track.getValueSize(), times: number[] = [], values: number[] = [];
  // Missing from three's type definitions, though every track has it.
  const interpolant = (track as unknown as { createInterpolant(): THREE.Interpolant }).createInterpolant();
  const push = (time: number, from: ArrayLike<number>) => { times.push(time - start); for (let i = 0; i < size; i++) values.push(from[i]); };
  const epsilon = 1e-5;
  push(start, Array.from(interpolant.evaluate(start)));
  for (let i = 0; i < track.times.length; i++) {
    const time = track.times[i];
    if (time > start + epsilon && time < end - epsilon) push(time, Array.prototype.slice.call(track.values, i * size, (i + 1) * size));
  }
  if (end - start > epsilon) push(end, Array.from(interpolant.evaluate(end)));
  const Track = track.constructor as new (name: string, times: number[], values: number[]) => THREE.KeyframeTrack;
  const next = new Track(track.name, times, values);
  next.setInterpolation(track.getInterpolation());
  return next;
}

export interface ProcessedClip {
  clip: THREE.AnimationClip;
  /** Character bones the clip moves. */
  bones: number;
  /** Bones the clip animates that the character does not have. */
  missing: string[];
  /** How far the root travels across the floor from start to end, in the character's world units. */
  travel: number;
}

/**
 * The root's positions taken into the character's world space, where travel
 * is measured and taken out, then back into the space of the bone's parent.
 * Left untouched when nothing needs to change.
 */
function moveRoot(track: THREE.KeyframeTrack, source: Rig, character: Rig, options: { fit: boolean; inPlace: boolean; own: boolean }): { track: THREE.KeyframeTrack; travel: number } {
  const toWorld = source.parentMatrix;
  const ratio = options.fit && !options.own && source.height > 1e-6 && character.height > 1e-6 ? character.height / source.height : 1;
  const fromWorld = (options.fit || options.own ? character.parentMatrix : source.parentMatrix).clone().invert();
  const count = track.times.length, values = Float32Array.from(track.values), points: THREE.Vector3[] = [];
  for (let i = 0; i < count; i++) points.push(new THREE.Vector3(values[i * 3], values[i * 3 + 1], values[i * 3 + 2]).applyMatrix4(toWorld).multiplyScalar(ratio));
  // Travel and in place are measured in the character's world, where Y is up.
  const first = points[0], last = points[count - 1];
  const travel = count > 1 ? Math.hypot(last.x - first.x, last.z - first.z) : 0;
  if (!options.inPlace && (options.own || !options.fit)) return { track, travel };
  if (options.inPlace && count > 1) {
    const t0 = track.times[0], span = track.times[count - 1] - t0 || 1;
    for (let i = 0; i < count; i++) {
      const share = (track.times[i] - t0) / span;
      points[i].x -= (last.x - first.x) * share;
      points[i].z -= (last.z - first.z) * share;
    }
  }
  points.forEach((point, i) => { point.applyMatrix4(fromWorld); values[i * 3] = point.x; values[i * 3 + 1] = point.y; values[i * 3 + 2] = point.z; });
  const next = new THREE.VectorKeyframeTrack(track.name, Array.from(track.times), Array.from(values));
  next.setInterpolation(track.getInterpolation());
  return { track: next, travel };
}

/**
 * The root's rotations moved from under the source's armature to under the
 * character's. A GLB from Blender turns its armature 90° and turns the hips
 * back, so copying the hips' rotation as it is would tip the character over.
 */
function turnRoot(track: THREE.KeyframeTrack, source: Rig, character: Rig): THREE.KeyframeTrack {
  const offset = character.parentRotation.clone().invert().multiply(source.parentRotation);
  if (Math.abs(Math.abs(offset.w) - 1) < 1e-9) return track;
  const values = Float32Array.from(track.values), q = new THREE.Quaternion();
  for (let i = 0; i < values.length; i += 4) {
    q.fromArray(values, i).premultiply(offset).normalize();
    q.toArray(values, i);
  }
  const next = new THREE.QuaternionKeyframeTrack(track.name, Array.from(track.times), Array.from(values));
  next.setInterpolation(track.getInterpolation());
  return next;
}

/**
 * The clip as it will be exported: tracks pointed at the character's bones,
 * trimmed, sped up or slowed down, and with its root motion fitted.
 */
export function processClip(source: ClipSource, settings: ClipSettings, character: Rig, options: CombineOptions): ProcessedClip {
  const rename = options.rename ?? ((name: string) => name);
  const fit = options.fit && !source.own;
  const start = Math.max(0, Math.min(settings.start, source.clip.duration));
  const end = Math.max(start, Math.min(settings.end, source.clip.duration));
  const speed = settings.speed > 0 ? settings.speed : 1;
  const tracks: THREE.KeyframeTrack[] = [], moved = new Set<string>(), missing = new Set<string>();
  let travel = 0;
  for (const original of source.clip.tracks) {
    const parsed = THREE.PropertyBinding.parseTrackName(original.name);
    const node = parsed.nodeName ?? "", property = original.name.slice(original.name.indexOf(node) + node.length + 1);
    const key = boneKey(node);
    const bone = source.own ? (character.bones.get(key) === node ? node : null) : character.bones.get(key) ?? null;
    let target: string;
    if (bone) target = rename(bone);
    else if (character.nodes.has(node)) target = node;
    else { if (source.rig.bones.has(key)) missing.add(node); continue; }
    const isRoot = !!bone && key === character.rootKey;
    if (fit && bone) {
      // Only rotations carry over between skeletons; the root also keeps its movement.
      if (parsed.propertyName === "scale") continue;
      if (parsed.propertyName === "position" && !isRoot) continue;
    }
    let track = trimTrack(original, start, end);
    track.name = `${target}.${property}`;
    if (isRoot && parsed.propertyName === "position") {
      const result = moveRoot(track, source.rig, character, { fit: options.fit, inPlace: settings.inPlace, own: source.own });
      track = result.track;
      travel = result.travel;
    }
    if (isRoot && fit && parsed.propertyName === "quaternion") track = turnRoot(track, source.rig, character);
    if (speed !== 1) track.scale(1 / speed);
    tracks.push(track);
    if (bone) moved.add(bone);
  }
  const clip = new THREE.AnimationClip(settings.name, (end - start) / speed, tracks);
  return { clip, bones: moved.size, missing: [...missing], travel };
}

/** Every included clip, processed and named for export. */
export function combineClips(entries: readonly { source: ClipSource; settings: ClipSettings }[], character: Rig, options: CombineOptions): THREE.AnimationClip[] {
  const included = entries.filter((entry) => entry.settings.include);
  const names = uniqueNames(included.map((entry) => entry.settings.name)).map((name, i) => (options.loopSuffix && included[i].settings.loop ? loopName(name) : name));
  const final = uniqueNames(names);
  return included.map((entry, i) => processClip(entry.source, { ...entry.settings, name: final[i] }, character, options).clip).filter((clip) => clip.tracks.length > 0);
}
