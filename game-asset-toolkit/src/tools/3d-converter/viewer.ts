/**
 * The three.js side of the 3D model converter: loading every supported
 * format from dropped files, an orbit viewer, stats, and exporting.
 * Imported on demand, so three.js is only downloaded once a model is dropped.
 */

import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";
import { FBXLoader } from "three/addons/loaders/FBXLoader.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";
import { MTLLoader } from "three/addons/loaders/MTLLoader.js";
import { OBJLoader } from "three/addons/loaders/OBJLoader.js";
import { PLYLoader } from "three/addons/loaders/PLYLoader.js";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import { TGALoader } from "three/addons/loaders/TGALoader.js";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import { STLExporter } from "three/addons/exporters/STLExporter.js";
import { USDZExporter } from "three/addons/exporters/USDZExporter.js";
import { toCreasedNormals } from "three/addons/utils/BufferGeometryUtils.js";
import { clone as cloneWithSkeletons } from "three/addons/utils/SkeletonUtils.js";
import { zipSync, strToU8, type Zippable } from "fflate";
import { MeshoptDecoder } from "meshoptimizer";
import { MESH_COLOR, MODEL_LIMITS, USDZ_DEFAULTS, extension, findResource, pickModel, resourceKey, usedExtensions, type ModelKind, type ModelStats, type OptimizeSource, type UsdzSettings } from "./model";
import { writeObj } from "./obj";

const DRACO_PATH = "/tools/3d-converter/draco/";
const BASIS_PATH = "/tools/3d-converter/basis/";
let ktx2: KTX2Loader | null = null;

/** KTX2 textures are transcoded to a GPU format this browser takes, and asking which needs a WebGL context. */
function ktx2Loader(): KTX2Loader {
  if (!ktx2) {
    const loader = new KTX2Loader().setTranscoderPath(BASIS_PATH);
    const renderer = new THREE.WebGLRenderer();
    try { loader.detectSupport(renderer); } finally { renderer.dispose(); renderer.forceContextLoss(); }
    ktx2 = loader;
  }
  return ktx2;
}
/** A 1 × 1 light gray PNG, shown in place of textures that were not dropped. */
const PLACEHOLDER = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR42mM4ceIEAAS0Alko01LsAAAAAElFTkSuQmCC";
const IMAGE = /\.(png|jpe?g|webp|gif|bmp|tga|ktx2|dds|tiff?)$/i;

export interface LoadedModel {
  kind: ModelKind;
  name: string;
  root: THREE.Object3D;
  animations: THREE.AnimationClip[];
  /** Textures and other files the model names that were not dropped. */
  missing: string[];
  /** The original glTF, when the optimizer can read it as is. */
  source: OptimizeSource | null;
  /** Total bytes of the dropped files the model uses. */
  bytes: number;
  /** Meters per model unit, when the file says (glTF is always meters; FBX records its unit). */
  metersPerUnit: number | null;
  /** Every object's transform before any animation played, in traversal order. */
  rest: RestPose;
  urls: string[];
}

type RestPose = [THREE.Vector3, THREE.Quaternion, THREE.Vector3][];

function restPose(root: THREE.Object3D): RestPose {
  const pose: RestPose = [];
  root.traverse((object) => pose.push([object.position.clone(), object.quaternion.clone(), object.scale.clone()]));
  return pose;
}

/** Puts a copy back in its rest pose, so exports never save the frame an animation happened to be on. */
function applyRestPose(copy: THREE.Object3D, pose: RestPose) {
  let index = 0;
  copy.traverse((object) => {
    const entry = pose[index++];
    if (!entry) return;
    object.position.copy(entry[0]);
    object.quaternion.copy(entry[1]);
    object.scale.copy(entry[2]);
  });
  copy.updateMatrixWorld(true);
}

/** Whether a geometry has normals and none of them is zero length. */
function usableNormals(geometry: THREE.BufferGeometry): boolean {
  const normals = geometry.getAttribute("normal");
  if (!normals) return false;
  for (let i = 0; i < normals.count; i++) {
    const x = normals.getX(i), y = normals.getY(i), z = normals.getZ(i);
    if (!(x * x + y * y + z * z > 0.25)) return false;
  }
  return true;
}

