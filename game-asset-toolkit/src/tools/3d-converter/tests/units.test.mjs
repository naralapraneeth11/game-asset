import { test } from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { MODEL_TASKS, UNIT_SCALES, defaultScale, exportFileName, unitOptions } from "../model.ts";
import { hasVertexColors, styleMesh } from "../viewer.ts";

test("default scale goes from the file's unit to the output's", () => {
  // glTF is in meters: kept for GLB, OBJ and USDZ, ×1000 for slicers.
  assert.equal(defaultScale(1, "glb", "glb-to-obj"), 1);
  assert.equal(defaultScale(1, "glb", "glb-to-usdz"), 1);
  assert.equal(defaultScale(1, "glb", "glb-to-stl"), 1000);
  // FBX in centimeters.
  assert.equal(defaultScale(0.01, "fbx", "fbx-to-glb"), 0.01);
  assert.equal(defaultScale(0.01, "fbx", "glb-to-stl"), 10);
  assert.equal(defaultScale(0.0254, "fbx", "glb-to-stl"), 25.4);
  assert.equal(defaultScale(0.001, "fbx", "glb-to-stl"), 1);
  // STL does not say; on the STL to GLB page it is taken as millimeters.
  assert.equal(defaultScale(null, "stl", "stl-to-glb"), 0.001);
  assert.equal(defaultScale(null, "stl", "glb-to-stl"), 1);
  assert.equal(defaultScale(null, "stl"), 1);
  assert.equal(defaultScale(null, "obj", "obj-to-glb"), 1);
  // A unit with no menu entry stays as it is rather than snapping to a wrong one.
  assert.equal(defaultScale(0.1, "fbx", "fbx-to-glb"), 1);
  for (const id of Object.keys(MODEL_TASKS)) assert.ok(UNIT_SCALES.some((unit) => unit.value === defaultScale(1, "glb", id)), id);
});

test("unit menus offer millimeters for STL and meters elsewhere", () => {
  const stl = unitOptions("stl").map((unit) => unit.value), glb = unitOptions("glb").map((unit) => unit.value);
  assert.deepEqual(stl, [1, 1000, 10, 25.4]);
  assert.deepEqual(glb, [1, 0.01, 0.001, 0.0254, 100]);
  assert.deepEqual(unitOptions("obj"), unitOptions("usdz"));
});

test("OBJ downloads as a ZIP", () => {
  assert.equal(exportFileName("crate", "obj"), "crate.zip");
  assert.equal(exportFileName("crate", "stl"), "crate.stl");
  assert.equal(exportFileName("crate", "usdz"), "crate.usdz");
});

function stlModel(geometry) {
  const root = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: 0xb9b4c4 }));
  return { kind: "stl", name: "part", root, animations: [], missing: [], source: null, bytes: 0, metersPerUnit: null, rest: [], urls: [] };
}

test("smooth shading rounds curves and keeps hard edges", () => {
  // A 32-sided cylinder, 2 cm across, in meters: small enough that three's own crease helper would merge vertices it should not.
  const geometry = new THREE.CylinderGeometry(0.01, 0.01, 0.02, 32, 1).toNonIndexed();
  geometry.computeVertexNormals();
  const model = stlModel(geometry);
  const flatNormals = Float32Array.from(geometry.getAttribute("normal").array);
  styleMesh(model, "#ff8040", true);
  const smooth = model.root.geometry;
  assert.notEqual(smooth, geometry);
  assert.equal(smooth.getAttribute("position").count, geometry.getAttribute("position").count);
  const normals = smooth.getAttribute("normal"), positions = smooth.getAttribute("position");
  let sideRadial = 0, side = 0, capFlat = 0, cap = 0;
  const n = new THREE.Vector3(), p = new THREE.Vector3();
  for (let i = 0; i < normals.count; i++) {
    n.fromBufferAttribute(normals, i); p.fromBufferAttribute(positions, i);
    if (Math.abs(n.y) > 0.99) { cap++; if (Math.abs(n.y) > 0.9999) capFlat++; continue; }
    side++;
    // On the sides, smooth normals point out from the axis (within 2°; flat ones are 5.6° off).
    const radial = new THREE.Vector3(p.x, 0, p.z).normalize();
    if (n.dot(radial) > 0.999 && Math.abs(n.y) < 1e-6) sideRadial++;
  }
  assert.ok(side > 0 && cap > 0);
  assert.equal(sideRadial, side, "every side normal points out from the axis");
  // Flat normals do not, so the check means something.
  let flatRadial = 0;
  for (let i = 0; i < flatNormals.length / 3; i++) { n.fromArray(flatNormals, i * 3); p.fromBufferAttribute(positions, i); if (Math.abs(n.y) < 0.99 && n.dot(new THREE.Vector3(p.x, 0, p.z).normalize()) > 0.999) flatRadial++; }
  assert.equal(flatRadial, 0);
  assert.equal(capFlat, cap, "cap normals stay flat at the 90° edge");
  // The color is set in sRGB, and the flat geometry comes back untouched.
  assert.equal(model.root.material.color.getHexString(), "ff8040");
  styleMesh(model, "#ff8040", false);
  assert.equal(model.root.geometry, geometry);
  assert.deepEqual(Float32Array.from(geometry.getAttribute("normal").array), flatNormals);
  styleMesh(model, "#ff8040", true);
  assert.equal(model.root.geometry, smooth, "the smooth geometry is made once");
});

test("vertex-colored meshes keep their colors", () => {
  const geometry = new THREE.BoxGeometry(1, 1, 1).toNonIndexed();
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(new Float32Array(geometry.getAttribute("position").count * 3).fill(0.5), 3));
  const model = stlModel(geometry);
  model.root.material.vertexColors = true;
  assert.equal(hasVertexColors(model), true);
  styleMesh(model, "#ff0000", false);
  assert.equal(model.root.material.color.getHexString(), "ffffff");
  assert.equal(hasVertexColors(stlModel(new THREE.BoxGeometry())), false);
});
