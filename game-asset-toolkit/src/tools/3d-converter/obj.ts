/**
 * OBJ and MTL from a three.js scene. Writes world-space positions, normals
 * and texture coordinates, an object per mesh and a material switch per
 * material (geometry groups included), plus an MTL with colors, PBR
 * values and texture names. Encoding the texture images is left to the
 * caller, since that needs a canvas. No DOM, so Node tests run it.
 */

import * as THREE from "three";

export interface ObjTexture { name: string; texture: THREE.Texture }
export interface ObjOutput { obj: string; mtl: string; textures: ObjTexture[]; faces: number }

const fixed = (value: number) => {
  const text = value.toFixed(6).replace(/\.?0+$/, "");
  return text === "-0" ? "0" : text;
};
const safe = (name: string, fallback: string) => name.trim().replace(/[^\w.-]+/g, "_").replace(/^_+|_+$/g, "") || fallback;

/**
 * `defaultFlipV` flips V for meshes without a texture to tell by: glTF
 * puts V = 0 at the top of an image, OBJ at the bottom. Meshes whose
 * color texture has flipY off (as glTF loads) are flipped either way.
 */
export function writeObj(root: THREE.Object3D, name: string, defaultFlipV: boolean): ObjOutput {
  root.updateMatrixWorld(true);
  const base = safe(name, "model");
  const lines = [`# Exported by the Rabbit 3D converter`, `mtllib ${base}.mtl`];
  const materialNames = new Map<THREE.Material, string>(), taken = new Set<string>();
  const textureNames = new Map<THREE.Texture, string>(), textures: ObjTexture[] = [];
  const unique = (wanted: string, used: Set<string>) => { let candidate = wanted; for (let n = 2; used.has(candidate.toLowerCase()); n++) candidate = `${wanted}_${n}`; used.add(candidate.toLowerCase()); return candidate; };
  const usedTextures = new Set<string>();
  const materialName = (material: THREE.Material) => {
    if (!materialNames.has(material)) materialNames.set(material, unique(safe(material.name, "material"), taken));
    return materialNames.get(material)!;
  };
  const textureFile = (texture: THREE.Texture, fallback: string) => {
    if (!textureNames.has(texture)) {
      const file = `${unique(safe(texture.name, fallback), usedTextures)}.png`;
      textureNames.set(texture, file);
      textures.push({ name: file, texture });
    }
    return `textures/${textureNames.get(texture)}`;
  };

  let vertexBase = 1, uvBase = 1, normalBase = 1, faces = 0;
  const point = new THREE.Vector3(), normal = new THREE.Vector3(), normalMatrix = new THREE.Matrix3();
  const meshNames = new Set<string>();
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    const geometry = mesh.geometry, position = geometry.getAttribute("position");
    if (!position) return;
    const normals = geometry.getAttribute("normal"), uvs = geometry.getAttribute("uv");
    const materials = (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).filter(Boolean);
    const textured = materials.find((material) => (material as THREE.MeshStandardMaterial).map) as THREE.MeshStandardMaterial | undefined;
    const flipV = textured?.map ? textured.map.flipY === false : defaultFlipV;
    normalMatrix.getNormalMatrix(mesh.matrixWorld);
    lines.push(`o ${unique(safe(mesh.name, "mesh"), meshNames)}`);
    for (let i = 0; i < position.count; i++) {
      point.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld);
      lines.push(`v ${fixed(point.x)} ${fixed(point.y)} ${fixed(point.z)}`);
    }
    if (uvs) for (let i = 0; i < uvs.count; i++) lines.push(`vt ${fixed(uvs.getX(i))} ${fixed(flipV ? 1 - uvs.getY(i) : uvs.getY(i))}`);
    if (normals) for (let i = 0; i < normals.count; i++) {
      normal.fromBufferAttribute(normals, i).applyMatrix3(normalMatrix).normalize();
      lines.push(`vn ${fixed(normal.x)} ${fixed(normal.y)} ${fixed(normal.z)}`);
    }
    const index = geometry.index, count = index ? index.count : position.count;
    const vertex = (k: number) => (index ? index.getX(k) : k);
    const ref = (i: number) => `${i + vertexBase}${uvs || normals ? `/${uvs ? i + uvBase : ""}` : ""}${normals ? `/${i + normalBase}` : ""}`;
    // A negative world scale mirrors the mesh, which would turn its faces inside out.
    const mirrored = mesh.matrixWorld.determinant() < 0;
    const groups = geometry.groups.length ? geometry.groups : [{ start: 0, count, materialIndex: 0 }];
    for (const group of groups) {
      const material = materials[group.materialIndex ?? 0] ?? materials[0];
      if (material) lines.push(`usemtl ${materialName(material)}`);
      const end = Math.min(count, group.start + group.count);
      for (let k = group.start; k + 2 < end; k += 3) {
        const a = vertex(k), b = vertex(k + 1), c = vertex(k + 2);
        lines.push(mirrored ? `f ${ref(a)} ${ref(c)} ${ref(b)}` : `f ${ref(a)} ${ref(b)} ${ref(c)}`);
        faces++;
      }
    }
    vertexBase += position.count;
    if (uvs) uvBase += uvs.count;
    if (normals) normalBase += normals.count;
  });

  const mtl = [`# Materials for ${base}.obj`];
  const color = new THREE.Color();
  for (const [material, mtlName] of materialNames) {
    const standard = material as THREE.MeshStandardMaterial;
    mtl.push("", `newmtl ${mtlName}`);
    color.set(standard.color ?? 0xffffff);
    const rgb = color.getRGB({ r: 0, g: 0, b: 0 }, THREE.SRGBColorSpace);
    mtl.push(`Kd ${fixed(rgb.r)} ${fixed(rgb.g)} ${fixed(rgb.b)}`);
    if (standard.emissive && standard.emissive.getHex()) {
      const glow = standard.emissive.getRGB({ r: 0, g: 0, b: 0 }, THREE.SRGBColorSpace);
      mtl.push(`Ke ${fixed(glow.r)} ${fixed(glow.g)} ${fixed(glow.b)}`);
    }
    if (standard.transparent && standard.opacity < 1) mtl.push(`d ${fixed(standard.opacity)}`);
    if (typeof standard.roughness === "number") {
      mtl.push(`Ns ${Math.round((1 - standard.roughness) ** 2 * 900 + 10)}`, `Pr ${fixed(standard.roughness)}`, `Pm ${fixed(standard.metalness ?? 0)}`);
    }
    if (standard.map) mtl.push(`map_Kd ${textureFile(standard.map, `${mtlName}_color`)}`);
    if (standard.normalMap) mtl.push(`map_Bump -bm 1 ${textureFile(standard.normalMap, `${mtlName}_normal`)}`);
    if (standard.emissiveMap) mtl.push(`map_Ke ${textureFile(standard.emissiveMap, `${mtlName}_emissive`)}`);
  }
  return { obj: lines.join("\n") + "\n", mtl: mtl.join("\n") + "\n", textures, faces };
}