/** Loads the model among `files`, resolving linked files (textures, .bin, .mtl) by name. */
export async function loadFiles(files: readonly File[]): Promise<LoadedModel> {
  const picked = pickModel(files);
  if (!picked) throw new Error("Drop a GLB, glTF, FBX, OBJ, STL or PLY file.");
  const { file, kind } = picked;
  if (file.size > MODEL_LIMITS.bytes) throw new Error("This model is larger than 512 MB.");
  const urls: string[] = [], missing = new Set<string>(), used = new Set<File>([file]);
  const blobFor = new Map<File, string>();
  // Linked textures load after parsing returns; track them so stats and the first frame see them.
  let started = false, settled = false, onSettled: (() => void) | null = null;
  const manager = new THREE.LoadingManager(() => { settled = true; onSettled?.(); }, undefined, () => {});
  manager.onStart = () => { started = true; settled = false; };
  manager.setURLModifier((url) => {
    if (url.startsWith("data:") || url.startsWith("blob:")) return url;
    const match = findResource(files, url);
    if (match) {
      used.add(match);
      if (!blobFor.has(match)) { const blob = URL.createObjectURL(match); blobFor.set(match, blob); urls.push(blob); }
      return blobFor.get(match)!;
    }
    missing.add(resourceKey(url));
    return IMAGE.test(url) ? PLACEHOLDER : url;
  });
  manager.addHandler(/\.tga$/i, new TGALoader(manager));

  let root: THREE.Object3D, animations: THREE.AnimationClip[] = [], source: OptimizeSource | null = null, metersPerUnit: number | null = null;
  const name = file.name.replace(/\.[^.]+$/, "");
  try {
    if (kind === "glb" || kind === "gltf") {
      const loader = new GLTFLoader(manager).setMeshoptDecoder(MeshoptDecoder);
      const draco = new DRACOLoader(manager).setDecoderPath(DRACO_PATH);
      loader.setDRACOLoader(draco);
      let data: ArrayBuffer | string;
      if (kind === "glb") {
        data = await file.arrayBuffer();
        source = { kind: "glb", bytes: new Uint8Array(data) };
      } else {
        data = await file.text();
        const json = JSON.parse(data) as { buffers?: { uri?: string }[]; images?: { uri?: string }[] };
        const linked = [...(json.buffers ?? []), ...(json.images ?? [])].map((item) => item.uri).filter((uri): uri is string => typeof uri === "string" && !uri.startsWith("data:"));
        const absent = (json.buffers ?? []).map((item) => item.uri).filter((uri): uri is string => typeof uri === "string" && !uri.startsWith("data:") && !findResource(files, uri));
        if (absent.length) throw new Error(`Missing files: ${absent.map(resourceKey).join(", ")}. Drop the .gltf together with them.`);
        const resources: Record<string, Uint8Array> = {};
        for (const uri of linked) { const match = findResource(files, uri); if (match) resources[uri] = new Uint8Array(await match.arrayBuffer()); }
        source = { kind: "gltf", json: data, resources };
      }
      if (usedExtensions(source).includes("KHR_texture_basisu")) loader.setKTX2Loader(ktx2Loader());
      try {
        const gltf = await loader.parseAsync(data, "");
        root = gltf.scene;
        animations = gltf.animations;
      } finally { draco.dispose(); }
      // The optimizer cannot decode Draco; those models go through the exporter instead.
      if (usedExtensions(source).includes("KHR_draco_mesh_compression")) source = null;
      metersPerUnit = 1;
    } else if (kind === "fbx") {
      root = new FBXLoader(manager).parse(await file.arrayBuffer(), "");
      animations = root.animations;
      // FBX stores centimeters per unit (1 for centimeters, 100 for meters); three leaves it unapplied.
      const centimeters = Number(root.userData.unitScaleFactor);
      if (centimeters > 0) metersPerUnit = centimeters / 100;
    } else if (kind === "obj") {
      const loader = new OBJLoader(manager);
      const mtl = files.find((item) => extension(item.name) === "mtl");
      if (mtl) {
        used.add(mtl);
        const materials = new MTLLoader(manager).parse(await mtl.text(), "");
        materials.preload();
        loader.setMaterials(materials);
      }
      root = loader.parse(await file.text());
    } else {
      const buffer = await file.arrayBuffer();
      const geometry = kind === "stl" ? new STLLoader(manager).parse(buffer) : new PLYLoader(manager).parse(buffer);
      // Many STL exporters leave face normals at zero; work them out from the triangle winding instead.
      if (!usableNormals(geometry)) geometry.computeVertexNormals();
      const colors = !!geometry.getAttribute("color");
      root = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: colors ? 0xffffff : MESH_COLOR, vertexColors: colors, roughness: 0.6, metalness: 0.05 }));
      root.name = name;
    }
  } catch (error) {
    urls.forEach((url) => URL.revokeObjectURL(url));
    if (error instanceof Error && /^(Missing files|This model|This glTF)/.test(error.message)) throw error;
    throw new Error(`This ${kind.toUpperCase()} file could not be read. It may be damaged, or saved in a version the loader does not support.`);
  }
  if (started && !settled) await new Promise<void>((resolve) => { onSettled = resolve; setTimeout(resolve, 8000); });
  return { kind, name, root, animations, missing: [...missing], source, bytes: [...used].reduce((sum, item) => sum + item.size, 0), metersPerUnit, rest: restPose(root), urls };
}

