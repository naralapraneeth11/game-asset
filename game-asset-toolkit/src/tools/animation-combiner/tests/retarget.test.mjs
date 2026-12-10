import { test } from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { BODY_SLOTS, autoMap, retargetClip, slotLabel } from "../retarget.ts";

/** Joint positions (world, meters) of a simple humanoid in a T-pose facing +Z, with Mixamo names. */
const JOINTS = [
  ["Hips", null, [0, 1, 0]], ["Spine", "Hips", [0, 1.1, 0]], ["Spine1", "Spine", [0, 1.22, 0]], ["Spine2", "Spine1", [0, 1.34, 0]],
  ["Neck", "Spine2", [0, 1.48, 0]], ["Head", "Neck", [0, 1.58, 0]], ["HeadTop_End", "Head", [0, 1.78, 0]],
  ["LeftShoulder", "Spine2", [0.06, 1.42, 0]], ["LeftArm", "LeftShoulder", [0.18, 1.42, 0]], ["LeftForeArm", "LeftArm", [0.45, 1.42, 0]], ["LeftHand", "LeftForeArm", [0.7, 1.42, 0]], ["LeftHandMiddle1", "LeftHand", [0.8, 1.42, 0]], ["LeftHandMiddle2", "LeftHandMiddle1", [0.84, 1.42, 0]],
  ["RightShoulder", "Spine2", [-0.06, 1.42, 0]], ["RightArm", "RightShoulder", [-0.18, 1.42, 0]], ["RightForeArm", "RightArm", [-0.45, 1.42, 0]], ["RightHand", "RightForeArm", [-0.7, 1.42, 0]], ["RightHandMiddle1", "RightHand", [-0.8, 1.42, 0]], ["RightHandMiddle2", "RightHandMiddle1", [-0.84, 1.42, 0]],
  ["LeftUpLeg", "Hips", [0.1, 0.95, 0]], ["LeftLeg", "LeftUpLeg", [0.1, 0.52, 0]], ["LeftFoot", "LeftLeg", [0.1, 0.08, 0]], ["LeftToeBase", "LeftFoot", [0.1, 0.02, 0.12]], ["LeftToe_End", "LeftToeBase", [0.1, 0.02, 0.18]],
  ["RightUpLeg", "Hips", [-0.1, 0.95, 0]], ["RightLeg", "RightUpLeg", [-0.1, 0.52, 0]], ["RightFoot", "RightLeg", [-0.1, 0.08, 0]], ["RightToeBase", "RightFoot", [-0.1, 0.02, 0.12]], ["RightToe_End", "RightToeBase", [-0.1, 0.02, 0.18]],
];
const UNREAL = { Hips: "pelvis", Spine: "spine_01", Spine1: "spine_02", Spine2: "spine_03", Neck: "neck_01", Head: "head", HeadTop_End: "head_end", LeftShoulder: "clavicle_l", LeftArm: "upperarm_l", LeftForeArm: "lowerarm_l", LeftHand: "hand_l", LeftHandMiddle1: "middle_01_l", LeftHandMiddle2: "middle_02_l", RightShoulder: "clavicle_r", RightArm: "upperarm_r", RightForeArm: "lowerarm_r", RightHand: "hand_r", RightHandMiddle1: "middle_01_r", RightHandMiddle2: "middle_02_r", LeftUpLeg: "thigh_l", LeftLeg: "calf_l", LeftFoot: "foot_l", LeftToeBase: "ball_l", LeftToe_End: "ball_end_l", RightUpLeg: "thigh_r", RightLeg: "calf_r", RightFoot: "foot_r", RightToeBase: "ball_r", RightToe_End: "ball_end_r" };

/**
 * Builds the skeleton. `rename` changes names, `twist` gives every bone a
 * different local frame (as other tools orient bones), `aPose` lowers the
 * arms 40°, and `turn` turns the whole character about Y.
 */
