/**
 * Retargeting: playing an animation made for one skeleton on another whose
 * bones are named, oriented and posed differently (Mixamo, Unreal, Blender,
 * 3ds Max Biped, VRoid, motion capture BVH).
 *
 * Bones are matched to humanoid slots from the skeleton's shape rather than
 * its names: the hips are where one chain goes up and two go down, and in
 * each limb the two longest bones in a row are the upper and lower parts.
 * Names only settle the fingers.
 *
 * Motion moves over in world space. For each slot, the source bone's turn
 * away from its rest pose is applied to the target bone, after the target's
 * rest pose is lined up with the source's (bone directions, so an A-pose
 * character takes a T-pose animation) and both are turned to face the same
 * way. Local bone axes never need to agree.
 */

import * as THREE from "three";
import { BVHLoader } from "three/addons/loaders/BVHLoader.js";

export const BODY_SLOTS = [
  "hips", "spine", "chest", "upperChest", "neck", "head",
  "leftShoulder", "leftUpperArm", "leftLowerArm", "leftHand",
  "rightShoulder", "rightUpperArm", "rightLowerArm", "rightHand",
  "leftUpperLeg", "leftLowerLeg", "leftFoot", "leftToes",
  "rightUpperLeg", "rightLowerLeg", "rightFoot", "rightToes",
] as const;
const FINGERS = ["Thumb", "Index", "Middle", "Ring", "Little"] as const;
export const FINGER_SLOTS = (["left", "right"] as const).flatMap((side) => FINGERS.flatMap((finger) => [1, 2, 3].map((joint) => `${side}${finger}${joint}` as const)));
export const SLOTS = [...BODY_SLOTS, ...FINGER_SLOTS] as const;
export type Slot = (typeof SLOTS)[number];
export type BoneMap = Partial<Record<Slot, string>>;

/** Slot names as people read them. */
export function slotLabel(slot: Slot): string {
  const spaced = slot.replace(/([A-Z0-9])/g, " $1").trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1).replace(/ (\d)$/, " $1").toLowerCase().replace(/\bupper chest\b/, "upper chest");
}

/** The slot whose position a slot points at, for lining up rest poses. */
const AIM: Partial<Record<Slot, Slot[]>> = {
  hips: ["spine", "chest", "neck"], spine: ["chest", "upperChest", "neck"], chest: ["upperChest", "neck"], upperChest: ["neck"], neck: ["head"],
  leftShoulder: ["leftUpperArm"], leftUpperArm: ["leftLowerArm"], leftLowerArm: ["leftHand"], leftHand: ["leftMiddle1", "leftIndex1", "leftRing1"],
  rightShoulder: ["rightUpperArm"], rightUpperArm: ["rightLowerArm"], rightLowerArm: ["rightHand"], rightHand: ["rightMiddle1", "rightIndex1", "rightRing1"],
  leftUpperLeg: ["leftLowerLeg"], leftLowerLeg: ["leftFoot"], leftFoot: ["leftToes"],
  rightUpperLeg: ["rightLowerLeg"], rightLowerLeg: ["rightFoot"], rightFoot: ["rightToes"],
};
for (const side of ["left", "right"] as const) for (const finger of FINGERS) {
  AIM[`${side}${finger}1`] = [`${side}${finger}2`];
  AIM[`${side}${finger}2`] = [`${side}${finger}3`];
}
/** The slot whose alignment a slot borrows when it has nothing to aim at (a hand without fingers, the head). */
const PARENT_SLOT: Partial<Record<Slot, Slot>> = {
  head: "neck", leftHand: "leftLowerArm", rightHand: "rightLowerArm", leftToes: "leftFoot", rightToes: "rightFoot",
};
for (const side of ["left", "right"] as const) for (const finger of FINGERS) {
  PARENT_SLOT[`${side}${finger}1`] = `${side}Hand`;
  PARENT_SLOT[`${side}${finger}2`] = `${side}${finger}1`;
  PARENT_SLOT[`${side}${finger}3`] = `${side}${finger}2`;
}

/** The bones of a scene: real bones, or every named node for armatures exported without a mesh. */
export function skeletonBones(scene: THREE.Object3D): THREE.Object3D[] {
  const bones: THREE.Object3D[] = [];
  scene.traverse((object) => { if ((object as THREE.Bone).isBone) bones.push(object); });
  if (bones.length) return bones;
  scene.traverse((object) => { if (object !== scene && object.name && !(object as THREE.Mesh).isMesh) bones.push(object); });
  return bones;
}