/** Loads a GLB produced by the optimizer, for previewing it. */
export async function loadGlb(bytes: ArrayBuffer, name: string): Promise<LoadedModel> {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  if (usedExtensions({ kind: "glb", bytes: new Uint8Array(bytes) }).includes("KHR_texture_basisu")) loader.setKTX2Loader(ktx2Loader());
  const gltf = await loader.parseAsync(bytes, "");
  return { kind: "glb", name, root: gltf.scene, animations: gltf.animations, missing: [], source: { kind: "glb", bytes: new Uint8Array(bytes) }, bytes: bytes.byteLength, metersPerUnit: 1, rest: restPose(gltf.scene), urls: [] };
}

/** A scene built in code (such as a converted Unity prefab) wrapped as a LoadedModel the viewer can show and export. */
export function asLoadedModel(root: THREE.Object3D, name: string, animations: THREE.AnimationClip[] = []): LoadedModel {
  return { kind: "glb", name, root, animations, missing: [], source: null, bytes: 0, metersPerUnit: 1, rest: restPose(root), urls: [] };
}

/** STL geometry with its file's flat normals, and with smoothed ones once asked for. */
const shading = new WeakMap<THREE.Mesh, { flat: THREE.BufferGeometry; smooth: THREE.BufferGeometry | null }>();
/** Faces meeting at a sharper angle than this keep a hard edge when smoothing. */
const CREASE_ANGLE = THREE.MathUtils.degToRad(40);

/** Whether an STL model brings its own face colors, which a picked color would tint. */
export function hasVertexColors(model: LoadedModel): boolean {
  const mesh = model.root as THREE.Mesh;
  return !!mesh.isMesh && !!mesh.geometry.getAttribute("color");
}

/**
 * Colors an STL model and switches its shading. Smooth shading
 * averages normals across faces that meet at less than 40°, so curved
 * surfaces look round while edges stay sharp.
 */
export function styleMesh(model: LoadedModel, color: string, smooth: boolean): void {
  const mesh = model.root as THREE.Mesh;
  if (!mesh.isMesh || model.kind !== "stl") return;
  (mesh.material as THREE.MeshStandardMaterial).color.set(hasVertexColors(model) ? "#ffffff" : color);
  let entry = shading.get(mesh);
  if (!entry) { entry = { flat: mesh.geometry, smooth: null }; shading.set(mesh, entry); }
  if (smooth && !entry.smooth) entry.smooth = creased(entry.flat);
  mesh.geometry = smooth && entry.smooth ? entry.smooth : entry.flat;
}

/**
 * three's crease helper matches positions to 0.01 units, too coarse for
 * small models in meters, so it works on a copy scaled to a fixed size.
 * Normals do not change with uniform scale.
 */
