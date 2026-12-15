import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { HULL_DEFAULTS, HullEngine, HullError, decodeHulls, hullTotals } from "../hulls.ts";
import { godotScene, hullsJson, hullsObj, placesFor, unityHullsClass, unityScript } from "../exports.ts";

const root = new URL("../../../../", import.meta.url);
const engine = await HullEngine.fromBytes(readFileSync(new URL("public/tools/convex-hull/hull-engine.wasm", root)));

/** An axis-aligned box as a closed mesh, appended to `mesh`. */
function cuboid(mesh, [x0, y0, z0], [x1, y1, z1]) {
  const base = mesh.positions.length / 3;
  for (let i = 0; i < 8; i++) mesh.positions.push(i & 1 ? x1 : x0, i & 2 ? y1 : y0, i & 4 ? z1 : z0);
  for (const [a, b, c, d] of [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]]) mesh.indices.push(...[a, b, c, a, c, d].map((i) => base + i));
  return mesh;
}
const arrays = (mesh) => [new Float32Array(mesh.positions), new Uint32Array(mesh.indices)];
/** An L of two boxes, which one hull fills in. */
const lShape = () => cuboid(cuboid({ positions: [], indices: [] }, [0, 0, 0], [3, 1, 1]), [0, 1, 0], [1, 3, 1]);

function outward(hull) {
  const p = hull.points, n = p.length / 3;
  const center = [0, 1, 2].map((k) => { let sum = 0; for (let i = 0; i < n; i++) sum += p[i * 3 + k]; return sum / n; });
  for (let t = 0; t < hull.triangles.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => [0, 1, 2].map((axis) => p[hull.triangles[t + k] * 3 + axis]));
    const u = b.map((v, k) => v - a[k]), v = c.map((w, k) => w - a[k]);
    const normal = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    if (normal.reduce((sum, value, k) => sum + value * (a[k] - center[k]), 0) <= 0) return false;
  }
  return true;
}

test("one hull of an L fills the corner; several hulls follow it", () => {
  const [positions, indices] = arrays(lShape());
  const one = engine.compute(positions, indices, { ...HULL_DEFAULTS, mode: "single" });
  assert.equal(one.hulls.length, 1);
  assert.ok(one.excess > 0.3, `one hull's extra volume: ${one.excess}`);
  assert.ok(Math.abs(one.hulls[0].volume - 7) < 0.05, `hull volume ${one.hulls[0].volume}`);
  const several = engine.compute(positions, indices, { ...HULL_DEFAULTS, maxHulls: 4 });
  assert.ok(several.hulls.length >= 2 && several.hulls.length <= 4, `${several.hulls.length} hulls`);
  assert.ok(several.fit > 0.99 && several.excess < 0.1, JSON.stringify({ fit: several.fit, excess: several.excess }));
  assert.ok(several.hulls.every(outward), "triangles wind outward");
  const totals = hullTotals(several);
  assert.equal(totals.points, several.hulls.reduce((sum, hull) => sum + hull.points.length / 3, 0));
});

test("the point cap holds, and engines' limits are respected", () => {
  // A 48-sided prism has 96 corners.
  const mesh = { positions: [], indices: [] };
  for (let i = 0; i < 48; i++) { const a = (i / 48) * Math.PI * 2; mesh.positions.push(Math.cos(a), 0, Math.sin(a), Math.cos(a), 2, Math.sin(a)); }
  for (let i = 0; i < 48; i++) { const j = (i + 1) % 48; mesh.indices.push(i * 2, j * 2, j * 2 + 1, i * 2, j * 2 + 1, i * 2 + 1); }
  for (let i = 1; i < 47; i++) mesh.indices.push(0, (i + 1) * 2, i * 2, 1, i * 2 + 1, (i + 1) * 2 + 1);
  const [positions, indices] = arrays(mesh);
  for (const maxPoints of [8, 32, 128]) {
    const set = engine.compute(positions, indices, { ...HULL_DEFAULTS, mode: "single", maxPoints });
    const hull = set.hulls[0];
    assert.ok(hull.points.length / 3 <= Math.min(maxPoints, 96), `${hull.points.length / 3} points for a cap of ${maxPoints}`);
    assert.ok(hull.triangles.length / 3 <= 255, "within Unity's 255 triangles");
    if (maxPoints < 96) assert.ok(set.cut > 0, "a capped hull reports its trim");
    else assert.equal(set.cut, 0);
  }
});

