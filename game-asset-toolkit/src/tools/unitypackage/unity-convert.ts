/**
 * Unity models, prefabs and scenes from a .unitypackage, as three.js
 * scenes with their Unity materials, for GLB export. Loaded on demand with
 * the 3D viewer.
 *
 * Coordinates: Unity is left-handed and glTF right-handed, both Y up.
 * Unity's model importers mirror X to get from one to the other, so a
 * Unity position (x, y, z) is (-x, y, z) here and a rotation (x, y, z, w)
 * is (x, -y, -z, w). Model files load in their own right-handed frame
 * (three.js matches the file), scaled to meters as Unity scales them.
 */

import * as THREE from "three";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import { clone as cloneWithSkeletons } from "three/addons/utils/SkeletonUtils.js";
import { asLoadedModel, loadFiles, restCopy, toStandardMaterial, type LoadedModel } from "../3d-converter/viewer";
import { ModelIds, type ModelNames, type ModelObject } from "./unity-ids";
import { materialSpec, textureImport, type MaterialSpec, type TextureImport, type TextureSlot } from "./unity-material";
import { list, map, num, parseUnityYaml, parseYaml, quat, ref, str, vec3, type UnityDocument, type UnityRef, type YamlMap } from "./unity-yaml";
import { extensionOf, type PackageAsset } from "./unitypackage";

export interface ConvertOptions {
  /** Keep only the most detailed level of LOD groups and _LOD1+ meshes. */
  lod0Only: boolean;
}
export const CONVERT_DEFAULTS: ConvertOptions = { lod0Only: true };

export interface Converted {
  root: THREE.Object3D;
  animations: THREE.AnimationClip[];
  /** What was left out or approximated, for the person to know. */
  notes: string[];
  meshes: number;
  materials: number;
}

/** Decodes an image file (TGA, PSD, TIFF, or anything the browser reads) to a bitmap. */
export type ImageDecoder = (blob: Blob, name: string) => Promise<ImageBitmap | null>;

const BUILTIN_MESHES = "0000000000000000e000000000000000";
const BUILTIN_EXTRA = "0000000000000000f000000000000000";
const BROWSER_IMAGES = new Set(["png", "jpg", "jpeg", "gif", "bmp", "webp"]);
const MODEL_FILES = new Set(["fbx", "obj", "gltf", "glb", "stl", "ply"]);

/* ------------------------------------------------------------- Transforms */

const toThreePosition = ([x, y, z]: [number, number, number]) => new THREE.Vector3(-x, y, z);
const toThreeQuaternion = ([x, y, z, w]: [number, number, number, number]) => new THREE.Quaternion(x, -y, -z, w);

/** A Unity local transform, kept in Unity's terms while overrides are applied. */
interface UnityTransform { position: [number, number, number]; rotation: [number, number, number, number]; scale: [number, number, number] }

function applyTransform(node: THREE.Object3D, t: UnityTransform, positionScale = 1) {
  node.position.copy(toThreePosition(t.position)).multiplyScalar(1 / positionScale);
  node.quaternion.copy(toThreeQuaternion(t.rotation)).normalize();
  node.scale.set(...t.scale);
}

function readTransform(node: THREE.Object3D, positionScale = 1): UnityTransform {
  return {
    position: [-node.position.x * positionScale, node.position.y * positionScale, node.position.z * positionScale],
    rotation: [node.quaternion.x, -node.quaternion.y, -node.quaternion.z, node.quaternion.w],
    scale: [node.scale.x, node.scale.y, node.scale.z],
  };
}

/* ------------------------------------------------------------- Primitives */

/** Unity's built-in meshes, at Unity's sizes (all symmetric in X, so mirroring leaves them as they are). */
function primitive(fileId: string): THREE.BufferGeometry | null {
  switch (fileId) {
    case "10202": return new THREE.BoxGeometry(1, 1, 1);
    case "10206": return new THREE.CylinderGeometry(0.5, 0.5, 2, 24);
    case "10207": return new THREE.SphereGeometry(0.5, 32, 16);
    case "10208": return new THREE.CapsuleGeometry(0.5, 1, 8, 24);
    case "10209": return new THREE.PlaneGeometry(10, 10, 10, 10).rotateX(-Math.PI / 2);
    // Unity's quad faces -Z.
    case "10210": return new THREE.PlaneGeometry(1, 1).rotateY(Math.PI);
    default: return null;
  }
}

/* ---------------------------------------------------------------- Models */

interface ModelEntry {
  asset: PackageAsset;
  loaded: LoadedModel;
  ids: ModelIds;
  importer: YamlMap;
  /** File units to meters, as Unity imports the file. */
  scale: number;
  /** Unity folds a single top node into the model's root GameObject. */
  collapsed: boolean;
  /** Names Unity may use for the root GameObject and Transform. */
  rootNames: Set<string>;
  /** Embedded materials by name. */
  embedded: Map<string, THREE.Material>;
}

/** Where a fileID in a converted file points: a node, and for renderers the mesh to restyle. */
interface Target { node: THREE.Object3D; kind: "object" | "renderer" | "filter"; positionScale: number }

interface Built {
  roots: THREE.Object3D[];
  targets: Map<string, Target>;
}

const DEPTH_LIMIT = 12;

