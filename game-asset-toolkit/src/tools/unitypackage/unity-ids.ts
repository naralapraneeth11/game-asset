/**
 * Which object inside an imported model a Unity `fileID` names.
 *
 * Unity names a model's meshes, materials, GameObjects and components in
 * three ways, newest first: the `.meta`'s `internalIDToNameTable`; the
 * legacy `fileIDToRecycleName` (class ID × 100000 + 2 × index); and, when
 * neither lists it, a hash: the signed xxHash64 of
 * `Type:<Class>-><Name><n>`, where n counts earlier objects of that class
 * with the same name. The hash was confirmed against real prefabs.
 */

import { list, map, str, type YamlMap } from "./unity-yaml";

// BigInt literals need ES2020; the project targets lower, so constants are built at load.
const big = (value: string | number) => BigInt(value);
const PRIME1 = big("0x9E3779B185EBCA87"), PRIME2 = big("0xC2B2AE3D27D4EB4F"), PRIME3 = big("0x165667B19E3779F9"), PRIME4 = big("0x85EBCA77C2B2AE63"), PRIME5 = big("0x27D4EB2F165667C5");
const MASK = big("0xFFFFFFFFFFFFFFFF");
const [B0, B1, B7, B8, B11, B12, B18, B23, B27, B29, B31, B32, B33, B64] = [0, 1, 7, 8, 11, 12, 18, 23, 27, 29, 31, 32, 33, 64].map(big);
const rotl = (x: bigint, r: bigint) => ((x << r) | (x >> (B64 - r))) & MASK;
const round = (acc: bigint, input: bigint) => (rotl((acc + input * PRIME2) & MASK, B31) * PRIME1) & MASK;
const merge = (acc: bigint, value: bigint) => ((((acc ^ round(B0, value)) * PRIME1) & MASK) + PRIME4) & MASK;

function u64(bytes: Uint8Array, at: number): bigint {
  let value = B0;
  for (let i = 7; i >= 0; i--) value = (value << B8) | big(bytes[at + i]);
  return value;
}
function u32(bytes: Uint8Array, at: number): bigint {
  return big(bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16)) + big(bytes[at + 3]) * big(0x1000000);
}

/** xxHash64 with seed 0, as an unsigned BigInt. */
export function xxhash64(bytes: Uint8Array): bigint {
  const length = bytes.length;
  let at = 0, hash: bigint;
  if (length >= 32) {
    let v1 = (PRIME1 + PRIME2) & MASK, v2 = PRIME2, v3 = B0, v4 = (MASK + B1 - PRIME1) & MASK;
    while (at + 32 <= length) {
      v1 = round(v1, u64(bytes, at)); v2 = round(v2, u64(bytes, at + 8)); v3 = round(v3, u64(bytes, at + 16)); v4 = round(v4, u64(bytes, at + 24));
      at += 32;
    }
    hash = (rotl(v1, B1) + rotl(v2, B7) + rotl(v3, B12) + rotl(v4, B18)) & MASK;
    hash = merge(hash, v1); hash = merge(hash, v2); hash = merge(hash, v3); hash = merge(hash, v4);
  } else hash = PRIME5;
  hash = (hash + big(length)) & MASK;
  while (at + 8 <= length) { hash = (((rotl(hash ^ round(B0, u64(bytes, at)), B27) * PRIME1) & MASK) + PRIME4) & MASK; at += 8; }
  if (at + 4 <= length) { hash = (((rotl(hash ^ ((u32(bytes, at) * PRIME1) & MASK), B23) * PRIME2) & MASK) + PRIME3) & MASK; at += 4; }
  while (at < length) { hash = (rotl(hash ^ ((big(bytes[at]) * PRIME5) & MASK), B11) * PRIME1) & MASK; at++; }
  hash ^= hash >> B33; hash = (hash * PRIME2) & MASK;
  hash ^= hash >> B29; hash = (hash * PRIME3) & MASK;
  hash ^= hash >> B32;
  return hash;
}

/** Unity's generated fileID for the `index`-th object of `type` named `name`, as a decimal string. */
export function hashedFileId(type: string, name: string, index = 0): string {
  const value = xxhash64(new TextEncoder().encode(`Type:${type}->${name}${index}`));
  return BigInt.asIntN(64, value).toString();
}

/** Unity class IDs of objects inside models. */
export const CLASS = { GameObject: 1, Transform: 4, Material: 21, MeshRenderer: 23, MeshFilter: 33, Mesh: 43, AnimationClip: 74, Avatar: 90, SkinnedMeshRenderer: 137 } as const;
export type ModelClass = keyof typeof CLASS;
const CLASS_NAMES = new Map<number, ModelClass>(Object.entries(CLASS).map(([name, id]) => [id, name as ModelClass]));

/** Names of the objects a model holds, in Unity's import order. */
export interface ModelNames {
  /** Node names, depth first: each becomes a GameObject and Transform, and a renderer and filter (or skinned renderer) if it has a mesh. */
  nodes: { name: string; mesh: boolean; skinned: boolean }[];
  materials: string[];
}

export interface ModelObject { type: ModelClass; name: string; index: number }

/** Resolves fileIDs inside one model, from its `.meta` and its object names. */
export class ModelIds {
  private readonly known = new Map<string, ModelObject>();

  constructor(importer: YamlMap, names: ModelNames) {
    const counts = new Map<string, number>();
    const add = (type: ModelClass, name: string) => {
      const key = `${type}\u0000${name}`;
      const index = counts.get(key) ?? 0;
      counts.set(key, index + 1);
      this.known.set(hashedFileId(type, name, index), { type, name, index });
    };
    for (const node of names.nodes) {
      add("GameObject", node.name); add("Transform", node.name);
      if (node.mesh) {
        add("Mesh", node.name);
        if (node.skinned) add("SkinnedMeshRenderer", node.name);
        else { add("MeshRenderer", node.name); add("MeshFilter", node.name); }
      }
    }
    for (const material of names.materials) add("Material", material);
    // Explicit tables win over hashes.
    for (const [id, name] of Object.entries(map(importer.fileIDToRecycleName))) {
      const type = CLASS_NAMES.get(Math.floor(Number(id) / 100000));
      if (type) this.known.set(id, { type, name: str(name), index: 0 });
    }
    for (const entry of list(importer.internalIDToNameTable)) {
      const pair = map(entry);
      for (const [classId, id] of Object.entries(map(pair.first))) {
        const type = CLASS_NAMES.get(Number(classId));
        if (type) this.known.set(str(id), { type, name: str(pair.second), index: 0 });
      }
    }
  }

  /** The object a fileID names, or null if it isn't one this model has. */
  find(fileId: string): ModelObject | null {
    return this.known.get(fileId) ?? null;
  }
}
