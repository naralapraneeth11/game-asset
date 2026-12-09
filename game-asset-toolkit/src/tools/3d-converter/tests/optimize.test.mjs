import { test } from "node:test";
import assert from "node:assert/strict";
import { Document, getBounds } from "@gltf-transform/core";
import { createIO, documentStats, optimize, readSource } from "../optimize.ts";
import { OPTIMIZE_DEFAULTS, OPTIMIZE_PRESETS, findResource, pickModel, usedExtensions } from "../model.ts";

const io = await createIO();

/** A UV sphere with every triangle's vertices duplicated (as many exporters write), two identical materials, an unused one, an empty socket node, a second UV set and a spin animation with redundant keys. */
async function sampleGlb() {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const rings = 32, segments = 48, positions = [], uvs = [];
  const vertex = (r, s) => { const t = (r / rings) * Math.PI, p = (s / segments) * Math.PI * 2; return [Math.sin(t) * Math.cos(p), Math.cos(t) + 1, Math.sin(t) * Math.sin(p)]; };
  for (let r = 0; r < rings; r++) for (let s = 0; s < segments; s++) {
    for (const [vr, vs] of [[r, s], [r + 1, s], [r + 1, s + 1], [r, s], [r + 1, s + 1], [r, s + 1]]) { positions.push(...vertex(vr, vs)); uvs.push(vs / segments, vr / rings); }
  }
  const position = doc.createAccessor().setType("VEC3").setArray(new Float32Array(positions)).setBuffer(buffer);
  const uv0 = doc.createAccessor().setType("VEC2").setArray(new Float32Array(uvs)).setBuffer(buffer);
  const uv1 = doc.createAccessor().setType("VEC2").setArray(new Float32Array(uvs)).setBuffer(buffer);
  const red = doc.createMaterial("Red").setBaseColorFactor([1, 0, 0, 1]);
  const red2 = doc.createMaterial("Red copy").setBaseColorFactor([1, 0, 0, 1]);
  doc.createMaterial("Unused").setBaseColorFactor([0, 1, 0, 1]);
  const half = positions.length / 6;
  const index = (from, to) => doc.createAccessor().setType("SCALAR").setArray(Uint32Array.from({ length: to - from }, (_, i) => from + i)).setBuffer(buffer);
  const mesh = doc.createMesh("Ball")
    .addPrimitive(doc.createPrimitive().setAttribute("POSITION", position).setAttribute("TEXCOORD_0", uv0).setAttribute("TEXCOORD_1", uv1).setIndices(index(0, half)).setMaterial(red))
    .addPrimitive(doc.createPrimitive().setAttribute("POSITION", position).setAttribute("TEXCOORD_0", uv0).setAttribute("TEXCOORD_1", uv1).setIndices(index(half, half * 2)).setMaterial(red2));
  const ball = doc.createNode("Ball").setMesh(mesh).setTranslation([3, 0, -2]);
  const socket = doc.createNode("hand_socket").setTranslation([0, 2, 0]);
  doc.createScene("Scene").addChild(ball).addChild(socket);
  const times = doc.createAccessor().setType("SCALAR").setArray(new Float32Array([0, 0.5, 1, 1.5, 2])).setBuffer(buffer);
  const q = (angle) => [0, Math.sin(angle / 2), 0, Math.cos(angle / 2)];
  const values = doc.createAccessor().setType("VEC4").setArray(new Float32Array([...q(0), ...q(0), ...q(0), ...q(Math.PI / 2), ...q(Math.PI)])).setBuffer(buffer);
  const sampler = doc.createAnimationSampler().setInput(times).setOutput(values).setInterpolation("LINEAR");
  doc.createAnimation("Spin").addSampler(sampler).addChannel(doc.createAnimationChannel().setTargetNode(ball).setTargetPath("rotation").setSampler(sampler));
  return io.writeBinary(doc);
}

const glb = await sampleGlb();
const run = (settings, resize = null) => optimize(io, { kind: "glb", bytes: glb }, { ...OPTIMIZE_DEFAULTS, ...settings }, resize);

test("lossless cleanup keeps the shape, sockets and lightmap UVs", async () => {
  const { glb: out, before, after } = await run({});
  assert.equal(before.triangles, 32 * 48 * 2);
  assert.equal(after.triangles, before.triangles);
  assert.ok(after.vertices < before.vertices / 3, `${before.vertices} → ${after.vertices} vertices`);
  assert.equal(before.materials, 3);
  assert.equal(after.materials, 1);
  const doc = await io.readBinary(out);
  assert.ok(doc.getRoot().listNodes().some((node) => node.getName() === "hand_socket"), "empty socket node kept");
  assert.ok(doc.getRoot().listMeshes()[0].listPrimitives()[0].getAttribute("TEXCOORD_1"), "second UV set kept");
  assert.equal(after.animations, 1);
});

test("simplify reaches the target on a smooth shape", async () => {
  const { before, after, warnings } = await run({ simplify: 0.5 });
  assert.ok(after.triangles <= before.triangles * 0.55, `${before.triangles} → ${after.triangles}`);
  assert.deepEqual(warnings, []);
});

test("pivot moves the origin to the bottom center", async () => {
  const { glb: out } = await run({ pivot: true });
  const doc = await io.readBinary(out);
  const { min, max } = getBounds(doc.getRoot().listScenes()[0]);
  assert.ok(Math.abs(min[1]) < 1e-4, `bottom at ${min[1]}`);
  assert.ok(Math.abs((min[0] + max[0]) / 2) < 1e-3 && Math.abs((min[2] + max[2]) / 2) < 1e-3, "centered on x and z");
});