export class UnityConverter {
  private readonly assets: Map<string, PackageAsset>;
  private readonly all: readonly PackageAsset[];
  private readonly decode: ImageDecoder;
  private readonly options: ConvertOptions;
  private readonly texts = new Map<string, Promise<string | null>>();
  private readonly models = new Map<string, Promise<ModelEntry | null>>();
  private readonly materials = new Map<string, Promise<THREE.Material | null>>();
  private readonly images = new Map<string, Promise<HTMLCanvasElement | null>>();
  private readonly textures = new Map<string, Promise<THREE.Texture | null>>();
  private readonly geometries = new Map<string, THREE.BufferGeometry>();
  private notes = new Set<string>();
  private defaultMaterial: THREE.MeshStandardMaterial | null = null;

  constructor(assets: readonly PackageAsset[], decode: ImageDecoder, options: ConvertOptions = CONVERT_DEFAULTS) {
    this.all = assets;
    this.assets = new Map(assets.filter((asset) => !asset.folder).map((asset) => [asset.id, asset]));
    this.decode = decode;
    this.options = options;
  }

  private note(text: string) { this.notes.add(text); }

  private text(blob: Blob | null, key: string): Promise<string | null> {
    if (!blob) return Promise.resolve(null);
    if (!this.texts.has(key)) this.texts.set(key, blob.text().then((text) => text, () => null));
    return this.texts.get(key)!;
  }
  private metaText(asset: PackageAsset) { return this.text(asset.meta, `${asset.id}.meta`); }
  private assetText(asset: PackageAsset) { return this.text(asset.data, asset.id); }

  /* ------------------------------------------------------------ Textures */