function creased(flat: THREE.BufferGeometry): THREE.BufferGeometry {
  const work = flat.index ? flat.toNonIndexed() : flat.clone();
  work.computeBoundingSphere();
  const radius = work.boundingSphere?.radius || 1;
  work.scale(1000 / radius, 1000 / radius, 1000 / radius);
  toCreasedNormals(work, CREASE_ANGLE);
  const smooth = flat.index ? flat.toNonIndexed() : flat.clone();
  smooth.setAttribute("normal", work.getAttribute("normal"));
  return smooth;
}

export function disposeModel(model: LoadedModel | null): void {
  if (!model) return;
  model.root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry?.dispose();
    const entry = shading.get(mesh);
    entry?.flat.dispose();
    entry?.smooth?.dispose();
    for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      if (!material) continue;
      for (const value of Object.values(material)) if (value instanceof THREE.Texture) value.dispose();
      material.dispose();
    }
  });
  model.urls.forEach((url) => URL.revokeObjectURL(url));
}

function materialsOf(mesh: THREE.Mesh): THREE.Material[] { return (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).filter(Boolean); }

export function modelStats(model: LoadedModel): ModelStats {
  let triangles = 0, vertices = 0, meshes = 0, maxTexture = 0;
  const materials = new Set<THREE.Material>(), textures = new Set<THREE.Texture>();
  model.root.updateMatrixWorld(true);
  model.root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    meshes++;
    const geometry = mesh.geometry, position = geometry.getAttribute("position");
    const copies = (mesh as THREE.InstancedMesh).isInstancedMesh ? (mesh as THREE.InstancedMesh).count : 1;
    triangles += Math.floor((geometry.index?.count ?? position?.count ?? 0) / 3) * copies;
    vertices += position?.count ?? 0;
    for (const material of materialsOf(mesh)) {
      materials.add(material);
      for (const value of Object.values(material)) if (value instanceof THREE.Texture) textures.add(value);
    }
  });
  for (const texture of textures) {
    const image = texture.image as { width?: number; height?: number } | undefined;
    if (image?.width && image.height && texture.image !== undefined) maxTexture = Math.max(maxTexture, image.width, image.height);
  }
  const box = new THREE.Box3().setFromObject(model.root);
  const size = box.isEmpty() ? null : box.getSize(new THREE.Vector3()).toArray() as [number, number, number];
  return { triangles, vertices, meshes, materials: materials.size, textures: textures.size, textureBytes: 0, maxTexture, animations: model.animations.length, size };
}

/**
 * A copy of the scene with every material as MeshStandardMaterial, which
 * glTF and USDZ describe natively. FBX and OBJ arrive with Phong or
 * Lambert materials, so their color, maps and shininess are carried over.
 */
/** A Phong or Lambert material (FBX, OBJ) as MeshStandardMaterial, with its color, maps and shininess carried over. */
export function toStandardMaterial(material: THREE.Material): THREE.Material {
  if ((material as THREE.MeshStandardMaterial).isMeshStandardMaterial || (material as THREE.MeshBasicMaterial).isMeshBasicMaterial) return material;
  const source = material as THREE.MeshPhongMaterial;
  const shininess = (source as THREE.MeshPhongMaterial).shininess ?? 30;
  return new THREE.MeshStandardMaterial({
    name: source.name, color: source.color?.clone() ?? new THREE.Color(0xffffff), map: source.map ?? null, normalMap: source.normalMap ?? null,
    emissive: source.emissive?.clone() ?? new THREE.Color(0), emissiveMap: source.emissiveMap ?? null, alphaMap: source.alphaMap ?? null, aoMap: source.aoMap ?? null,
    transparent: source.transparent, opacity: source.opacity, side: source.side, vertexColors: source.vertexColors, alphaTest: source.alphaTest,
    roughness: Math.min(1, Math.max(0.05, 1 - Math.sqrt(Math.min(shininess, 100) / 100))), metalness: 0,
  });
}