function skeleton({ rename = (name) => name, twist = false, aPose = false, turn = 0 } = {}) {
  const scene = new THREE.Group(), bones = new Map(), worldAt = new Map(JOINTS.map(([name, , p]) => [name, new THREE.Vector3(...p)]));
  if (aPose) {
    // Lower each arm 40° about the shoulder joint (LeftArm / RightArm).
    for (const side of ["Left", "Right"]) {
      const pivot = worldAt.get(`${side}Arm`), rotation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), side === "Left" ? -0.7 : 0.7);
      for (const [name] of JOINTS) if (name.startsWith(`${side}ForeArm`) || name.startsWith(`${side}Hand`)) worldAt.get(name).sub(pivot).applyQuaternion(rotation).add(pivot);
    }
  }
  const frames = new Map();
  let seed = 7;
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (const [name, parent] of JOINTS) {
    const bone = new THREE.Bone();
    bone.name = rename(name);
    // World orientation of this bone's frame: identity, or a random one.
    const frame = twist ? new THREE.Quaternion().setFromEuler(new THREE.Euler(random() * 6, random() * 6, random() * 6)) : new THREE.Quaternion();
    frames.set(name, frame);
    const parentFrame = parent ? frames.get(parent) : new THREE.Quaternion();
    bone.quaternion.copy(parentFrame.clone().invert().multiply(frame));
    const offset = worldAt.get(name).clone().sub(parent ? worldAt.get(parent) : new THREE.Vector3());
    bone.position.copy(offset.applyQuaternion(parentFrame.clone().invert()));
    (parent ? bones.get(parent) : scene).add(bone);
    bones.set(name, bone);
  }
  scene.rotation.y = turn;
  scene.updateMatrixWorld(true);
  return { scene, bones };
}

/** A walk-like clip: swinging arms and legs, a bent knee, a twisting spine and the hips moving forward. */
function motion() {
  const times = [0, 0.25, 0.5, 0.75, 1], tracks = [];
  const turn = (axis, angles, base = new THREE.Quaternion()) => times.flatMap((_, i) => base.clone().multiply(new THREE.Quaternion().setFromAxisAngle(axis, angles[i])).toArray());
  const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);
  tracks.push(new THREE.QuaternionKeyframeTrack("LeftArm.quaternion", times, turn(Z, [-1.2, -1.0, -0.6, -1.0, -1.2])));
  tracks.push(new THREE.QuaternionKeyframeTrack("RightForeArm.quaternion", times, turn(Y, [0, 0.8, 1.2, 0.8, 0])));
  tracks.push(new THREE.QuaternionKeyframeTrack("LeftUpLeg.quaternion", times, turn(X, [0.5, 0, -0.5, 0, 0.5])));
  tracks.push(new THREE.QuaternionKeyframeTrack("LeftLeg.quaternion", times, turn(X, [0, 0.9, 0.2, 0.9, 0])));
  tracks.push(new THREE.QuaternionKeyframeTrack("Spine1.quaternion", times, turn(Y, [0.2, 0, -0.2, 0, 0.2])));
  tracks.push(new THREE.QuaternionKeyframeTrack("Head.quaternion", times, turn(X, [0, 0.3, 0, -0.3, 0])));
  tracks.push(new THREE.VectorKeyframeTrack("Hips.position", times, times.flatMap((t) => [0, 1 + Math.sin(t * Math.PI * 4) * 0.03, t * 1.4])));
  return new THREE.AnimationClip("walk", 1, tracks);
}

/** Plays a clip once and holds the last frame, so setting the time to the end shows the end. */
function playOnce(mixer, clip) { const action = mixer.clipAction(clip); action.setLoop(THREE.LoopOnce, 1); action.clampWhenFinished = true; action.play(); return action; }

/** World direction from a bone to its child, with the clip played to `time`. */
function directions(scene, clip, time, pairs) {
  const mixer = new THREE.AnimationMixer(scene);
  playOnce(mixer, clip);
  mixer.setTime(time);
  scene.updateMatrixWorld(true);
  const result = pairs.map(([from, to]) => {
    const a = scene.getObjectByName(from).getWorldPosition(new THREE.Vector3()), b = scene.getObjectByName(to).getWorldPosition(new THREE.Vector3());
    return b.sub(a).normalize();
  });
  mixer.stopAllAction(); mixer.uncacheRoot(scene);
  return result;
}

const LIMBS = [["LeftArm", "LeftForeArm"], ["LeftForeArm", "LeftHand"], ["RightArm", "RightForeArm"], ["RightForeArm", "RightHand"], ["LeftUpLeg", "LeftLeg"], ["LeftLeg", "LeftFoot"], ["Spine1", "Neck"], ["Head", "HeadTop_End"], ["RightHand", "RightHandMiddle1"]];