  private image(asset: PackageAsset, maxSize: number): Promise<HTMLCanvasElement | null> {
    const key = `${asset.id}@${maxSize}`;
    if (!this.images.has(key)) {
      this.images.set(key, (async () => {
        if (!asset.data) return null;
        let bitmap: ImageBitmap | null = null;
        try {
          bitmap = BROWSER_IMAGES.has(extensionOf(asset.name)) ? await createImageBitmap(asset.data, { colorSpaceConversion: "none", premultiplyAlpha: "none" }) : await this.decode(asset.data, asset.name);
        } catch { bitmap = null; }
        if (!bitmap) { this.note(`The texture ${asset.name} couldn’t be read, so it was left out.`); return null; }
        // Unity shrinks textures larger than the import's max size.
        const fit = Math.min(1, maxSize / Math.max(bitmap.width, bitmap.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(bitmap.width * fit)); canvas.height = Math.max(1, Math.round(bitmap.height * fit));
        const context = canvas.getContext("2d", { willReadFrequently: true })!;
        context.imageSmoothingQuality = "high";
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        bitmap.close();
        return canvas;
      })());
    }
    return this.images.get(key)!;
  }

  private async importOf(asset: PackageAsset): Promise<TextureImport> {
    return textureImport(await this.metaText(asset), parseYaml);
  }

  private finish(texture: THREE.Texture, settings: TextureImport, slot: TextureSlot | null, color: boolean, jpeg: boolean) {
    texture.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    const wrap = settings.wrap === "clamp" ? THREE.ClampToEdgeWrapping : settings.wrap === "mirror" ? THREE.MirroredRepeatWrapping : THREE.RepeatWrapping;
    texture.wrapS = texture.wrapT = wrap;
    if (settings.point) { texture.magFilter = THREE.NearestFilter; texture.minFilter = THREE.NearestMipmapNearestFilter; }
    if (slot) { texture.repeat.set(slot.scale[0], slot.scale[1]); texture.offset.set(slot.offset[0], slot.offset[1]); }
    texture.userData.mimeType = jpeg ? "image/jpeg" : "image/png";
    texture.needsUpdate = true;
  }

  /** A texture as Unity would sample it, optionally with its pixels rewritten. */
  private texture(slot: TextureSlot, use: "color" | "data", transform?: { key: string; pixels: (data: Uint8ClampedArray, other: Uint8ClampedArray | null) => void; other?: TextureSlot | null }): Promise<THREE.Texture | null> {
    const key = `${slot.guid}|${use}|${slot.scale}|${slot.offset}|${transform?.key ?? ""}|${transform?.other?.guid ?? ""}`;
    if (!this.textures.has(key)) {
      this.textures.set(key, (async () => {
        const asset = this.assets.get(slot.guid);
        if (!asset?.data) { this.note("Some textures the materials use aren’t in the package, so those maps were left out."); return null; }
        const settings = await this.importOf(asset);
        const source = await this.image(asset, settings.maxSize);
        if (!source) return null;
        let canvas = source;
        if (transform) {
          canvas = document.createElement("canvas");
          canvas.width = source.width; canvas.height = source.height;
          const context = canvas.getContext("2d", { willReadFrequently: true })!;
          context.drawImage(source, 0, 0);
          const data = context.getImageData(0, 0, canvas.width, canvas.height);
          let other: Uint8ClampedArray | null = null;
          const otherAsset = transform.other ? this.assets.get(transform.other.guid) : null;
          if (otherAsset) {
            const otherCanvas = await this.image(otherAsset, (await this.importOf(otherAsset)).maxSize);
            if (otherCanvas) {
              const scratch = document.createElement("canvas");
              scratch.width = canvas.width; scratch.height = canvas.height;
              const sc = scratch.getContext("2d", { willReadFrequently: true })!;
              sc.drawImage(otherCanvas, 0, 0, canvas.width, canvas.height);
              other = sc.getImageData(0, 0, canvas.width, canvas.height).data;
            }
          }
          transform.pixels(data.data, other);
          context.putImageData(data, 0, 0);
        }
        const texture = new THREE.CanvasTexture(canvas);
        texture.name = asset.name.replace(/\.[^.]+$/, "");
        const jpeg = !transform && /\.jpe?g$/i.test(asset.name);
        this.finish(texture, settings, slot, use === "color", jpeg);
        return texture;
      })());
    }
    return this.textures.get(key)!;
  }

  /* ----------------------------------------------------------- Materials */

  private async shaderName(guid: string): Promise<string | null> {
    return this.assets.get(guid)?.name ?? null;
  }

  private fallback(): THREE.MeshStandardMaterial {
    this.defaultMaterial ??= new THREE.MeshStandardMaterial({ name: "Default-Material", color: 0xffffff, roughness: 0.5, metalness: 0 });
    return this.defaultMaterial;
  }

  /** A `.mat` from the package as a three.js material, or null when it isn't one. */
  material(guid: string): Promise<THREE.Material | null> {
    if (!this.materials.has(guid)) {
      this.materials.set(guid, (async () => {
        const asset = this.assets.get(guid);
        if (!asset || extensionOf(asset.name) !== "mat") return null;
        const text = await this.assetText(asset);
        if (!text || !text.startsWith("%YAML")) { this.note(`${asset.name} is saved in Unity’s binary format, so a plain material stands in for it.`); return this.fallback(); }
        const names = new Map<string, string>();
        for (const other of this.all) if (/\.(shader|shadergraph)$/i.test(other.name)) names.set(other.id, other.name);
        const spec = materialSpec(text, (g) => names.get(g) ?? null);
        if (!spec) return this.fallback();
        return this.build(spec);
      })());
    }
    return this.materials.get(guid)!;
  }

  private async build(spec: MaterialSpec): Promise<THREE.Material> {
    const base = new THREE.Color().setRGB(spec.color[0], spec.color[1], spec.color[2], THREE.SRGBColorSpace);
    const map = spec.baseMap ? await this.texture(spec.baseMap, "color") : null;
    const transparent = spec.alpha === "blend";
    const common = { name: spec.name, color: base, map, transparent, opacity: transparent ? spec.color[3] : 1, alphaTest: spec.alpha === "mask" ? spec.cutoff : 0, side: spec.doubleSided ? THREE.DoubleSide : THREE.FrontSide };
    if (spec.workflow === "unlit") return new THREE.MeshBasicMaterial(common);

    const material = new THREE.MeshStandardMaterial({ ...common, metalness: spec.metallic, roughness: spec.workflow === "roughness" ? spec.smoothness : 1 - spec.smoothness });
    if (spec.normalMap) {
      const flip = (await this.importOf(this.assets.get(spec.normalMap.guid) ?? ({} as PackageAsset)).catch(() => null))?.flipGreen;
      material.normalMap = await this.texture(spec.normalMap, "data", flip ? { key: "flip-green", pixels: (d) => { for (let i = 1; i < d.length; i += 4) d[i] = 255 - d[i]; } } : undefined);
      material.normalScale.set(spec.normalScale, spec.normalScale);
    }
    // glTF wants roughness in G and metallic in B; Unity keeps metallic in R and smoothness in A (or the base map's A).
    if (spec.maskMap) {
      const { metallic: [m0, m1], smoothness: [s0, s1], occlusion: [o0, o1] } = spec.maskRemap;
      const orm = await this.texture(spec.maskMap, "data", { key: `mask-${m0}-${m1}-${s0}-${s1}-${o0}-${o1}`, pixels: (d) => {
        for (let i = 0; i < d.length; i += 4) {
          const metal = m0 + (m1 - m0) * d[i] / 255, ao = o0 + (o1 - o0) * d[i + 1] / 255, smooth = s0 + (s1 - s0) * d[i + 3] / 255;
          d[i] = ao * 255; d[i + 1] = (1 - smooth) * 255; d[i + 2] = metal * 255; d[i + 3] = 255;
        }
      } });
      if (orm) { material.aoMap = orm; material.roughnessMap = orm; material.metalnessMap = orm; material.roughness = 1; material.metalness = 1; }
    } else if (spec.metallicMap) {
      const scale = spec.smoothnessScale, albedo = spec.smoothnessSource === "albedo" ? spec.baseMap : null;
      const workflow = spec.workflow;
      const packed = await this.texture(spec.metallicMap, "data", { key: `mr-${workflow}-${scale}-${!!albedo}`, other: albedo, pixels: (d, other) => {
        for (let i = 0; i < d.length; i += 4) {
          if (workflow === "roughness") { d[i + 2] = 255; d[i + 1] = d[i]; d[i] = 255; d[i + 3] = 255; continue; }
          const smooth = (other ? other[i + 3] : d[i + 3]) / 255 * scale;
          const metal = workflow === "metallic" ? d[i] : 0;
          d[i] = 255; d[i + 1] = (1 - smooth) * 255; d[i + 2] = metal; d[i + 3] = 255;
        }
      } });
      if (packed) {
        material.roughnessMap = packed; material.metalnessMap = packed;
        if (workflow === "roughness") material.roughness = 1; else { material.roughness = 1; material.metalness = workflow === "metallic" ? 1 : 0; }
      }
    } else if (spec.smoothnessSource === "albedo" && spec.baseMap && spec.workflow !== "roughness") {
      const smooth = spec.smoothnessScale;
      const packed = await this.texture(spec.baseMap, "data", { key: `albedo-smooth-${smooth}`, pixels: (d) => {
        for (let i = 0; i < d.length; i += 4) { const s = d[i + 3] / 255 * smooth; d[i] = 255; d[i + 1] = (1 - s) * 255; d[i + 2] = 255; d[i + 3] = 255; }
      } });
      if (packed) { material.roughnessMap = packed; material.roughness = 1; }
    }
    if (spec.occlusionMap && !spec.maskMap) {
      // Unity reads occlusion from G; glTF from R.
      material.aoMap = await this.texture(spec.occlusionMap, "data", { key: "ao-g", pixels: (d) => { for (let i = 0; i < d.length; i += 4) { d[i] = d[i + 1]; d[i + 2] = d[i + 1]; d[i + 3] = 255; } } });
      material.aoMapIntensity = spec.occlusionStrength;
    }
    const [er, eg, eb] = spec.emission;
    const peak = Math.max(er, eg, eb);
    if (peak > 0) {
      material.emissive.setRGB(er / Math.max(1, peak), eg / Math.max(1, peak), eb / Math.max(1, peak), THREE.SRGBColorSpace);
      material.emissiveIntensity = Math.max(1, peak);
      if (spec.emissionMap) material.emissiveMap = await this.texture(spec.emissionMap, "color");
    }
    if (spec.workflow === "specular") this.note("Some materials use Unity’s specular setup; they were converted to metallic with no metal, which looks close but not identical.");
    if (!["Standard", "Standard (Specular setup)", "Autodesk Interactive", "URP Lit", "URP Simple Lit", "HDRP Lit"].includes(spec.shader)) this.note(`Materials using the ${spec.shader} shader were converted from their color and texture settings; custom shader effects don’t carry over.`);
    return material;
  }

  /* -------------------------------------------------------------- Models */

  /** The textures and companion files a model file may name, nearest folders first. */
  private companions(asset: PackageAsset): PackageAsset[] {
    const folder = asset.path.toLowerCase().split("/").slice(0, -1);
    const closeness = (other: PackageAsset) => { const parts = other.path.toLowerCase().split("/"); let i = 0; while (i < folder.length && i < parts.length - 1 && parts[i] === folder[i]) i++; return i; };
    return this.all.filter((other) => other.data && other !== asset && (BROWSER_IMAGES.has(extensionOf(other.name)) || extensionOf(other.name) === "tga" || (/\.(mtl|bin)$/i.test(other.name) && closeness(other) === folder.length)))
      .sort((a, b) => closeness(b) - closeness(a));
  }

  /** PSD and TIFF textures a model file names, decoded to PNG files under their original names. */
  private async namedImages(asset: PackageAsset): Promise<File[]> {
    if (!asset.data) return [];
    const text = new TextDecoder("latin1").decode(await asset.data.slice(0, 64 * 1024 * 1024).arrayBuffer()).toLowerCase();
    const folder = asset.path.toLowerCase().split("/").slice(0, -1);
    const closeness = (other: PackageAsset) => { const parts = other.path.toLowerCase().split("/"); let i = 0; while (i < folder.length && i < parts.length - 1 && parts[i] === folder[i]) i++; return i; };
    const wanted = this.all.filter((other) => other.data && /\.(psd|psb|tif|tiff)$/i.test(other.name) && text.includes(other.name.toLowerCase())).sort((a, b) => closeness(b) - closeness(a));
    const seen = new Set<string>(), out: File[] = [];
    for (const image of wanted) {
      if (seen.has(image.name.toLowerCase())) continue;
      seen.add(image.name.toLowerCase());
      const canvas = await this.image(image, 8192);
      const png = canvas ? await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png")) : null;
      if (png) out.push(new File([png], image.name, { type: "image/png" }));
    }
    return out;
  }

  model(guid: string): Promise<ModelEntry | null> {
    if (!this.models.has(guid)) {
      this.models.set(guid, (async () => {
        const asset = this.assets.get(guid);
        if (!asset?.data || !MODEL_FILES.has(extensionOf(asset.name))) return null;
        const files = [new File([asset.data], asset.name), ...this.companions(asset).map((other) => new File([other.data!], other.name))];
        // Browsers can't read PSD or TIFF: the ones the model names go in as PNGs under their own names.
        for (const extra of await this.namedImages(asset)) files.splice(1, 0, extra);
        let loaded: LoadedModel;
        try { loaded = await loadFiles(files); } catch (error) {
          this.note(`${asset.name} couldn’t be read${error instanceof Error ? `: ${error.message}` : ""}`);
          return null;
        }
        if (loaded.kind === "fbx") {
          bakePivots(loaded.root);
          loaded = { ...loaded, rest: asLoadedModel(loaded.root, loaded.name).rest };
        }
        const meta = await this.metaText(asset);
        const importer = meta ? map(parseYaml(meta).ModelImporter) : {};
        const meshes = map(importer.meshes);
        const useFileScale = num(meshes.useFileScale, 1) !== 0;
        const scale = (useFileScale && loaded.kind === "fbx" ? loaded.metersPerUnit ?? 1 : 1) * num(meshes.globalScale, 1);
        const top = loaded.root.children;
        const collapsed = num(map(importer.meshes).preserveHierarchy) === 0 && top.length === 1;
        const nodes: ModelNames["nodes"] = [];
        const materials: string[] = [];
        const embedded = new Map<string, THREE.Material>();
        loaded.root.traverse((object) => {
          const mesh = object as THREE.Mesh;
          if (object !== loaded.root) nodes.push({ name: object.userData.originalName ?? object.name, mesh: !!mesh.isMesh, skinned: !!(mesh as THREE.SkinnedMesh).isSkinnedMesh });
          if (mesh.isMesh) for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
            if (material && !embedded.has(material.name)) { embedded.set(material.name, material); materials.push(material.name); }
          }
        });
        const base = asset.name.replace(/\.[^.]+$/, "");
        const rootNames = new Set(["//RootNode", base, ...(collapsed ? [top[0].userData.originalName ?? top[0].name] : [])]);
        nodes.unshift({ name: base, mesh: false, skinned: false });
        return { asset, loaded, ids: new ModelIds(importer, { nodes, materials }), importer, scale, collapsed, rootNames, embedded };
      })());
    }
    return this.models.get(guid)!;
  }

