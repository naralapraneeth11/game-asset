import { test } from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { boneKey, cleanBoneName, clipName, combineClips, defaultSettings, loopName, looksLooping, processClip, readRig, uniqueNames, usableClips } from "../animation.ts";

const close = (a, b, tolerance = 1e-4) => Math.abs(a - b) <= tolerance;

/** A small humanoid chain, optionally under a scaled and turned armature as Blender exports Mixamo rigs. */
function skeleton({ prefix = "mixamorig", hips = 100, armature = null, extra = [] } = {}) {
  const scene = new THREE.Group();
  const parent = armature ? new THREE.Object3D() : scene;
  if (armature) { parent.name = "Armature"; parent.scale.setScalar(armature.scale); parent.rotation.x = armature.rotationX; scene.add(parent); }
  const bone = (name, position, into) => { const b = new THREE.Bone(); b.name = `${prefix}${name}`; b.position.copy(position); into.add(b); return b; };
  // Hips sit `hips` units up, along Z when the armature is turned (Z-up), else along Y.
  const up = armature && Math.abs(armature.rotationX) > 1 ? new THREE.Vector3(0, 0, armature.rotationX < 0 ? hips : -hips) : new THREE.Vector3(0, hips, 0);
  const root = bone("Hips", up, parent);
  const spine = bone("Spine", new THREE.Vector3(0, 10, 0), root);
  bone("Head", new THREE.Vector3(0, 30, 0), spine);
  for (const name of extra) bone(name, new THREE.Vector3(5, 0, 0), spine);
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
  mesh.name = "Body";
  scene.add(mesh);
  return scene;
}

/** A clip walking `distance` units forward along Z in `duration` seconds, with optional side sway. */
function walkClip({ prefix = "mixamorig", hips = 100, distance = 200, duration = 1, sway = 0, keys = 11, extraTracks = [] } = {}) {
  const times = [], positions = [], rotations = [];
  for (let i = 0; i < keys; i++) {
    const t = (i / (keys - 1)) * duration;
    times.push(t);
    positions.push(Math.sin((t / duration) * Math.PI * 2) * sway, hips, (t / duration) * distance);
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.sin((t / duration) * Math.PI * 2) * 0.3);
    rotations.push(q.x, q.y, q.z, q.w);
  }
  return new THREE.AnimationClip("mixamo.com", duration, [
    new THREE.VectorKeyframeTrack(`${prefix}Hips.position`, times, positions),
    new THREE.QuaternionKeyframeTrack(`${prefix}Hips.quaternion`, times, rotations),
    new THREE.QuaternionKeyframeTrack(`${prefix}Spine.quaternion`, times, rotations),
    new THREE.VectorKeyframeTrack(`${prefix}Spine.position`, [0, duration], [0, 12, 0, 0, 12, 0]),
    new THREE.VectorKeyframeTrack(`${prefix}Spine.scale`, [0, duration], [1, 1, 1, 1, 1, 1]),
    ...extraTracks,
  ]);
}

const settings = (clip, patch = {}) => ({ name: "Walk", include: true, loop: false, inPlace: false, start: 0, end: clip.duration, speed: 1, ...patch });
const rootWorld = (track, rig, index) => new THREE.Vector3().fromArray(track.values, index * 3).applyMatrix4(rig.parentMatrix);

test("bone names match with or without Mixamo's prefix", () => {
  assert.equal(boneKey("mixamorig:LeftArm"), "leftarm");
  assert.equal(boneKey("mixamorigLeftArm"), "leftarm");
  assert.equal(boneKey("mixamorig1LeftArm"), "leftarm");
  assert.equal(boneKey("LeftArm"), "leftarm");
  assert.equal(boneKey("mixamorig12Spine1"), "spine1");
  assert.equal(cleanBoneName("mixamorigLeftHandIndex1"), "LeftHandIndex1");
  assert.equal(cleanBoneName("mixamorig:Hips"), "Hips");
  assert.equal(cleanBoneName("Hips"), "Hips");
});