function standardized(root: THREE.Object3D, rest: RestPose): THREE.Object3D {
  // A plain clone leaves skinned meshes bound to the original bones.
  const copy = cloneWithSkeletons(root);
  applyRestPose(copy, rest);
  const cache = new Map<THREE.Material, THREE.Material>();
  const convert = (material: THREE.Material): THREE.Material => {
    if (!cache.has(material)) cache.set(material, toStandardMaterial(material));
    return cache.get(material)!;
  };
  copy.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (mesh.isMesh) mesh.material = Array.isArray(mesh.material) ? mesh.material.map(convert) : convert(mesh.material);
  });
  return copy;
}

/** A copy of the model in its rest pose, for measuring the skeleton while the original plays. */
export function restCopy(model: LoadedModel): THREE.Object3D {
  const copy = cloneWithSkeletons(model.root);
  applyRestPose(copy, model.rest);
  return copy;
}

/**
 * Keeps only the skeleton of a loaded model: meshes, materials and textures
 * are freed and removed, so an animation file can be sampled without
 * holding its character in memory.
 */
export function skeletonOnly(model: LoadedModel): THREE.Object3D {
  // The rest pose is indexed in traversal order, so it goes back on before anything is removed.
  applyRestPose(model.root, model.rest);
  const meshes: THREE.Object3D[] = [];
  model.root.traverse((object) => { if ((object as THREE.Mesh).isMesh) meshes.push(object); });
  for (const object of meshes) {
    const mesh = object as THREE.Mesh;
    mesh.geometry?.dispose();
    for (const material of materialsOf(mesh)) {
      for (const value of Object.values(material)) if (value instanceof THREE.Texture) value.dispose();
      material.dispose();
    }
    mesh.removeFromParent();
  }
  model.urls.forEach((url) => URL.revokeObjectURL(url));
  model.root.updateMatrixWorld(true);
  return model.root;
}

export interface GlbOptions {
  /** Clips to write instead of the model's own. */
  animations?: THREE.AnimationClip[];
  /** New names for bones; the clips must already use them. */
  renameBones?: (name: string) => string;
}

/** The model as GLB bytes via three's exporter, for formats the optimizer cannot read directly. */
export async function toGlb(model: LoadedModel, options: GlbOptions = {}): Promise<Uint8Array> {
  const copy = standardized(model.root, model.rest);
  if (options.renameBones) copy.traverse((object) => { if ((object as THREE.Bone).isBone) object.name = options.renameBones!(object.name); });
  const result = await new GLTFExporter().parseAsync(copy, { binary: true, animations: options.animations ?? model.animations, onlyVisible: false });
  return new Uint8Array(result as ArrayBuffer);
}

export type ExportFormat = "stl" | "obj" | "usdz";

/** A standardized copy, scaled as a whole when `scale` is not 1. */
function prepared(root: THREE.Object3D, rest: RestPose, scale: number): THREE.Object3D {
  const copy = standardized(root, rest);
  if (scale === 1) return copy;
  const wrapper = new THREE.Group();
  wrapper.name = root.name || "Model";
  wrapper.scale.setScalar(scale);
  wrapper.add(copy);
  wrapper.updateMatrixWorld(true);
  return wrapper;
}