  /** The material Unity's importer gives an embedded material of a model: remapped, found by name, or its own. */
  private async importedMaterial(entry: ModelEntry, name: string): Promise<THREE.Material> {
    const remap = map(entry.importer.externalObjects);
    // externalObjects is a list of {first: {type, assembly, name}, second: {fileID, guid}}.
    for (const item of list(entry.importer.externalObjects).length ? list(entry.importer.externalObjects) : Object.values(remap)) {
      const pair = map(item);
      const first = map(pair.first);
      if (str(first.name) === name && /Material/.test(str(first.type))) {
        const target = ref(pair.second);
        const material = target?.guid ? await this.material(target.guid) : null;
        if (material) return material;
      }
    }
    const settings = map(entry.importer.materials);
    // Legacy imports (materialLocation 0) look for a .mat by name in Materials folders.
    if (num(settings.materialLocation, 1) === 0) {
      const wanted = num(settings.materialName) === 2 ? `${entry.asset.name.replace(/\.[^.]+$/, "")}-${name}` : name;
      const folder = entry.asset.path.split("/").slice(0, -1).join("/");
      const candidates = this.all.filter((asset) => extensionOf(asset.name) === "mat" && asset.name.slice(0, -4) === wanted);
      const search = num(settings.materialSearch, 1);
      const pick = candidates.find((asset) => asset.path === `${folder}/Materials/${wanted}.mat`)
        ?? (search >= 1 ? candidates.filter((asset) => folder.startsWith(asset.path.split("/").slice(0, -2).join("/"))).sort((a, b) => b.path.length - a.path.length)[0] : undefined)
        ?? (search === 2 ? candidates[0] : undefined);
      if (pick) { const material = await this.material(pick.id); if (material) return material; }
    }
    const own = entry.embedded.get(name);
    return own ? toStandardMaterial(own) : this.fallback();
  }