test("a rig is read in world space, whatever the armature does", () => {
  const plain = readRig(skeleton({ hips: 100 }));
  assert.equal(plain.rootKey, "hips");
  assert.ok(close(plain.height, 100));
  // Blender's Mixamo GLB: armature scaled by 0.01 and turned -90° about X, hips along local Z.
  const turned = readRig(skeleton({ hips: 104, armature: { scale: 0.01, rotationX: -Math.PI / 2 } }));
  assert.ok(close(turned.height, 1.04), `height ${turned.height}`);
  assert.equal(turned.bones.get("spine"), "mixamorigSpine");
  assert.ok(turned.nodes.has("Body"));
});

test("a clip from a centimeter FBX fits a meter character under a turned armature", () => {
  const source = { clip: walkClip(), rig: readRig(skeleton({ hips: 100 })), file: "Walking.fbx", own: false };
  const characterScene = skeleton({ hips: 104, armature: { scale: 0.01, rotationX: -Math.PI / 2 } });
  const character = readRig(characterScene);
  const { clip, bones, travel } = processClip(source, settings(source.clip), character, { fit: true, loopSuffix: false });
  const root = clip.tracks.find((track) => track.name === "mixamorigHips.position");
  assert.ok(root, "the root keeps its movement");
  // In world space the hips start 1.04 m up and walk 2 m × (1.04 / 1.00) forward.
  const start = rootWorld(root, character, 0), end = rootWorld(root, character, root.times.length - 1);
  assert.ok(close(start.y, 1.04) && close(start.z, 0) && close(end.z, 2.08), `start ${start.toArray()} end ${end.toArray()}`);
  assert.ok(close(travel, 2.08));
  // Other bones keep only their rotations, so the character keeps its proportions.
  assert.deepEqual(clip.tracks.map((track) => track.name).sort(), ["mixamorigHips.position", "mixamorigHips.quaternion", "mixamorigSpine.quaternion"]);
  assert.equal(bones, 2);
});

test("a clip from under a turned armature keeps the character upright", () => {
  // Like three.js's Soldier: the armature is turned -90° about X and the hips turned back +90°.
  const sourceScene = skeleton({ hips: 100, armature: { scale: 0.01, rotationX: -Math.PI / 2 } });
  const back = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
  const clip = new THREE.AnimationClip("Run", 1, [new THREE.QuaternionKeyframeTrack("mixamorigHips.quaternion", [0, 1], [...back.toArray(), ...back.toArray()])]);
  const characterScene = skeleton({ hips: 104 });
  const character = readRig(characterScene);
  const { clip: fitted } = processClip({ clip, rig: readRig(sourceScene), file: "Soldier.glb", own: false }, settings(clip), character, { fit: true, loopSuffix: false });
  const mixer = new THREE.AnimationMixer(characterScene);
  mixer.clipAction(fitted).play();
  mixer.setTime(0.5);
  characterScene.updateMatrixWorld(true);
  const hips = characterScene.getObjectByName("mixamorigHips"), head = characterScene.getObjectByName("mixamorigHead");
  const rise = head.getWorldPosition(new THREE.Vector3()).y - hips.getWorldPosition(new THREE.Vector3()).y;
  assert.ok(close(rise, 40), `head stays 40 units above the hips (${rise.toFixed(2)})`);
});

test("an armature exported without its mesh has plain nodes, which stand in for bones", () => {
  const scene = new THREE.Group(), armature = new THREE.Object3D(), hips = new THREE.Object3D(), spine = new THREE.Object3D();
  armature.name = "Armature"; armature.scale.setScalar(0.01);
  hips.name = "mixamorigHips"; hips.position.set(0, 100, 0);
  spine.name = "mixamorigSpine";
  scene.add(armature); armature.add(hips); hips.add(spine);
  assert.equal(readRig(scene).bones.size, 0);
  const rig = readRig(scene, true);
  assert.equal(rig.rootKey, "hips");
  assert.ok(close(rig.height, 1));
  assert.ok(rig.bones.has("spine") && rig.bones.has("armature"));
});

