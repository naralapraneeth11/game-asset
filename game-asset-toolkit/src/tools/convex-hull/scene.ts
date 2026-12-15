/**
 * The three.js side of the Convex Hull Generator: the model's triangles in
 * its rest pose, ready for the engine, and the hulls as a viewer overlay.
 * Loaded on demand with the 3D viewer.
 */

import * as THREE from "three";
import { restCopy, type LoadedModel } from "../3d-converter/viewer";
import type { HullSet } from "./hulls";

export const MAX_TRIANGLES = 2_000_000;

export interface MeshData {
  positions: Float32Array;
  indices: Uint32Array;
  triangles: number;
  /** The longest side of the model's box, in its own units. */
  size: number;
}

/**
 * Every visible mesh's triangles in model space, posed at rest: skinning
 * and morph targets applied the way the viewer draws them, then each
 * mesh's world transform, once per instance for instanced meshes. Lines
 * and points are left out.
 */
export function collectTriangles(model: LoadedModel): MeshData {
  const copy = restCopy(model);
  copy.updateMatrixWorld(true);
  const meshes: THREE.Mesh[] = [];
  copy.traverseVisible((object) => {
    const mesh = object as THREE.Mesh;
    if (mesh.isMesh && mesh.geometry?.getAttribute("position")) meshes.push(mesh);
  });
  const copies = (mesh: THREE.Mesh) => ((mesh as THREE.InstancedMesh).isInstancedMesh ? (mesh as THREE.InstancedMesh).count : 1);
  let vertices = 0, indexCount = 0;
  for (const mesh of meshes) {
    const count = mesh.geometry.getAttribute("position").count;
    vertices += count * copies(mesh);
    indexCount += Math.floor((mesh.geometry.index?.count ?? count) / 3) * 3 * copies(mesh);
  }
  if (indexCount / 3 > MAX_TRIANGLES) throw new Error(`This model has ${Math.round(indexCount / 3).toLocaleString("en-US")} triangles; the hull generator takes up to 2 million. Simplify it first, for example with the 3D Model Converter.`);
  const positions = new Float32Array(vertices * 3), indices = new Uint32Array(indexCount);
  const point = new THREE.Vector3(), box = new THREE.Box3(), instance = new THREE.Matrix4(), world = new THREE.Matrix4();
  let base = 0, at = 0;
  for (const mesh of meshes) {
    const geometry = mesh.geometry, count = geometry.getAttribute("position").count;
    const index = geometry.index, total = Math.floor((index?.count ?? count) / 3) * 3;
    for (let n = 0; n < copies(mesh); n++) {
      if ((mesh as THREE.InstancedMesh).isInstancedMesh) {
        (mesh as THREE.InstancedMesh).getMatrixAt(n, instance);
        world.multiplyMatrices(mesh.matrixWorld, instance);
      } else world.copy(mesh.matrixWorld);
      for (let i = 0; i < count; i++) {
        mesh.getVertexPosition(i, point).applyMatrix4(world);
        positions[(base + i) * 3] = point.x; positions[(base + i) * 3 + 1] = point.y; positions[(base + i) * 3 + 2] = point.z;
        box.expandByPoint(point);
      }
      for (let j = 0; j < total; j++) indices[at++] = base + (index ? index.getX(j) : j);
      base += count;
    }
  }
  const size = box.isEmpty() ? 0 : Math.max(...box.getSize(new THREE.Vector3()).toArray());
  return { positions, indices, triangles: indexCount / 3, size };
}

/** A distinct color for hull `index`, spread by the golden angle. */
export function hullColor(index: number, dark: boolean): THREE.Color {
  return new THREE.Color().setHSL((index * 0.618034 + 0.08) % 1, 0.72, dark ? 0.62 : 0.5);
}

/** The hulls as translucent flat-shaded solids with their edges outlined. */
export function hullOverlay(set: HullSet, dark: boolean): THREE.Group {
  const group = new THREE.Group();
  group.name = "Convex hulls";
  set.hulls.forEach((hull, index) => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(hull.points, 3));
    geometry.setIndex(new THREE.BufferAttribute(hull.triangles, 1));
    const color = hullColor(index, dark);
    const solid = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: 0.75, metalness: 0, transparent: true, opacity: 0.6, depthWrite: false, side: THREE.DoubleSide }));
    solid.renderOrder = 2;
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geometry, 1), new THREE.LineBasicMaterial({ color: color.clone().multiplyScalar(dark ? 1.25 : 0.55) }));
    edges.renderOrder = 3;
    group.add(solid, edges);
  });
  return group;
}

/** How the model is drawn under the hulls. */
export type ModelLook = "ghost" | "solid" | "hidden";

const originals = new WeakMap<THREE.Material, { transparent: boolean; opacity: number; depthWrite: boolean }>();

/** Fades, restores or hides the model's own meshes. */
export function setModelLook(model: LoadedModel, look: ModelLook) {
  model.root.visible = look !== "hidden";
  model.root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      if (!material) continue;
      if (!originals.has(material)) originals.set(material, { transparent: material.transparent, opacity: material.opacity, depthWrite: material.depthWrite });
      const original = originals.get(material)!;
      const ghost = look === "ghost";
      material.transparent = ghost || original.transparent;
      material.opacity = ghost ? Math.min(original.opacity, 0.22) : original.opacity;
      material.depthWrite = ghost ? false : original.depthWrite;
      material.needsUpdate = true;
    }
  });
}