  /** A model asset as Unity imports it, with its materials, in meters. */
  async convertModel(asset: PackageAsset): Promise<Converted> {
    this.notes = new Set();
    const entry = await this.model(asset.id);
    if (!entry) throw new Error(`${asset.name} couldn’t be converted. ${[...this.notes].join(" ")}`.trim());
    const copy = restCopy(entry.loaded);
    let meshes = 0;
    const used = new Set<THREE.Material>();
    const replace = new Map<THREE.Material, THREE.Material>();
    for (const [name, original] of entry.embedded) replace.set(original, await this.importedMaterial(entry, name));
    copy.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh) return;
      meshes++;
      const swap = (material: THREE.Material) => { const next = replace.get(material) ?? toStandardMaterial(material); used.add(next); return next; };
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(swap) : swap(mesh.material);
    });
    if (this.options.lod0Only) dropLods(copy);
    const root = new THREE.Group();
    root.name = asset.name.replace(/\.[^.]+$/, "");
    root.scale.setScalar(entry.scale);
    root.add(copy);
    return { root, animations: entry.loaded.animations, notes: [...this.notes], meshes, materials: used.size };
  }

  /* ------------------------------------------------- Prefabs and scenes */

  /** A prefab or scene as a hierarchy with its meshes and materials. */
  async convertPrefab(asset: PackageAsset): Promise<Converted> {
    this.notes = new Set();
    const text = await this.assetText(asset);
    if (!text?.startsWith("%YAML")) throw new Error(`${asset.name} is saved in Unity’s binary format, which can’t be read here. Unity writes text by default (Asset Serialization: Force Text).`);
    const built = await this.buildFile(parseUnityYaml(text), asset.id, 0);
    const root = new THREE.Group();
    root.name = asset.name.replace(/\.[^.]+$/, "");
    for (const node of built.roots) root.add(node);
    if (this.options.lod0Only) dropLods(root);
    let meshes = 0;
    const used = new Set<THREE.Material>();
    root.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh) return;
      meshes++;
      for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) used.add(material);
    });
    if (!meshes) this.note("Nothing in it draws a mesh, so the GLB is empty apart from its hierarchy.");
    return { root, animations: [], notes: [...this.notes], meshes, materials: used.size };
  }

  /** A model mesh's geometry by fileID, in meters. */
  private async modelMesh(target: UnityRef): Promise<{ geometry: THREE.BufferGeometry; name: string } | null> {
    const entry = await this.model(target.guid);
    if (!entry) return null;
    const found = entry.ids.find(target.fileId);
    const key = `${target.guid}:${target.fileId}`;
    let geometry = this.geometries.get(key);
    if (!geometry) {
      let source: THREE.Mesh | null = null;
      entry.loaded.root.traverse((object) => {
        const mesh = object as THREE.Mesh;
        if (!source && mesh.isMesh && found && (object.userData.originalName ?? object.name) === found.name) source = mesh;
      });
      // A model with one mesh: Unity's IDs may predate a rename, so take the only mesh there is.
      if (!source) {
        const all: THREE.Mesh[] = [];
        entry.loaded.root.traverse((object) => { if ((object as THREE.Mesh).isMesh) all.push(object as THREE.Mesh); });
        if (all.length === 1) source = all[0];
      }
      if (!source) return null;
      geometry = (source as THREE.Mesh).geometry.clone().scale(entry.scale, entry.scale, entry.scale);
      this.geometries.set(key, geometry);
    }
    return { geometry, name: found?.name ?? "Mesh" };
  }

  private async rendererMaterials(renderer: YamlMap | null, owner: string): Promise<THREE.Material[]> {
    const out: THREE.Material[] = [];
    for (const item of list(renderer?.m_Materials)) {
      const target = ref(item);
      if (!target) { out.push(this.fallback()); continue; }
      if (target.guid === BUILTIN_EXTRA || !target.guid) { out.push(this.fallback()); continue; }
      const mat = await this.material(target.guid);
      if (mat) { out.push(mat); continue; }
      // An embedded material of a model, referenced directly.
      const entry = await this.model(target.guid);
      const found: ModelObject | null = entry?.ids.find(target.fileId) ?? null;
      if (entry && found?.type === "Material") { out.push(await this.importedMaterial(entry, found.name)); continue; }
      this.note(`Some materials ${owner} uses aren’t in the package, so a plain one stands in.`);
      out.push(this.fallback());
    }
    return out;
  }

  /**
   * Builds one prefab or scene file. Returns its root nodes and, for
   * overrides from files that nest it, every object by fileID.
   */
  private async buildFile(documents: UnityDocument[], fileGuid: string, depth: number): Promise<Built> {
    if (depth > DEPTH_LIMIT) { this.note("Prefabs nested more than 12 deep were cut off."); return { roots: [], targets: new Map() }; }
    const byId = new Map(documents.map((doc) => [doc.fileId, doc]));
    const targets = new Map<string, Target>();
    const nodes = new Map<string, THREE.Object3D>(); // Transform fileID → node
    const instances = new Map<string, Built & { root: THREE.Object3D; parent: string }>();

    // Nested prefab and model instances first, so this file's objects can sit under them.
    for (const doc of documents) {
      if (doc.type !== "PrefabInstance" || doc.stripped) continue;
      const source = ref(doc.data.m_SourcePrefab);
      if (!source?.guid) continue;
      const instance = await this.instantiate(source.guid, map(doc.data.m_Modification), depth);
      if (!instance) continue;
      const parent = ref(map(doc.data.m_Modification).m_TransformParent)?.fileId ?? "0";
      instances.set(doc.fileId, { ...instance, parent });
      // Objects inside an instance are addressed from this file by (instance ID XOR source ID), 63 bits.
      for (const [sourceId, target] of instance.targets) targets.set(xorId(doc.fileId, sourceId), target);
    }
    // Stripped objects stand for objects inside instances.
    for (const doc of documents) {
      if (!doc.stripped) continue;
      const instanceId = ref(doc.data.m_PrefabInstance)?.fileId;
      const source = ref(doc.data.m_CorrespondingSourceObject);
      const instance = instanceId ? instances.get(instanceId) : undefined;
      const target = instance && source ? instance.targets.get(source.fileId) : undefined;
      if (target) { targets.set(doc.fileId, target); if (doc.classId === 4 || doc.classId === 224) nodes.set(doc.fileId, target.node); }
    }

    // GameObjects with their Transforms.
    const gameObjects = new Map<string, UnityDocument>();
    for (const doc of documents) if (doc.type === "GameObject" && !doc.stripped) gameObjects.set(doc.fileId, doc);
    const lodSkip = new Set<string>();
    if (this.options.lod0Only) for (const doc of documents) {
      if (doc.type !== "LODGroup") continue;
      list(doc.data.m_LODs).slice(1).forEach((lod) => list(map(lod).renderers).forEach((entry) => { const r = ref(map(entry).renderer); if (r) lodSkip.add(r.fileId); }));
    }
    for (const doc of documents) {
      if ((doc.type !== "Transform" && doc.type !== "RectTransform") || doc.stripped) continue;
      const goId = ref(doc.data.m_GameObject)?.fileId;
      const go = goId ? gameObjects.get(goId) : undefined;
      const components = list(go?.data.m_Component).map((item) => ref(map(item).component)?.fileId).filter((id): id is string => !!id).map((id) => byId.get(id)).filter((d): d is UnityDocument => !!d);
      const filter = components.find((c) => c.type === "MeshFilter");
      const renderer = components.find((c) => c.type === "MeshRenderer" || c.type === "SkinnedMeshRenderer");
      let node: THREE.Object3D = new THREE.Group();
      const meshRef = ref((renderer?.type === "SkinnedMeshRenderer" ? renderer.data : filter?.data)?.m_Mesh);
      const rendererOn = renderer && str(renderer.data.m_Enabled) !== "0" && !lodSkip.has(renderer.fileId);
      if (meshRef && rendererOn) {
        let geometry: THREE.BufferGeometry | null = null;
        if (meshRef.guid === BUILTIN_MESHES) {
          geometry = this.geometries.get(`builtin:${meshRef.fileId}`) ?? primitive(meshRef.fileId);
          if (geometry) this.geometries.set(`builtin:${meshRef.fileId}`, geometry);
          else this.note("Some objects use built-in Unity meshes this converter doesn’t know, so they were left out.");
        } else if (meshRef.guid) {
          const found = await this.modelMesh(meshRef);
          geometry = found?.geometry ?? null;
          if (!geometry) this.note("Some meshes come from models that aren’t in the package, or that couldn’t be read, so they were left out.");
          if (renderer?.type === "SkinnedMeshRenderer") this.note("Skinned meshes placed in prefabs directly are shown in their bind pose; model instances keep their skeletons.");
        }
        if (geometry) {
          const materials = await this.rendererMaterials(renderer.data, str(go?.data.m_Name) || "an object");
          const mesh = new THREE.Mesh(geometry, materials.length > 1 ? materials : materials[0] ?? this.fallback());
          node = mesh;
          if (renderer) targets.set(renderer.fileId, { node: mesh, kind: "renderer", positionScale: 1 });
          if (filter) targets.set(filter.fileId, { node: mesh, kind: "filter", positionScale: 1 });
        }
      }
      node.name = str(go?.data.m_Name) || "GameObject";
      applyTransform(node, { position: vec3(doc.data.m_LocalPosition), rotation: quat(doc.data.m_LocalRotation), scale: vec3(doc.data.m_LocalScale, [1, 1, 1]) });
      if (go && str(go.data.m_IsActive) === "0") node.visible = false;
      nodes.set(doc.fileId, node);
      targets.set(doc.fileId, { node, kind: "object", positionScale: 1 });
      if (goId) targets.set(goId, { node, kind: "object", positionScale: 1 });
    }
    // Parents.
    const roots: THREE.Object3D[] = [];
    for (const doc of documents) {
      if ((doc.type !== "Transform" && doc.type !== "RectTransform") || doc.stripped) continue;
      const node = nodes.get(doc.fileId);
      if (!node) continue;
      const father = ref(doc.data.m_Father)?.fileId;
      const parent = father ? nodes.get(father) : undefined;
      if (parent) parent.add(node); else roots.push(node);
    }
    for (const [, instance] of instances) {
      const parent = instance.parent !== "0" ? nodes.get(instance.parent) ?? targets.get(instance.parent)?.node : undefined;
      if (parent) parent.add(instance.root); else roots.push(instance.root);
    }
    // Inactive objects aren't drawn in Unity.
    for (const node of [...nodes.values()]) if (!node.visible) node.removeFromParent();
    return { roots: roots.filter((node) => node.visible), targets };
  }

  /** A nested prefab or model, with its overrides applied. */
  private async instantiate(guid: string, modification: YamlMap, depth: number): Promise<(Built & { root: THREE.Object3D }) | null> {
    const asset = this.assets.get(guid);
    if (!asset) { this.note("Some nested prefabs or models aren’t in the package, so they were left out."); return null; }
    const ext = extensionOf(asset.name);
    let root: THREE.Object3D, targets: Map<string, Target>;
    let resolve: (fileId: string) => Target | undefined;
    if (ext === "prefab") {
      const text = await this.assetText(asset);
      if (!text?.startsWith("%YAML")) { this.note("Some nested prefabs are in Unity’s binary format and were left out."); return null; }
      const built = await this.buildFile(parseUnityYaml(text), guid, depth + 1);
      if (built.roots.length !== 1) {
        root = new THREE.Group(); root.name = asset.name.replace(/\.prefab$/i, "");
        built.roots.forEach((node) => root.add(node));
      } else root = built.roots[0];
      targets = built.targets;
      resolve = (fileId) => targets.get(fileId);
    } else if (MODEL_FILES.has(ext)) {
      const entry = await this.model(guid);
      if (!entry) return null;
      const made = await this.modelInstance(entry);
      root = made.root; targets = made.targets;
      resolve = (fileId) => { const found = entry.ids.find(fileId); return found ? made.byName(found) : undefined; };
    } else return null;

    // Overrides: transforms, names, activity, renderers and their materials.
    const pending = new Map<Target, UnityTransform>();
    for (const item of list(modification.m_Modifications)) {
      const change = map(item);
      const target = ref(change.target);
      const found = target ? resolve(target.fileId) : undefined;
      if (!found) continue;
      const path = str(change.propertyPath), value = num(change.value);
      const transform = /^m_Local(Position|Rotation|Scale)\.([xyzw])$/.exec(path);
      if (transform && found.kind === "object") {
        const t = pending.get(found) ?? readTransform(found.node, found.positionScale);
        const index = "xyzw".indexOf(transform[2]);
        if (transform[1] === "Position") t.position[index] = value; else if (transform[1] === "Rotation") t.rotation[index] = value; else t.scale[index] = value;
        pending.set(found, t);
      } else if (path === "m_Name" && found.kind === "object") found.node.name = str(change.value);
      else if (path === "m_IsActive" && found.kind === "object") found.node.visible = str(change.value) !== "0";
      else if (path === "m_Enabled" && found.kind === "renderer") found.node.visible = str(change.value) !== "0";
      else if (/^m_Materials\.Array\.data\[(\d+)\]$/.test(path) && found.kind === "renderer") {
        const slot = Number(/\[(\d+)\]/.exec(path)![1]);
        const [material] = await this.rendererMaterials({ m_Materials: [change.objectReference] } as YamlMap, "a nested prefab");
        const mesh = found.node as THREE.Mesh;
        if (Array.isArray(mesh.material)) { const next = [...mesh.material]; next[slot] = material; mesh.material = next; }
        else if (slot === 0) mesh.material = material;
      }
    }
    for (const [target, t] of pending) applyTransform(target.node, t, target.positionScale);
    root.traverse((node) => { if (!node.visible && node !== root) node.removeFromParent(); });
    if (!root.visible) return null;
    return { roots: [root], targets, root };
  }

  /** A model placed in a prefab: its nodes in meters under the instance root, materials as Unity imports them. */
  private async modelInstance(entry: ModelEntry): Promise<{ root: THREE.Object3D; targets: Map<string, Target>; byName: (found: ModelObject) => Target | undefined }> {
    const copy = cloneWithSkeletons(restCopy(entry.loaded));
    const replace = new Map<THREE.Material, THREE.Material>();
    for (const [name, original] of entry.embedded) replace.set(original, await this.importedMaterial(entry, name));
    copy.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (mesh.isMesh) mesh.material = Array.isArray(mesh.material) ? mesh.material.map((m) => replace.get(m) ?? toStandardMaterial(m)) : replace.get(mesh.material) ?? toStandardMaterial(mesh.material);
    });
    const root = new THREE.Group();
    root.name = entry.asset.name.replace(/\.[^.]+$/, "");
    const units = new THREE.Group();
    units.name = "units";
    units.scale.setScalar(entry.scale);
    root.add(units);
    // copy is the file's root; Unity folds a single top node into the instance root, transform and all.
    const top = [...copy.children];
    let rootNode: THREE.Object3D = root;
    if (entry.collapsed && top.length === 1) {
      const only = top[0];
      root.position.copy(only.position).multiplyScalar(entry.scale);
      root.quaternion.copy(only.quaternion);
      root.scale.copy(only.scale);
      only.position.set(0, 0, 0); only.quaternion.identity(); only.scale.set(1, 1, 1);
      rootNode = root;
      units.add(only);
      root.name = only.userData.originalName ?? only.name;
    } else for (const child of top) units.add(child);
    if (copy.quaternion.w !== 1 || copy.position.lengthSq() > 0 || copy.scale.x !== 1) { units.quaternion.copy(copy.quaternion); units.position.copy(copy.position); }
    const named = new Map<string, THREE.Object3D[]>();
    units.traverse((object) => {
      const name = object.userData.originalName ?? object.name;
      if (!named.has(name)) named.set(name, []);
      named.get(name)!.push(object);
    });
    const targets = new Map<string, Target>();
    const byName = (found: ModelObject): Target | undefined => {
      const isRoot = entry.rootNames.has(found.name) && (entry.collapsed || found.name === "//RootNode" || found.name === root.name || found.name === entry.asset.name.replace(/\.[^.]+$/, ""));
      if (isRoot && (found.type === "GameObject" || found.type === "Transform")) return { node: rootNode, kind: "object", positionScale: 1 };
      const node = named.get(found.name)?.[found.index] ?? (isRoot && entry.collapsed ? units.children[0] : undefined);
      if (!node) return undefined;
      if (found.type === "MeshRenderer" || found.type === "SkinnedMeshRenderer" || found.type === "MeshFilter") return (node as THREE.Mesh).isMesh ? { node, kind: found.type === "MeshFilter" ? "filter" : "renderer", positionScale: 1 } : undefined;
      // Inner nodes sit in file units under the scale group, so Unity's meter positions divide by it.
      return { node, kind: "object", positionScale: entry.scale };
    };
    return { root, targets, byName };
  }

  dispose() {
    for (const geometry of this.geometries.values()) geometry.dispose();
  }
}