const world = (object: THREE.Object3D) => object.getWorldPosition(new THREE.Vector3());

/** Name parts, splitting at separators and case changes: "LeftUpLeg" → left, up, leg; "upperarm_l" → upperarm, l. */
function tokens(name: string): string[] {
  return name.replace(/^mixamorig\d*:?/i, "").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/([A-Za-z])(\d)/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

/**
 * Matches a skeleton's bones to humanoid slots. Works from the shape of the
 * skeleton in its rest pose, so it does not depend on any naming scheme.
 */
export function autoMap(scene: THREE.Object3D): BoneMap {
  scene.updateMatrixWorld(true);
  const bones = skeletonBones(scene);
  if (!bones.length) return {};
  const set = new Set(bones);
  const kids = (bone: THREE.Object3D) => bone.children.filter((child) => set.has(child));
  const positions = new Map(bones.map((bone) => [bone, world(bone)]));
  const at = (bone: THREE.Object3D) => positions.get(bone)!;
  const ys = bones.map((bone) => at(bone).y);
  const height = Math.max(...ys) - Math.min(...ys) || 1;
  // How far a bone's descendants reach from it; real limbs reach far, helper and cloth bones do not.
  const reachCache = new Map<THREE.Object3D, number>();
  const reach = (bone: THREE.Object3D): number => {
    if (reachCache.has(bone)) return reachCache.get(bone)!;
    let best = 0;
    for (const child of kids(bone)) best = Math.max(best, at(child).distanceTo(at(bone)) + reach(child));
    reachCache.set(bone, best);
    return best;
  };
  const lowest = new Map<THREE.Object3D, number>(), highest = new Map<THREE.Object3D, number>();
  const extent = (bone: THREE.Object3D): [number, number] => {
    if (lowest.has(bone)) return [lowest.get(bone)!, highest.get(bone)!];
    let low = at(bone).y, high = at(bone).y;
    for (const child of kids(bone)) { const [l, h] = extent(child); low = Math.min(low, l); high = Math.max(high, h); }
    lowest.set(bone, low); highest.set(bone, high);
    return [low, high];
  };
  const significant = (bone: THREE.Object3D) => kids(bone).filter((child) => at(child).distanceTo(at(bone)) + reach(child) > height * 0.12);
  /** Follows the child that reaches furthest, from `bone` to the end of the limb. */
  const path = (bone: THREE.Object3D): THREE.Object3D[] => {
    const chain = [bone];
    for (let current = bone; ;) {
      const next = kids(current).sort((a, b) => (at(b).distanceTo(at(current)) + reach(b)) - (at(a).distanceTo(at(current)) + reach(a)))[0];
      if (!next) return chain;
      chain.push(next);
      current = next;
    }
  };

  // The hips: the first bone, going down from the root, with two chains reaching downward and one upward.
  let hips: THREE.Object3D | null = null;
  const roots = bones.filter((bone) => !set.has(bone.parent as THREE.Object3D));
  const queue = [...roots];
  while (queue.length && !hips) {
    const bone = queue.shift()!;
    const branches = significant(bone);
    const down = branches.filter((child) => extent(child)[0] < at(bone).y - height * 0.25);
    const up = branches.filter((child) => extent(child)[1] > at(bone).y + height * 0.2);
    if (down.length >= 2 && up.length >= 1) hips = bone;
    else queue.push(...kids(bone));
  }
  if (!hips) return {};
  const map: BoneMap = { hips: hips.name };
  const hipsAt = at(hips);
  const branches = significant(hips);
  const legs = branches.filter((child) => extent(child)[0] < hipsAt.y - height * 0.25);
  const torso = branches.filter((child) => !legs.includes(child)).sort((a, b) => extent(b)[1] - extent(a)[1])[0];

  // Facing: feet point forward. Left is up × forward.
  const forward = new THREE.Vector3();
  const legPaths = legs.map((leg) => path(leg));
  for (const chain of legPaths) {
    const end = chain[chain.length - 1], beforeEnd = chain[chain.length - 2];
    if (beforeEnd) forward.add(new THREE.Vector3().subVectors(at(end), at(beforeEnd)).setY(0));
  }
  if (forward.lengthSq() < 1e-8) forward.set(0, 0, 1);
  forward.normalize();
  const left = new THREE.Vector3(0, 1, 0).cross(forward).normalize();
  const sideOf = (chain: THREE.Object3D[]) => (new THREE.Vector3().subVectors(at(chain[chain.length - 1]), hipsAt).dot(left) >= 0 ? "left" : "right");

  /** The two longest bones in a row along a chain: upper and lower arm, or upper and lower leg. */
  const longestPair = (chain: THREE.Object3D[], limit = chain.length) => {
    let best = 0, score = -1;
    for (let i = 0; i + 2 < Math.min(limit, chain.length); i++) {
      const total = at(chain[i]).distanceTo(at(chain[i + 1])) + at(chain[i + 1]).distanceTo(at(chain[i + 2]));
      if (total > score) { score = total; best = i; }
    }
    return best;
  };

  for (const chain of legPaths.slice(0, 2)) {
    const side = sideOf(chain), i = longestPair(chain);
    if (chain.length < 3) continue;
    map[`${side}UpperLeg`] = chain[i].name;
    map[`${side}LowerLeg`] = chain[i + 1].name;
    map[`${side}Foot`] = chain[i + 2].name;
    if (chain[i + 3]) map[`${side}Toes`] = chain[i + 3].name;
  }

  if (torso) {
    // Up the body, always taking the child that reaches highest.
    const chain: THREE.Object3D[] = [];
    for (let current: THREE.Object3D | undefined = torso; current; current = kids(current).sort((a, b) => extent(b)[1] - extent(a)[1])[0]) chain.push(current);
    // End sites (Mixamo's HeadTop_End, Biped's nubs) are leaves named as such; they do not move.
    const endSite = (bone: THREE.Object3D) => !kids(bone).length && /(end|nub|top|site|tip)$/i.test(bone.name.replace(/[_\s.]?\d*$/, ""));
    const real = chain.filter((bone) => !endSite(bone));
    // The head and neck by name where the rig names them (nearly every scheme does), else the top of the chain.
    const named = (word: string) => { for (let i = real.length - 1; i >= 0; i--) if (tokens(real[i].name).includes(word)) return i; return -1; };
    let headIndex = named("head");
    if (headIndex < 0) headIndex = real.length - 1;
    let neckIndex = -1;
    for (let i = headIndex - 1; i >= 0; i--) if (tokens(real[i].name).includes("neck")) { neckIndex = i; break; }
    if (neckIndex < 0) neckIndex = headIndex - 1;
    if (headIndex > 0) map.head = real[headIndex].name;
    if (neckIndex > 0) {
      map.neck = real[neckIndex].name;
      const spine = real.slice(0, neckIndex);
      map.spine = spine[0].name;
      if (spine.length === 2) map.chest = spine[1].name;
      if (spine.length >= 3) { map.chest = spine[Math.floor((spine.length - 1) / 2) || 1].name; map.upperChest = spine[spine.length - 1].name; }
    }
    // The arms: chains branching sideways off the body, from the neck down.
    const lateral = (bone: THREE.Object3D, from: THREE.Object3D) => Math.abs(new THREE.Vector3().subVectors(at(path(bone).slice(-1)[0]), at(from)).dot(left));
    const arms: THREE.Object3D[] = [];
    for (let i = Math.max(0, neckIndex); i >= 0 && arms.length < 2; i--) {
      const joint = real[i];
      const out = significant(joint).filter((child) => !chain.includes(child) && lateral(child, joint) > height * 0.15);
      if (out.length >= 2) arms.push(...out.sort((a, b) => lateral(b, joint) - lateral(a, joint)).slice(0, 2));
    }
    for (const arm of arms) {
      const armPath = path(arm);
      if (armPath.length < 3) continue;
      // Fingers continue the path past the hand; the arm itself is the two longest bones in a row.
      const i = longestPair(armPath, Math.min(armPath.length, 6));
      const side = sideOf(armPath);
      if (i > 0) map[`${side}Shoulder`] = armPath[i - 1].name;
      map[`${side}UpperArm`] = armPath[i].name;
      map[`${side}LowerArm`] = armPath[i + 1].name;
      map[`${side}Hand`] = armPath[i + 2].name;
      // Fingers, by name, among the hand's descendants.
      const hand = armPath[i + 2];
      const below: THREE.Object3D[] = [];
      hand.traverse((object) => { if (object !== hand && set.has(object)) below.push(object); });
      for (const finger of FINGERS) {
        const words = finger === "Little" ? ["little", "pinky", "pinkie"] : [finger.toLowerCase()];
        // Biped numbers fingers from the thumb: Finger0 to Finger4.
        const bipedNumber = String(FINGERS.indexOf(finger));
        const isFinger = (bone: THREE.Object3D) => { const t = tokens(bone.name); const next = t[t.indexOf("finger") + 1] ?? ""; return t.some((word) => words.includes(word)) || (t.includes("finger") && /^\d{1,2}$/.test(next) && next[0] === bipedNumber); };
        const start = below.find((bone) => isFinger(bone) && !isFinger(bone.parent as THREE.Object3D));
        if (!start) continue;
        path(start).filter(isFinger).slice(0, 3).forEach((bone, j) => { map[`${side}${finger}${j + 1}` as Slot] = bone.name; });
      }
    }
  }
  // Animation tracks find bones by name, and the first bone with a name wins (BVH end sites are all
  // "ENDSITE"; Mixamo FBX repeats each bone as its own child). A slot whose bone is not the first of
  // its name cannot be driven, so it is left out.
  for (const slot of SLOTS) {
    const name = map[slot];
    const same = name ? bones.filter((bone) => bone.name === name) : [];
    if (same.length > 1 && !isAncestorChain(same)) delete map[slot];
  }
  return map;
}

/** The first bone with each name, in parent-first order: the one animation tracks drive. */
function firstByName(bones: readonly THREE.Object3D[]): Map<string, THREE.Object3D> {
  const first = new Map<string, THREE.Object3D>();
  for (const bone of bones) if (bone.name && !first.has(bone.name)) first.set(bone.name, bone);
  return first;
}

/** Whether bones sharing a name are copies stacked parent to child (Mixamo FBX), which move as one. */
function isAncestorChain(same: readonly THREE.Object3D[]): boolean {
  for (let i = 1; i < same.length; i++) {
    let parent = same[i].parent, found = false;
    while (parent) { if (same.slice(0, i).includes(parent)) { found = true; break; } parent = parent.parent; }
    if (!found) return false;
  }
  return true;
}

/** What retargeting needs to know about a skeleton in its rest pose. */
interface RestRig {
  bones: Map<Slot, THREE.Object3D>;
  position: Map<Slot, THREE.Vector3>;
  rotation: Map<Slot, THREE.Quaternion>;
  /** Hip height above the lowest foot joint, for scaling root motion. */
  legLength: number;
  /** World axes of the character: left, up, forward. */
  frame: THREE.Matrix4;
}

function restRig(scene: THREE.Object3D, map: BoneMap): RestRig {
  scene.updateMatrixWorld(true);
  const byName = firstByName(skeletonBones(scene));
  const bones = new Map<Slot, THREE.Object3D>(), position = new Map<Slot, THREE.Vector3>(), rotation = new Map<Slot, THREE.Quaternion>();
  for (const slot of SLOTS) {
    const bone = map[slot] ? byName.get(map[slot]!) : undefined;
    if (!bone) continue;
    bones.set(slot, bone);
    position.set(slot, world(bone));
    rotation.set(slot, bone.getWorldQuaternion(new THREE.Quaternion()));
  }
  const hips = position.get("hips") ?? new THREE.Vector3();
  const feet = (["leftFoot", "rightFoot", "leftToes", "rightToes", "leftLowerLeg", "rightLowerLeg"] as const).map((slot) => position.get(slot)).filter((value): value is THREE.Vector3 => !!value);
  const legLength = feet.length ? hips.y - Math.min(...feet.map((foot) => foot.y)) : hips.y;
  // Forward from the feet, else from the hips' left-right line; left from up × forward.
  const forward = new THREE.Vector3();
  for (const [foot, toe] of [["leftFoot", "leftToes"], ["rightFoot", "rightToes"]] as const) {
    const a = position.get(foot), b = position.get(toe);
    if (a && b) forward.add(new THREE.Vector3().subVectors(b, a).setY(0));
  }
  const leftHip = position.get("leftUpperLeg"), rightHip = position.get("rightUpperLeg");
  if (forward.lengthSq() < 1e-8 && leftHip && rightHip) forward.copy(new THREE.Vector3().subVectors(leftHip, rightHip).cross(new THREE.Vector3(0, 1, 0)).multiplyScalar(-1));
  if (forward.lengthSq() < 1e-8) forward.set(0, 0, 1);
  forward.setY(0).normalize();
  const up = new THREE.Vector3(0, 1, 0), left = up.clone().cross(forward).normalize();
  return { bones, position, rotation, legLength: legLength > 1e-6 ? legLength : 1, frame: new THREE.Matrix4().makeBasis(left, up, forward) };
}

export interface RetargetOptions {
  /** Samples per second of the baked animation. */
  fps?: number;
}

export interface RetargetResult {
  clip: THREE.AnimationClip;
  /** Slots that moved over. */
  slots: Slot[];
}

/**
 * Plays `clip` on the source skeleton and bakes the same motion onto the
 * target skeleton, sampled `fps` times a second. Both scenes must be in
 * their rest poses; they are posed while sampling and put back afterwards.
 */
export function retargetClip(source: THREE.Object3D, clip: THREE.AnimationClip, sourceMap: BoneMap, target: THREE.Object3D, targetMap: BoneMap, options: RetargetOptions = {}): RetargetResult {
  const fps = options.fps ?? 30;
  const sourceRest = restRig(source, sourceMap), targetRest = restRig(target, targetMap);
  const slots = SLOTS.filter((slot) => sourceRest.bones.has(slot) && targetRest.bones.has(slot));
  if (!slots.includes("hips")) throw new Error("Both skeletons need their hips matched.");
  // Turns source world directions into the target's: the source's facing frame onto the target's.
  const facing = new THREE.Quaternion().setFromRotationMatrix(targetRest.frame.clone().multiply(sourceRest.frame.clone().invert()));
  const facingInverse = facing.clone().invert();
  // Lining up rest poses: the turn that points each target bone the way the source bone points.
  const align = new Map<Slot, THREE.Quaternion>();
  for (const slot of slots) {
    const aims = (AIM[slot] ?? []).filter((aim) => sourceRest.position.has(aim) && targetRest.position.has(aim));
    if (slot === "hips" || !aims.length) continue;
    const from = new THREE.Vector3().subVectors(targetRest.position.get(aims[0])!, targetRest.position.get(slot)!);
    const to = new THREE.Vector3().subVectors(sourceRest.position.get(aims[0])!, sourceRest.position.get(slot)!).applyQuaternion(facing);
    if (from.lengthSq() < 1e-12 || to.lengthSq() < 1e-12) continue;
    align.set(slot, new THREE.Quaternion().setFromUnitVectors(from.normalize(), to.normalize()));
  }
  const alignment = (slot: Slot): THREE.Quaternion => align.get(slot) ?? (PARENT_SLOT[slot] ? alignment(PARENT_SLOT[slot]!) : new THREE.Quaternion());
  const restInverse = new Map(slots.map((slot) => [slot, sourceRest.rotation.get(slot)!.clone().invert()]));
  const goal = new Map(slots.map((slot) => [slot, alignment(slot).clone().multiply(targetRest.rotation.get(slot)!)]));

  // Target bones in parent-first order, with their rest local rotations.
  const targetBones = skeletonBones(target);
  const order: THREE.Object3D[] = [];
  target.traverse((object) => { if (targetBones.includes(object)) order.push(object); });
  const restLocal = new Map(order.map((bone) => [bone, bone.quaternion.clone()]));
  const slotOf = new Map(slots.map((slot) => [targetRest.bones.get(slot)!, slot]));
  const moving = order.filter((bone) => slotOf.has(bone) || [...slotOf.keys()].some((mapped) => { let p = mapped.parent; while (p) { if (p === bone) return true; p = p.parent; } return false; }));

  const ratio = targetRest.legLength / sourceRest.legLength;
  const hipsBone = targetRest.bones.get("hips")!, hipsParent = hipsBone.parent;
  const parentInverse = hipsParent ? hipsParent.matrixWorld.clone().invert() : new THREE.Matrix4();
  const targetHipsRest = targetRest.position.get("hips")!;

  const count = Math.max(2, Math.round(clip.duration * fps) + 1);
  const times: number[] = [], quaternions = new Map<THREE.Object3D, number[]>(order.map((bone) => [bone, []])), hips: number[] = [];
  const sourceSaved = skeletonBones(source).map((bone) => [bone, bone.position.clone(), bone.quaternion.clone(), bone.scale.clone()] as const);
  const mixer = new THREE.AnimationMixer(source);
  const action = mixer.clipAction(clip);
  // Played once and held, so sampling at the very end shows the last frame rather than wrapping to the first.
  action.setLoop(THREE.LoopOnce, 1);
  action.clampWhenFinished = true;
  action.play();
  const worldRotation = new Map<THREE.Object3D, THREE.Quaternion>();
  const sourceNow = new THREE.Quaternion(), delta = new THREE.Quaternion(), want = new THREE.Quaternion(), parentWorld = new THREE.Quaternion();
  try {
    // Where the motion's ground is and where its hips start. Most rest poses stand on the motion's
    // ground at its start; motion capture (BVH) rests with the hips at the origin instead, and
    // stores where the performer really was, so its ground and start come from the motion itself.
    const sourceHips = sourceRest.bones.get("hips")!;
    const feet = (["leftFoot", "rightFoot", "leftToes", "rightToes"] as const).filter((slot) => sourceRest.bones.has(slot)).map((slot) => sourceRest.bones.get(slot)!);
    const restGround = sourceRest.position.get("hips")!.y - sourceRest.legLength;
    let motionGround = Infinity;
    const first = new THREE.Vector3();
    // Reset before each sample: a play-once action that reached its end stays paused there otherwise.
    const at = (time: number) => { action.reset(); mixer.setTime(time); source.updateMatrixWorld(true); };
    for (let i = 0; i <= 24; i++) {
      at((clip.duration * i) / 24);
      if (i === 0) first.copy(world(sourceHips));
      for (const foot of feet) motionGround = Math.min(motionGround, world(foot).y);
    }
    const apart = sourceRest.legLength * 0.5;
    const ground = Number.isFinite(motionGround) && Math.abs(motionGround - restGround) > apart ? motionGround : restGround;
    const restHips = sourceRest.position.get("hips")!;
    const origin = Math.hypot(first.x - restHips.x, first.z - restHips.z) > apart ? first.clone() : restHips.clone();
    const targetGround = targetHipsRest.y - targetRest.legLength;
    for (let i = 0; i < count; i++) {
      const time = Math.min(clip.duration, i / fps);
      times.push(time);
      at(time);
      worldRotation.clear();
      for (const bone of order) {
        const parent = bone.parent;
        if (parent && worldRotation.has(parent)) parentWorld.copy(worldRotation.get(parent)!);
        else if (parent) parent.getWorldQuaternion(parentWorld);
        else parentWorld.identity();
        const slot = slotOf.get(bone);
        let local: THREE.Quaternion;
        if (slot) {
          // The source bone's turn from rest, in the target's world, applied to the lined-up target rest.
          sourceRest.bones.get(slot)!.getWorldQuaternion(sourceNow);
          delta.copy(sourceNow).multiply(restInverse.get(slot)!);
          delta.premultiply(facing).multiply(facingInverse);
          want.copy(delta).multiply(goal.get(slot)!);
          local = parentWorld.clone().invert().multiply(want).normalize();
        } else local = restLocal.get(bone)!;
        worldRotation.set(bone, parentWorld.clone().multiply(local));
        quaternions.get(bone)!.push(local.x, local.y, local.z, local.w);
      }
      // The hips move as the source's do, scaled by leg length: height above the ground, and travel
      // from the start turned to the target's facing.
      const now = world(sourceHips);
      const travel = new THREE.Vector3(now.x - origin.x, 0, now.z - origin.z).applyQuaternion(facing).multiplyScalar(ratio);
      const moved = new THREE.Vector3(targetHipsRest.x + travel.x, targetGround + (now.y - ground) * ratio, targetHipsRest.z + travel.z).applyMatrix4(parentInverse);
      hips.push(moved.x, moved.y, moved.z);
    }
  } finally {
    action.stop();
    mixer.uncacheRoot(source);
    for (const [bone, position, quaternion, scale] of sourceSaved) { bone.position.copy(position); bone.quaternion.copy(quaternion); bone.scale.copy(scale); }
    source.updateMatrixWorld(true);
  }
  const tracks: THREE.KeyframeTrack[] = [new THREE.VectorKeyframeTrack(`${hipsBone.name}.position`, times, hips)];
  const driven = firstByName(order);
  for (const bone of moving) if (bone.name && driven.get(bone.name) === bone) tracks.push(new THREE.QuaternionKeyframeTrack(`${bone.name}.quaternion`, times, quaternions.get(bone)!));
  return { clip: new THREE.AnimationClip(clip.name, clip.duration, tracks), slots };
}

/** A BVH motion capture file as a skeleton and its animation. */
export function readBvh(text: string): { scene: THREE.Group; clip: THREE.AnimationClip } {
  let result: ReturnType<BVHLoader["parse"]>;
  try { result = new BVHLoader().parse(text); }
  catch { throw new Error("This BVH file could not be read. It may be damaged or use an unusual layout."); }
  const scene = new THREE.Group();
  scene.add(result.skeleton.bones[0]);
  scene.updateMatrixWorld(true);
  return { scene, clip: result.clip };
}