test("flat and empty meshes are refused with a reason", () => {
  assert.throws(() => engine.compute(new Float32Array(0), new Uint32Array(0), HULL_DEFAULTS), (error) => error instanceof HullError && /no triangles/.test(error.message));
  const square = new Float32Array([0, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1]);
  assert.throws(() => engine.compute(square, new Uint32Array([0, 1, 2, 0, 2, 3]), HULL_DEFAULTS), (error) => error instanceof HullError && /flat/.test(error.message));
  // The engine stays usable after a refusal.
  const [positions, indices] = arrays(lShape());
  assert.ok(engine.compute(positions, indices, HULL_DEFAULTS).hulls.length >= 1);
});

test("decodeHulls reads the engine's layout", () => {
  const words = new Uint32Array(5 + 4 + 4 * 3 + 4 * 3);
  const floats = new Float32Array(words.buffer);
  words[0] = 1; floats[1] = 0.98; floats[2] = NaN; floats[3] = 0.25; words[4] = 3;
  words[5] = 4; words[6] = 4; floats[7] = 1 / 6; floats[8] = 0.25;
  floats.set([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1], 9);
  words.set([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3], 21);
  const set = decodeHulls(words);
  assert.equal(set.excess, null);
  assert.equal(set.parts, 3);
  assert.ok(Math.abs(set.fit - 0.98) < 1e-6);
  assert.deepEqual(Array.from(set.hulls[0].triangles), [0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]);
  assert.equal(set.hulls[0].points.length, 12);
});

test("exports: Godot scene, Unity component, JSON and OBJ carry every hull", () => {
  const [positions, indices] = arrays(lShape());
  const set = engine.compute(positions, indices, { ...HULL_DEFAULTS, maxHulls: 3 });
  const model = { name: "my crate.v2", fileName: "my crate.v2.glb", set, size: 3 };
  const count = set.hulls.length;

  const scene = godotScene(model, { body: "static", scale: 1 });
  assert.match(scene, /^\[gd_scene load_steps=\d+ format=3\]/);
  assert.match(scene, /\[node name="my_crate_v2" type="StaticBody3D"\]/);
  assert.equal(scene.match(/type="ConvexPolygonShape3D"/g).length, count);
  assert.equal(scene.match(/type="CollisionShape3D" parent="\."/g).length, count);
  const firstPoints = scene.match(/points = PackedVector3Array\(([^)]*)\)/)[1].split(", ").length;
  assert.equal(firstPoints, set.hulls[0].points.length);

  const script = unityScript(model, { body: "sensor", scale: 0.5 });
  assert.equal(unityHullsClass("my crate.v2"), "MyCrateV2ConvexHulls");
  assert.equal(unityHullsClass("2d ball"), "Model2dBallConvexHulls");
  assert.match(script, /public class MyCrateV2ConvexHulls : MonoBehaviour/);
  assert.match(script, /public bool isTrigger = true;/);
  assert.equal(script.match(/^ {8}new\[\] \{ [-\d.]+f,/gm).length, count);
  // X is mirrored and scaled: the L spans x 0..3, so Unity sees 0..-1.5.
  const xs = [...script.matchAll(/new\[\] \{ ([^}]*)\}/g)].slice(0, count).flatMap((match) => match[1].split(", ").filter((_, i) => i % 3 === 0).map((value) => Number(value.replace("f", ""))));
  assert.ok(Math.min(...xs) >= -1.5 - 1e-3 && Math.max(...xs) <= 1e-3, `x from ${Math.min(...xs)} to ${Math.max(...xs)}`);

  const json = JSON.parse(hullsJson(model, { body: "dynamic", scale: 2 }));
  assert.equal(json.hulls.length, count);
  assert.equal(json.scale, 2);
  const ys = json.hulls.flatMap((hull) => hull.points.filter((_, i) => i % 3 === 1));
  assert.ok(Math.max(...ys) > 5.9 && Math.max(...ys) <= 6.001, `scaled height ${Math.max(...ys)}`);
  json.hulls.forEach((hull, i) => assert.deepEqual(hull.triangles, Array.from(set.hulls[i].triangles)));

  const obj = hullsObj(model, { body: "dynamic", scale: 1 });
  const vertices = obj.split("\n").filter((line) => line.startsWith("v ")).length;
  assert.equal(obj.split("\n").filter((line) => line.startsWith("o Hull_")).length, count);
  assert.equal(vertices, hullTotals(set).points);
  const faceIndices = obj.split("\n").filter((line) => line.startsWith("f ")).flatMap((line) => line.slice(2).split(" ").map(Number));
  assert.equal(Math.min(...faceIndices), 1);
  assert.equal(Math.max(...faceIndices), vertices);
});

test("coordinates keep about 1/10 000 of the model's size", () => {
  assert.equal(placesFor(1.6), 4);
  assert.equal(placesFor(0.06), 6);
  assert.equal(placesFor(25), 3);
  assert.equal(placesFor(5000), 3);
  assert.equal(placesFor(0), 4);
});