/**
 * Moves each FBX node's origin to its pivot, as Unity's importer does:
 * the node sits at the pivot and its mesh and children are offset by it.
 * The world result is unchanged; meshes used on their own (a prefab's
 * MeshFilter) and overrides on inner nodes then match Unity's.
 */
function bakePivots(root: THREE.Object3D) {
  const nodes: THREE.Object3D[] = [];
  root.traverse((node) => nodes.push(node));
  for (const node of nodes) {
    const data = node.userData.transformData as { scalingPivot?: number[]; rotationPivot?: number[]; scale?: number[] } | undefined;
    const raw = data?.scalingPivot ?? (data?.rotationPivot && data.scale ? data.rotationPivot.map((v, i) => v / (data.scale![i] || 1)) : undefined);
    if (!raw || (node as THREE.SkinnedMesh).isSkinnedMesh || (node as THREE.Bone).isBone) continue;
    const pivot = new THREE.Vector3(raw[0], raw[1], raw[2]);
    if (pivot.lengthSq() < 1e-12) continue;
    node.position.add(pivot.clone().multiply(node.scale).applyQuaternion(node.quaternion));
    const mesh = node as THREE.Mesh;
    if (mesh.isMesh) mesh.geometry = mesh.geometry.clone().translate(-pivot.x, -pivot.y, -pivot.z);
    for (const child of node.children) child.position.sub(pivot);
  }
  root.updateMatrixWorld(true);
}