test("slots are found from the skeleton's shape, whatever the names", () => {
  for (const rename of [(name) => name, (name) => UNREAL[name], (name) => `Bip01 ${name.replace(/^Left/, "L ").replace(/^Right/, "R ")}`]) {
    const { scene } = skeleton({ rename, twist: true });
    const map = autoMap(scene);
    assert.equal(BODY_SLOTS.filter((slot) => map[slot]).length, 22, `all body slots for ${rename("LeftArm")}`);
    assert.equal(map.leftUpperArm, rename("LeftArm"));
    assert.equal(map.rightLowerLeg, rename("RightLeg"));
    assert.equal(map.leftShoulder, rename("LeftShoulder"));
    assert.equal(map.head, rename("Head"), "the head, not its end site");
  }
  // Facing the other way, left and right still come out right (left is the character's left).
  const turned = autoMap(skeleton({ turn: Math.PI }).scene);
  assert.equal(turned.leftUpperArm, "LeftArm");
  assert.equal(turned.leftMiddle1, "LeftHandMiddle1", "fingers by name");
  assert.equal(slotLabel("leftUpperArm"), "Left upper arm");
});

test("retargeting onto the same skeleton gives back the same motion", () => {
  const source = skeleton(), target = skeleton(), clip = motion();
  const map = autoMap(source.scene);
  const { clip: baked } = retargetClip(source.scene, clip, map, target.scene, map, { fps: 20 });
  for (const time of [0.1, 0.4, 0.85]) {
    const want = directions(source.scene, clip, time, LIMBS), got = directions(target.scene, baked, time, LIMBS);
    want.forEach((direction, i) => assert.ok(direction.angleTo(got[i]) < 0.01, `${LIMBS[i]} at ${time}s: ${direction.angleTo(got[i])}`));
  }
});

test("retargeting carries over to renamed, re-oriented, A-posed, turned skeletons", () => {
  const source = skeleton(), clip = motion();
  const target = skeleton({ rename: (name) => UNREAL[name], twist: true, aPose: true, turn: Math.PI });
  const { clip: baked, slots } = retargetClip(source.scene, clip, autoMap(source.scene), target.scene, autoMap(target.scene), { fps: 20 });
  assert.ok(slots.length >= 22);
  const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
  const named = LIMBS.map(([a, b]) => [UNREAL[a], UNREAL[b]]);
  for (const time of [0, 0.3, 0.6, 0.95]) {
    const want = directions(source.scene, clip, time, LIMBS), got = directions(target.scene, baked, time, named);
    // Each target bone points where the source's does, turned to the target's facing.
    want.forEach((direction, i) => {
      const angle = direction.clone().applyQuaternion(turn).angleTo(got[i]);
      assert.ok(angle < 0.02, `${named[i]} at ${time}s is ${(angle * 57.3).toFixed(1)}° off`);
    });
  }
  // The rest pose is lined up too: at a T-pose frame the A-posed arm is raised to the source's.
  const hips = target.scene.getObjectByName("pelvis");
  const mixer = new THREE.AnimationMixer(target.scene);
  playOnce(mixer, baked);
  mixer.setTime(1);
  target.scene.updateMatrixWorld(true);
  const end = hips.getWorldPosition(new THREE.Vector3());
  assert.ok(Math.abs(end.z + 1.4) < 0.02, `the hips walk 1.4 m forward, which is -Z for a turned character (${end.z.toFixed(3)})`);
});

test("root motion scales with leg length", () => {
  const source = skeleton(), clip = motion();
  const small = skeleton();
  small.scene.scale.setScalar(0.5);
  small.scene.updateMatrixWorld(true);
  const { clip: baked } = retargetClip(source.scene, clip, autoMap(source.scene), small.scene, autoMap(small.scene));
  const mixer = new THREE.AnimationMixer(small.scene);
  playOnce(mixer, baked);
  mixer.setTime(1);
  small.scene.updateMatrixWorld(true);
  const hips = small.scene.getObjectByName("Hips").getWorldPosition(new THREE.Vector3());
  assert.ok(Math.abs(hips.z - 0.7) < 0.02 && Math.abs(hips.y - 0.5) < 0.03, `a half-size character takes half-size steps (${hips.toArray().map((v) => v.toFixed(2))})`);
});