/** A texture's image as PNG, or null when it has no pixels the canvas can read. */
async function texturePng(texture: THREE.Texture): Promise<Uint8Array | null> {
  const image = texture.image as (CanvasImageSource & { width?: number; height?: number; data?: unknown }) | null | undefined;
  const width = Number(image?.width), height = Number(image?.height);
  if (!image || !(width > 0) || !(height > 0)) return null;
  try {
    const canvas = document.createElement("canvas");
    canvas.width = width; canvas.height = height;
    const context = canvas.getContext("2d") as CanvasRenderingContext2D | null;
    if (!context) return null;
    // Data textures (TGA) hold RGBA bytes rather than a drawable image.
    if (image.data instanceof Uint8Array || image.data instanceof Uint8ClampedArray) {
      if (image.data.length !== width * height * 4) return null;
      context.putImageData(new ImageData(new Uint8ClampedArray(image.data), width, height), 0, 0);
    } else if (image.data !== undefined) return null;
    else context.drawImage(image, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
  } catch { return null; }
}

/**
 * OBJ with an MTL and the texture images, zipped together. glTF stores
 * texture coordinates with V running down the image and OBJ up, so glTF
 * models have V flipped.
 */
async function objZip(object: THREE.Object3D, model: LoadedModel): Promise<Blob> {
  const output = writeObj(object, model.name, model.kind === "glb" || model.kind === "gltf");
  let mtl = output.mtl;
  const files: Zippable = {};
  for (const { name, texture } of output.textures) {
    const png = await texturePng(texture);
    if (png) files[`textures/${name}`] = [png, { level: 0 }];
    // A texture that could not be read is left out of the MTL, rather than named and missing.
    else mtl = mtl.split("\n").filter((line) => !line.endsWith(` textures/${name}`)).join("\n");
  }
  const base = output.obj.match(/^mtllib (.+)\.mtl$/m)?.[1] ?? "model";
  files[`${base}.obj`] = [strToU8(output.obj), { level: 6 }];
  files[`${base}.mtl`] = [strToU8(mtl), { level: 6 }];
  return new Blob([zipSync(files) as BlobPart], { type: "application/zip" });
}

/**
 * STL, OBJ or USDZ from the shown model. OBJ comes zipped with its MTL and
 * textures. USDZ is written for AR Quick Look: placed on a floor or wall,
 * textures capped, and the first animation kept (Quick Look plays one).
 */
export async function exportAs(model: LoadedModel, format: ExportFormat, scale = 1, usdz: UsdzSettings = USDZ_DEFAULTS): Promise<Blob> {
  const object = prepared(model.root, model.rest, scale);
  if (format === "stl") return new Blob([new STLExporter().parse(object, { binary: true }) as unknown as BlobPart], { type: "model/stl" });
  if (format === "obj") return objZip(object, model);
  const bytes = await new USDZExporter().parseAsync(object, {
    ar: { anchoring: { type: "plane" }, planeAnchoring: { alignment: usdz.alignment } },
    includeAnchoringProperties: true,
    quickLookCompatible: true,
    maxTextureSize: usdz.textureSize,
    animations: usdz.animation ? model.animations.slice(0, 1) : [],
  });
  return new Blob([bytes as BlobPart], { type: "model/vnd.usdz+zip" });
}

/** An orbit viewer with studio lighting, a floor grid, wireframe and animation playback. */
export class Viewer {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(40, 1, 0.01, 1000);
  private readonly controls: OrbitControls;
  private readonly timer = new THREE.Timer();
  private readonly observer: ResizeObserver;
  private grid: THREE.GridHelper | null = null;
  private gridPlace: { extent: number; floor: number; center: THREE.Vector3 } | null = null;
  private mixer: THREE.AnimationMixer | null = null;
  private action: THREE.AnimationAction | null = null;
  /** A clip played with playClip, which is not one of the model's own and is uncached when replaced. */
  private loose: THREE.AnimationClip | null = null;
  /** The shown model's box at rest, and its root bone with where that bone rests, for framing clips that travel. */
  private restBox: THREE.Box3 | null = null;
  private rootBone: { bone: THREE.Object3D; rest: THREE.Vector3 } | null = null;
  private model: LoadedModel | null = null;
  /** Extra objects drawn with the model, such as collision hulls; owned and disposed by the viewer. */
  private overlay: THREE.Object3D | null = null;
  private home: { position: THREE.Vector3; target: THREE.Vector3 } | null = null;
  /** The model's bounding sphere, which framing fits into view. */
  private bounds: THREE.Sphere | null = null;
  /** Reframe on resize until the person moves the camera. */
  private autoFrame = true;
  private dark = false;
  private wireframe = false;
  private showGrid = true;
  private readonly container: HTMLElement;

  constructor(container: HTMLElement) {
    this.container = container;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.setClearColor(0x000000, 0);
    container.appendChild(this.renderer.domElement);
    this.renderer.domElement.style.display = "block";
    this.renderer.domElement.style.touchAction = "none";
    const environment = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = environment.fromScene(new RoomEnvironment(), 0.04).texture;
    environment.dispose();
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x6b6577, 1.2));
    const key = new THREE.DirectionalLight(0xffffff, 1.6);
    key.position.set(3, 5, 4);
    this.scene.add(key);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.addEventListener("start", () => { this.autoFrame = false; });
    this.controls.autoRotateSpeed = 1.5;
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(container);
    this.resize();
    this.renderer.setAnimationLoop((time) => {
      this.timer.update(time);
      this.mixer?.update(this.timer.getDelta());
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
    });
  }

  private resize() {
    const width = Math.max(1, this.container.clientWidth), height = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(width, height, false);
    this.renderer.domElement.style.width = "100%";
    this.renderer.domElement.style.height = "100%";
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    if (this.autoFrame && this.bounds) this.frame();
  }

  /**
   * Fits the bounding sphere into the narrower of the vertical and
   * horizontal fields of view, so cubes and tall models fit as well as long
   * ones, on wide and narrow screens alike.
   */
  private frame() {
    if (!this.bounds) return;
    const { center, radius } = this.bounds;
    const vertical = THREE.MathUtils.degToRad(this.camera.fov / 2);
    const horizontal = Math.atan(Math.tan(vertical) * this.camera.aspect);
    const distance = (radius / Math.sin(Math.min(vertical, horizontal))) * 1.08;
    this.camera.near = Math.max(radius / 500, 1e-4);
    this.camera.far = radius * 200;
    this.camera.updateProjectionMatrix();
    const position = center.clone().add(new THREE.Vector3(0.9, 0.55, 1).normalize().multiplyScalar(distance));
    this.home = { position, target: center.clone() };
    this.camera.position.copy(position);
    this.controls.target.copy(center);
    this.controls.update();
  }

  /** Shows a model, framed to fit. Keeps the camera when `keepView` is set (switching original and optimized). */
  show(model: LoadedModel, keepView = false) {
    if (this.model) this.scene.remove(this.model.root);
    this.mixer?.stopAllAction();
    this.mixer = model.animations.length ? new THREE.AnimationMixer(model.root) : null;
    this.action = null;
    this.loose = null;
    this.model = model;
    this.scene.add(model.root);
    this.applyWireframe();
    const box = new THREE.Box3().setFromObject(model.root);
    const size = box.isEmpty() ? new THREE.Vector3(1, 1, 1) : box.getSize(new THREE.Vector3());
    const center = box.isEmpty() ? new THREE.Vector3() : box.getCenter(new THREE.Vector3());
    const extent = Math.max(size.x, size.y, size.z, 1e-6);
    this.placeGrid(extent, box.isEmpty() ? 0 : box.min.y, center);
    this.bounds = box.isEmpty() ? new THREE.Sphere(center, 0.5) : box.getBoundingSphere(new THREE.Sphere());
    this.restBox = box.clone();
    let root: THREE.Object3D | null = null;
    model.root.traverse((object) => { if (!root && (object as THREE.Bone).isBone && !(object.parent as THREE.Bone | null)?.isBone) root = object; });
    this.rootBone = root ? { bone: root, rest: (root as THREE.Object3D).getWorldPosition(new THREE.Vector3()) } : null;
    if (keepView && this.home) return;
    this.autoFrame = true;
    this.resize();
    this.frame();
  }

  private placeGrid(extent: number, floor: number, center: THREE.Vector3) {
    this.gridPlace = { extent, floor, center };
    if (this.grid) { this.scene.remove(this.grid); this.grid.geometry.dispose(); (this.grid.material as THREE.Material).dispose(); }
    // A grid step of 1, 10 or 100 units (or a fraction) that suits the model.
    const step = Math.pow(10, Math.floor(Math.log10(extent / 2)));
    const span = Math.ceil((extent * 3) / step) * step;
    this.grid = new THREE.GridHelper(span, Math.round(span / step), this.dark ? 0x6b6080 : 0xb5aa98, this.dark ? 0x3a3448 : 0xddd3c2);
    this.grid.position.set(center.x, floor, center.z);
    this.grid.visible = this.showGrid;
    this.scene.add(this.grid);
  }

  resetView() {
    this.autoFrame = true;
    this.frame();
  }

  setTheme(dark: boolean) {
    if (dark === this.dark) return;
    this.dark = dark;
    if (this.gridPlace) this.placeGrid(this.gridPlace.extent, this.gridPlace.floor, this.gridPlace.center);
  }

  setGrid(visible: boolean) { this.showGrid = visible; if (this.grid) this.grid.visible = visible; }
  setAutoRotate(on: boolean) { this.controls.autoRotate = on; }
  setWireframe(on: boolean) { this.wireframe = on; this.applyWireframe(); }

  private applyWireframe() {
    this.model?.root.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (mesh.isMesh) for (const material of materialsOf(mesh)) (material as THREE.MeshStandardMaterial).wireframe = this.wireframe;
    });
  }

  /**
   * Plays a clip that is not one of the model's own, such as an edited
   * copy, from `time` seconds. Null stops and returns the model to its rest pose.
   */
  playClip(clip: THREE.AnimationClip | null, loop = true, time = 0) {
    if (!this.model) return;
    this.action?.stop();
    this.action = null;
    if (this.loose && this.mixer) this.mixer.uncacheClip(this.loose);
    this.loose = clip;
    if (!clip) { applyRestPose(this.model.root, this.model.rest); this.fitPath(null); return; }
    this.mixer ??= new THREE.AnimationMixer(this.model.root);
    this.action = this.mixer.clipAction(clip);
    this.action.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
    this.action.clampWhenFinished = true;
    this.action.reset().play();
    this.fitPath(clip);
    this.action.time = Math.min(time, clip.duration);
    this.mixer.update(0);
  }

  /**
   * Widens the framing to take in everywhere the clip moves the root bone,
   * so walks and runs with root motion stay in view. Leaves the camera
   * alone once the person has moved it.
   */
  private fitPath(clip: THREE.AnimationClip | null) {
    if (!this.restBox || this.restBox.isEmpty()) return;
    const box = this.restBox.clone();
    if (clip && this.rootBone && this.action && this.mixer) {
      const point = new THREE.Vector3(), low = new THREE.Vector3(Infinity, Infinity, Infinity), high = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
      for (let i = 0; i <= 24; i++) {
        this.action.time = (clip.duration * i) / 24;
        this.mixer.update(0);
        this.rootBone.bone.getWorldPosition(point).sub(this.rootBone.rest);
        low.min(point); high.max(point);
      }
      box.min.add(low); box.max.add(high);
    }
    this.bounds = box.getBoundingSphere(new THREE.Sphere());
    if (this.autoFrame) this.frame();
  }

  /** Shows `object` in the model's space alongside it, replacing and disposing the previous overlay. */
  setOverlay(object: THREE.Object3D | null) {
    if (this.overlay) {
      this.scene.remove(this.overlay);
      this.overlay.traverse((child) => {
        const item = child as THREE.Mesh;
        item.geometry?.dispose();
        for (const material of item.material ? (Array.isArray(item.material) ? item.material : [item.material]) : []) material.dispose();
      });
    }
    this.overlay = object;
    if (object) this.scene.add(object);
  }

  /** Pauses or resumes the playing clip. */
  setPaused(paused: boolean) { if (this.action) this.action.paused = paused; }

  /** Moves the playing clip to `time` seconds and shows that frame. */
  seek(time: number) {
    if (!this.action || !this.mixer) return;
    this.action.time = Math.max(0, Math.min(time, this.action.getClip().duration));
    this.mixer.update(0);
  }

  /** Where the playing clip is, in seconds. */
  clipTime(): number { return this.action?.time ?? 0; }

  /** Plays one animation clip, or stops with -1. */
  play(index: number) {
    if (!this.mixer || !this.model) return;
    this.action?.stop();
    this.action = null;
    const clip = this.model.animations[index];
    if (!clip) return;
    this.action = this.mixer.clipAction(clip);
    this.action.reset().play();
  }

  /** The current frame as a PNG data URL, for tests and thumbnails. */
  snapshot(): string { this.renderer.render(this.scene, this.camera); return this.renderer.domElement.toDataURL("image/png"); }

  dispose() {
    this.renderer.setAnimationLoop(null);
    this.timer.dispose();
    this.observer.disconnect();
    this.controls.dispose();
    this.setOverlay(null);
    if (this.model) this.scene.remove(this.model.root);
    this.scene.environment?.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