test("fitting is optional and never touches the character's own clips", () => {
  const scene = skeleton({ hips: 100 });
  const rig = readRig(scene);
  const clip = walkClip();
  const own = processClip({ clip, rig, file: "hero.fbx", own: true }, settings(clip), rig, { fit: true, loopSuffix: false });
  assert.equal(own.clip.tracks.length, clip.tracks.length, "own clips keep bone positions and scales");
  assert.deepEqual(Array.from(own.clip.tracks[0].values), Array.from(clip.tracks[0].values));
  const raw = processClip({ clip, rig: readRig(skeleton({ hips: 50 })), file: "other.fbx", own: false }, settings(clip), rig, { fit: false, loopSuffix: false });
  assert.equal(raw.clip.tracks.length, clip.tracks.length);
  assert.deepEqual(Array.from(raw.clip.tracks[0].values), Array.from(clip.tracks[0].values), "without fitting, values are as recorded");
});

test("in place takes out the travel and keeps the sway", () => {
  const source = { clip: walkClip({ sway: 5, keys: 21 }), rig: readRig(skeleton()), file: "Run.fbx", own: false };
  const character = readRig(skeleton());
  const { clip, travel } = processClip(source, settings(source.clip, { inPlace: true }), character, { fit: true, loopSuffix: false });
  const root = clip.tracks.find((track) => track.name.endsWith("Hips.position"));
  const points = Array.from(root.times, (_, i) => rootWorld(root, character, i));
  assert.ok(close(travel, 200), "travel is reported before it is taken out");
  assert.ok(points.every((point) => close(point.z, 0, 1e-3)), `no forward travel: ${points.map((p) => p.z.toFixed(4)).join(" ")}`);
  assert.ok(points.every((point) => close(point.y, 100)), "height kept");
  assert.ok(Math.max(...points.map((point) => Math.abs(point.x))) > 4.9, "side-to-side sway kept");
  assert.ok(close(points[0].x, points.at(-1).x), "ends where it starts, so it loops");
});

test("in place works through a turned armature", () => {
  const source = { clip: walkClip(), rig: readRig(skeleton()), file: "Walk.fbx", own: false };
  const character = readRig(skeleton({ hips: 104, armature: { scale: 0.01, rotationX: -Math.PI / 2 } }));
  const { clip } = processClip(source, settings(source.clip, { inPlace: true }), character, { fit: true, loopSuffix: false });
  const root = clip.tracks.find((track) => track.name.endsWith("Hips.position"));
  for (let i = 0; i < root.times.length; i++) { const p = rootWorld(root, character, i); assert.ok(close(p.z, 0) && close(p.y, 1.04), `key ${i}: ${p.toArray()}`); }
});

test("trimming cuts exactly and speed changes the length", () => {
  const source = { clip: walkClip({ duration: 2, keys: 5 }), rig: readRig(skeleton()), file: "Walk.fbx", own: false };
  const character = readRig(skeleton());
  const { clip } = processClip(source, settings(source.clip, { start: 0.25, end: 1.75 }), character, { fit: true, loopSuffix: false });
  assert.ok(close(clip.duration, 1.5));
  const root = clip.tracks.find((track) => track.name.endsWith("Hips.position"));
  assert.ok(close(root.times[0], 0) && close(root.times.at(-1), 1.5));
  // Keys at 0.5 s steps; the cut at 0.25 s lands between two of them and is interpolated.
  assert.ok(close(root.values[2], 25) && close(root.values.at(-1), 175), `z from ${root.values[2]} to ${root.values.at(-1)}`);
  const quaternion = clip.tracks.find((track) => track.name.endsWith("Spine.quaternion"));
  const q = new THREE.Quaternion().fromArray(quaternion.values, 0);
  assert.ok(close(q.length(), 1), "rotations at the cut stay unit length");
  const fast = processClip(source, settings(source.clip, { speed: 2 }), character, { fit: true, loopSuffix: false }).clip;
  assert.ok(close(fast.duration, 1) && close(fast.tracks[0].times.at(-1), 1));
});