test("web compression adds meshopt and quantization, and reads back", async () => {
  const { glb: out, after } = await run({ ...OPTIMIZE_PRESETS.smallest, simplify: 1, textureFormat: "keep" });
  const extensions = usedExtensions({ kind: "glb", bytes: out });
  assert.ok(extensions.includes("EXT_meshopt_compression"), extensions.join());
  assert.ok(extensions.includes("KHR_mesh_quantization"), extensions.join());
  const doc = await io.readBinary(out);
  assert.equal(documentStats(doc).triangles, after.triangles);
  assert.ok(out.byteLength < glb.byteLength / 3, `${glb.byteLength} → ${out.byteLength} bytes`);
});

test("quantize alone stays readable without a decoder", async () => {
  const { glb: out } = await run({ quantize: true });
  const extensions = usedExtensions({ kind: "glb", bytes: out });
  assert.ok(extensions.includes("KHR_mesh_quantization") && !extensions.includes("EXT_meshopt_compression"), extensions.join());
});

test("textures are resized and switched to WebP through the resizer", async () => {
  const doc = await io.readBinary(glb);
  // A PNG header is enough for size detection; the fake resizer stands in for the canvas.
  const png = new Uint8Array(33);
  png.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
  new DataView(png.buffer).setUint32(16, 2048); new DataView(png.buffer).setUint32(20, 2048);
  const texture = doc.createTexture("Albedo").setImage(png).setMimeType("image/png").setURI("albedo.png");
  doc.getRoot().listMaterials()[0].setBaseColorTexture(texture);
  const withTexture = await io.writeBinary(doc);
  const calls = [];
  const resize = async (image, mime, maxSize, target) => { calls.push({ mime, maxSize, target }); return { image: new Uint8Array(10), mime: target }; };
  const { glb: out, before, after } = await optimize(io, { kind: "glb", bytes: withTexture }, { ...OPTIMIZE_DEFAULTS, textureSize: 1024, textureFormat: "webp" }, resize);
  assert.deepEqual(calls, [{ mime: "image/png", maxSize: 1024, target: "image/webp" }]);
  assert.equal(before.maxTexture, 2048);
  assert.ok(after.textureBytes < before.textureBytes);
  assert.ok(usedExtensions({ kind: "glb", bytes: out }).includes("EXT_texture_webp"));
});

test("a glTF with a missing .bin explains what to drop", async () => {
  const json = JSON.stringify({ asset: { version: "2.0" }, buffers: [{ uri: "scene.bin", byteLength: 12 }], images: [{ uri: "textures/wood%20floor.png" }, { uri: "data:image/png;base64,AAAA" }] });
  await assert.rejects(readSource(io, { kind: "gltf", json, resources: {} }), /scene\.bin, wood floor\.png/);
});

test("the model is picked from mixed drops and resources match by name", () => {
  const file = (name) => ({ name });
  assert.equal(pickModel([file("albedo.png"), file("scene.bin"), file("Scene.GLTF")]).kind, "gltf");
  assert.equal(pickModel([file("preview.obj"), file("hero.glb")]).file.name, "hero.glb");
  assert.equal(pickModel([file("readme.txt")]), null);
  assert.equal(findResource([file("Wood Floor.png")], "./textures/Wood%20Floor.png").name, "Wood Floor.png");
});

test("unit scale converts centimeters to meters, animation included", async () => {
  const doc = await io.readBinary(glb);
  // Give the root node an animated translation, which must scale with it.
  const ball = doc.getRoot().listNodes().find((node) => node.getName() === "Ball");
  const buffer = doc.getRoot().listBuffers()[0];
  const times = doc.createAccessor().setType("SCALAR").setArray(new Float32Array([0, 1])).setBuffer(buffer);
  const moves = doc.createAccessor().setType("VEC3").setArray(new Float32Array([3, 0, -2, 3, 100, -2])).setBuffer(buffer);
  const sampler = doc.createAnimationSampler().setInput(times).setOutput(moves);
  doc.createAnimation("Jump").addSampler(sampler).addChannel(doc.createAnimationChannel().setTargetNode(ball).setTargetPath("translation").setSampler(sampler));
  const source = await io.writeBinary(doc);
  const { before, after, glb: out } = await optimize(io, { kind: "glb", bytes: source }, { ...OPTIMIZE_DEFAULTS, scale: 0.01 }, null);
  for (let axis = 0; axis < 3; axis++) assert.ok(Math.abs(after.size[axis] - before.size[axis] * 0.01) < 1e-5, `axis ${axis}: ${before.size[axis]} → ${after.size[axis]}`);
  const result = await io.readBinary(out);
  const node = result.getRoot().listNodes().find((item) => item.getName() === "Ball");
  assert.deepEqual(node.getTranslation().map((v) => Math.round(v * 1000) / 1000), [0.03, 0, -0.02]);
  const jump = result.getRoot().listAnimations().find((item) => item.getName() === "Jump");
  const values = Array.from(jump.listChannels()[0].getSampler().getOutput().getArray());
  assert.ok(Math.abs(values[4] - 1) < 1e-5, `animated height ${values[4]}`);
});

test("scale and pivot together put a meter-sized model on the ground", async () => {
  const { glb: out } = await run({ scale: 0.01, pivot: true });
  const { min } = getBounds((await io.readBinary(out)).getRoot().listScenes()[0]);
  assert.ok(Math.abs(min[1]) < 1e-6);
});