/** Keeps LOD0: drops nodes named like *_LOD1, *_LOD2… when a matching _LOD0 exists. */
function dropLods(root: THREE.Object3D) {
  const names = new Set<string>();
  root.traverse((node) => names.add((node.userData.originalName ?? node.name).toLowerCase()));
  const drop: THREE.Object3D[] = [];
  root.traverse((node) => {
    const match = /^(.*)_lod([1-9]\d*)$/i.exec(node.userData.originalName ?? node.name);
    if (match && names.has(`${match[1]}_lod0`.toLowerCase())) drop.push(node);
  });
  for (const node of drop) node.removeFromParent();
}

/** The fileID Unity gives an object inside a nested prefab instance: (instance XOR source), as a positive 63-bit number. */
export function xorId(instance: string, source: string): string {
  return ((BigInt(instance) ^ BigInt(source)) & BigInt("0x7FFFFFFFFFFFFFFF")).toString();
}

/** A converted model, prefab or scene as GLB bytes. */
export async function exportGlb(converted: Converted): Promise<Uint8Array> {
  // Translation, rotation and scale rather than matrices: engines edit them, and mirrored nodes stay valid glTF.
  const result = await new GLTFExporter().parseAsync(converted.root, { binary: true, trs: true, animations: converted.animations, onlyVisible: true });
  return new Uint8Array(result as ArrayBuffer);
}