test("bones the character lacks are listed, and other skeletons match nothing", () => {
  const thumb = new THREE.QuaternionKeyframeTrack("mixamorigLeftHandThumb4.quaternion", [0, 1], [0, 0, 0, 1, 0, 0, 0, 1]);
  const source = { clip: walkClip({ extraTracks: [thumb] }), rig: readRig(skeleton({ extra: ["LeftHandThumb4"] })), file: "Wave.fbx", own: false };
  const result = processClip(source, settings(source.clip), readRig(skeleton()), { fit: true, loopSuffix: false });
  assert.deepEqual(result.missing, ["mixamorigLeftHandThumb4"]);
  const other = { clip: walkClip({ prefix: "Bip01_" }), rig: readRig(skeleton({ prefix: "Bip01_" })), file: "Biped.fbx", own: false };
  // "Bip01_Hips" does not match "Hips": Mixamo's prefix is the only one taken off.
  assert.equal(processClip(other, settings(other.clip), readRig(skeleton()), { fit: true, loopSuffix: false }).bones, 0);
});

test("a prefix-free character takes Mixamo clips, and bones can be renamed on export", () => {
  const source = { clip: walkClip(), rig: readRig(skeleton()), file: "Walk.fbx", own: false };
  const plain = readRig(skeleton({ prefix: "" }));
  assert.ok(processClip(source, settings(source.clip), plain, { fit: true, loopSuffix: false }).clip.tracks.some((track) => track.name === "Hips.position"));
  const renamed = processClip(source, settings(source.clip), readRig(skeleton()), { fit: true, loopSuffix: false, rename: cleanBoneName }).clip;
  assert.deepEqual(renamed.tracks.map((track) => track.name).sort(), ["Hips.position", "Hips.quaternion", "Spine.quaternion"]);
});

test("names come from the clip, or the file when the exporter used a stock name", () => {
  const clip = new THREE.AnimationClip("mixamo.com", 1, []);
  assert.equal(clipName(clip, "Running (1).fbx", 1, 0), "Running");
  assert.equal(clipName(new THREE.AnimationClip("Take 001", 1, []), "Jump.fbx", 2, 1), "Jump 2");
  assert.equal(clipName(new THREE.AnimationClip("idle", 1, []), "Xbot.glb", 7, 2), "idle");
  assert.deepEqual(uniqueNames(["Run", "run", "Walk", "Run"]), ["Run", "run 2", "Walk", "Run 3"]);
  assert.equal(loopName("Run"), "Run-loop");
  assert.equal(loopName("loop_walk"), "loop_walk");
  assert.equal(loopName("Idle Cycle"), "Idle Cycle");
  assert.equal(usableClips([clip, new THREE.AnimationClip("Take 001", 0, [])]).length, 0, "empty takes are dropped");
});

test("loops are guessed from the name or from matching start and end poses", () => {
  const cycle = walkClip(); // rotations follow a full sine period, so it ends where it starts
  assert.equal(looksLooping(cycle, "Something"), true);
  // A nod: leaves the rest pose and comes back to it, still at both ends.
  const times = [], values = [];
  for (let i = 0; i <= 20; i++) { const t = i / 20; times.push(t); values.push(...new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.3 * (1 - Math.cos(t * Math.PI * 2)) / 2).toArray()); }
  const nod = new THREE.AnimationClip("agree", 1, [new THREE.QuaternionKeyframeTrack("mixamorigHead.quaternion", times, values)]);
  assert.equal(looksLooping(nod), false, "a gesture that returns to rest is not a loop");
  assert.equal(looksLooping(nod, "Samba Dancing"), true);
  const once = new THREE.AnimationClip("Jump", 1, [new THREE.QuaternionKeyframeTrack("mixamorigSpine.quaternion", [0, 1], [0, 0, 0, 1, 0.5, 0, 0, Math.sqrt(0.75)])]);
  assert.equal(looksLooping(once), false);
  assert.equal(looksLooping(once, "Idle"), true, "the name wins");
  assert.equal(defaultSettings(once, "Jump").loop, false);
});

test("combining names clips uniquely, marks loops for Godot and skips excluded ones", () => {
  const rig = readRig(skeleton());
  const make = (name, patch) => ({ source: { clip: walkClip(), rig, file: `${name}.fbx`, own: false }, settings: { ...settings(walkClip()), name, ...patch } });
  const clips = combineClips([make("Run", { loop: true }), make("Run", { loop: false }), make("Jump", { include: false }), make("Idle-loop", { loop: true })], rig, { fit: true, loopSuffix: true });
  assert.deepEqual(clips.map((clip) => clip.name), ["Run-loop", "Run 2", "Idle-loop"]);
});
