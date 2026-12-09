import { test } from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { OBJLoader } from "three/addons/loaders/OBJLoader.js";
import { writeObj } from "../obj.ts";

const crate = () => {
  const texture = new THREE.Texture();
  texture.name = "wood planks";
  texture.flipY = false; // as GLTFLoader loads it
  const material = new THREE.MeshStandardMaterial({ name: "Wood", color: 0xff8040, roughness: 0.6, metalness: 0.1, map: texture });
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 1, 1), material);
  mesh.name = "Crate";
  mesh.position.set(5, 0, 0);
  const group = new THREE.Group();
  group.add(mesh);
  return group;
};

test("geometry, normals and UVs in world space, with a material per face", () => {
  const { obj, faces } = writeObj(crate(), "crate", true);
  assert.equal(faces, 12);
  assert.match(obj, /^mtllib crate\.mtl$/m);
  assert.match(obj, /^usemtl Wood$/m);
  assert.equal(obj.match(/^v /gm).length, 24);
  assert.equal(obj.match(/^vt /gm).length, 24);
  assert.equal(obj.match(/^vn /gm).length, 24);
  const xs = obj.match(/^v (\S+)/gm).map((line) => Number(line.split(" ")[1]));
  assert.equal(Math.min(...xs), 4);
  assert.equal(Math.max(...xs), 6);
  assert.match(obj, /^f \d+\/\d+\/\d+ \d+\/\d+\/\d+ \d+\/\d+\/\d+$/m);
});

test("three's own OBJ loader reads it back", () => {
  const { obj } = writeObj(crate(), "crate", true);
  const loaded = new OBJLoader().parse(obj);
  let triangles = 0;
  loaded.traverse((object) => { if (object.isMesh) triangles += object.geometry.getAttribute("position").count / 3; });
  assert.equal(triangles, 12);
});

test("glTF textures flip V; the MTL names textures and PBR values", () => {
  const source = crate();
  const box = source.children[0].geometry.getAttribute("uv");
  const { obj, mtl, textures } = writeObj(source, "crate", false);
  const firstV = Number(obj.match(/^vt \S+ (\S+)$/m)[1]);
  assert.equal(firstV, 1 - box.getY(0), "flipped because the map has flipY off");
  assert.match(mtl, /^newmtl Wood$/m);
  assert.match(mtl, /^Kd 1 0\.50\d+ 0\.25\d+$/m);
  assert.match(mtl, /^Pr 0\.6$/m);
  assert.match(mtl, /^map_Kd textures\/wood_planks\.png$/m);
  assert.deepEqual(textures.map((item) => item.name), ["wood_planks.png"]);
});

test("multi-material geometry groups and mirrored meshes", () => {
  const geometry = new THREE.BoxGeometry(1, 1, 1); // six groups
  const mesh = new THREE.Mesh(geometry, ["A", "B", "A", "B", "A", "B"].map((name) => new THREE.MeshStandardMaterial({ name })));
  const { obj, mtl } = writeObj(mesh, "box", false);
  assert.equal(obj.match(/^usemtl /gm).length, 6);
  assert.equal(mtl.match(/^newmtl /gm).length, 6, "same-named materials get unique names");
  mesh.scale.set(-1, 1, 1);
  const mirrored = writeObj(mesh, "box", false).obj.match(/^f .+$/m)[0];
  const normal = writeObj(new THREE.Mesh(geometry, mesh.material), "box", false).obj.match(/^f .+$/m)[0];
  const order = (line) => line.split(" ").slice(1).map((ref) => ref.split("/")[0]);
  assert.deepEqual(order(mirrored), [order(normal)[0], order(normal)[2], order(normal)[1]]);
});
