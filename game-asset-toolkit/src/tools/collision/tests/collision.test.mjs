import assert from "node:assert/strict";
import test from "node:test";
import {
  alphaChannel, alphaMask, area, backgroundKey, cleanMask, convexHull, convexParts, enclosingCircle, isConvex, isSimple, outlineField, simplify, simplifyHull, traceContours,
} from "../geometry.ts";
import { trace, partsOf, TRACE_DEFAULTS } from "../shapes.ts";
import { EXPORT_DEFAULTS, genericJson, godotScene, isAxisBox, num, phaserJson, unityClassName, unityScript, arcadeSnippet } from "../exports.ts";

/** An RGBA image from a function of pixel → alpha. */
function image(width, height, alphaAt, rgb = [200, 100, 50]) {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4;
    data.set([...rgb, alphaAt(x, y)], i);
  }
  return data;
}
const settings = (extra = {}) => ({ ...TRACE_DEFAULTS, ...extra });
const close = (a, b, epsilon = 1e-6) => Math.abs(a - b) <= epsilon;

test("a solid rectangle traces to its pixel edges", () => {
  const rgba = image(10, 8, (x, y) => (x >= 2 && x < 7 && y >= 1 && y < 6 ? 255 : 0));
  const { body } = trace(rgba, 10, 8, settings());
  assert.equal(body.polygons.length, 1);
  const polygon = body.polygons[0];
  assert.equal(polygon.length, 4, `got ${JSON.stringify(polygon)}`);
  const xs = polygon.map((p) => p[0]).sort((a, b) => a - b), ys = polygon.map((p) => p[1]).sort((a, b) => a - b);
  assert.ok(close(xs[0], 2, 0.01) && close(xs[3], 7, 0.01) && close(ys[0], 1, 0.01) && close(ys[3], 6, 0.01), JSON.stringify(polygon));
  assert.ok(close(area(polygon), 25, 0.05) && area(polygon) > 0);
});

test("anti-aliased edges land between pixels, at the alpha threshold", () => {
  // Column 5 is half transparent: at threshold 128 the edge sits a little inside it.
  const rgba = image(10, 4, (x) => (x < 5 ? 255 : x === 5 ? 191 : 0));
  const field = outlineField(alphaChannel(rgba), alphaMask(alphaChannel(rgba), 10, 4, 128).solid, 10, 4, 128, 0);
  const [loop] = traceContours(field, 10, 4);
  const right = Math.max(...loop.map((p) => p[0]));
  // Between pixel centers 5.5 (alpha 191) and 6.5 (alpha 0): 191 - 127.5 over 191 of the way.
  assert.ok(close(right, 5.5 + 63.5 / 191, 1e-6), `right edge at ${right}`);
});

test("specks are dropped, holes are filled, and diagonal neighbors stay one piece", () => {
  const rgba = image(20, 20, (x, y) => {
    if (x === 17 && y === 17) return 255; // a one-pixel speck
    const ring = x >= 2 && x < 12 && y >= 2 && y < 12 && !(x >= 5 && x < 9 && y >= 5 && y < 9);
    return ring ? 255 : 0;
  });
  const traced = trace(rgba, 20, 20, settings({ minSpeck: 4 }));
  assert.equal(traced.specks, 1);
  assert.equal(traced.holes, 1);
  assert.equal(traced.body.polygons.length, 1);
  assert.ok(close(area(traced.body.polygons[0]), 100, 0.1), "the hole is filled");
  const diagonal = image(6, 6, (x, y) => ((x === 2 && y === 2) || (x === 3 && y === 3) ? 255 : 0));
  const mask = cleanMask(alphaMask(alphaChannel(diagonal), 6, 6, 128), 1);
  assert.equal(mask.parts, 1);
  assert.equal(traceContours(outlineField(alphaChannel(diagonal), mask.solid, 6, 6, 128, 0), 6, 6).length, 1);
});

test("growing and shrinking move the outline by the offset", () => {
  const rgba = image(30, 30, (x, y) => (x >= 10 && x < 20 && y >= 10 && y < 20 ? 255 : 0));
  for (const offset of [-2, 3]) {
    const { body } = trace(rgba, 30, 30, settings({ offset, tolerance: 0.5 }));
    const xs = body.polygons[0].map((p) => p[0]);
    assert.ok(close(Math.min(...xs), 10 - offset, 0.05) && close(Math.max(...xs), 20 + offset, 0.05), `offset ${offset}: ${Math.min(...xs)}..${Math.max(...xs)}`);
  }
});

test("opaque images are keyed by their corner color", () => {
  const rgba = image(12, 12, () => 255, [0, 255, 0]);
  for (let y = 3; y < 9; y++) for (let x = 3; x < 9; x++) rgba.set([200, 30, 30, 255], (y * 12 + x) * 4);
  assert.deepEqual(backgroundKey(rgba, 12, 12), [0, 255, 0]);
  const traced = trace(rgba, 12, 12, settings());
  assert.deepEqual(traced.keyed, [0, 255, 0]);
  assert.ok(close(area(traced.body.polygons[0]), 36, 0.5));
});

/** A star with `points` arms, concave between them. */
function star(points, outer = 50, inner = 20, cx = 60, cy = 60) {
  return Array.from({ length: points * 2 }, (_, k) => { const r = k % 2 ? inner : outer, a = (Math.PI * k) / points; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; });
}

test("convex parts are convex, at most 8 corners, and exactly cover the polygon", () => {
  const shapes = [star(5), star(9, 50, 35), star(3, 50, 10), [[0, 0], [100, 0], [100, 100], [60, 100], [60, 30], [40, 30], [40, 100], [0, 100]]];
  // A random simple polygon: a star-shaped wobble.
  let seed = 7; const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  shapes.push(Array.from({ length: 60 }, (_, k) => { const a = (2 * Math.PI * k) / 60, r = 30 + rand() * 40; return [100 + r * Math.cos(a), 100 + r * Math.sin(a)]; }));
  for (const polygon of shapes) {
    const parts = convexParts(polygon, 8);
    assert.ok(parts.length >= 1);
    for (const part of parts) { assert.ok(isConvex(part, 1e-7), "convex"); assert.ok(part.length <= 8, "≤ 8 corners"); }
    const total = parts.reduce((sum, part) => sum + area(part), 0);
    assert.ok(close(total, Math.abs(area(polygon)), 1e-6 * Math.abs(area(polygon))), `area ${total} vs ${area(polygon)}`);
  }
  // A convex polygon with 12 corners needs two parts of at most 8.
  const dodecagon = Array.from({ length: 12 }, (_, k) => [Math.cos((Math.PI * k) / 6) * 10, Math.sin((Math.PI * k) / 6) * 10]);
  assert.equal(convexParts(dodecagon, 8).length, 2);
  assert.equal(convexParts(dodecagon, 16).length, 1);
  // A five-pointed star needs at least 3 convex parts; we should find a small number.
  assert.ok(convexParts(star(5), 8).length <= 5);
});

test("simplifying never makes a polygon cross itself", () => {
  // A comb: narrow teeth that a loose tolerance would cut across.
  const comb = [[0, 0], [1, 0]];
  for (let k = 0; k < 10; k++) comb.push([1 + k * 2, 20], [2 + k * 2, 20], [2 + k * 2, 0.5], [3 + k * 2, 0.5]);
  comb.push([22, 0], [22, 25], [0, 25]);
  for (const tolerance of [0.5, 2, 5, 10]) { const out = simplify(comb, tolerance); assert.ok(isSimple(out), `tolerance ${tolerance}`); assert.ok(area(out) > 0); }
});

test("hull, simplified hull and enclosing circle", () => {
  const points = [[0, 0], [10, 0], [10, 10], [0, 10], [5, 5], [5, 0.2], [10, 5]];
  const hull = convexHull(points);
  assert.equal(hull.length, 4);
  assert.ok(isConvex(hull));
  const round = Array.from({ length: 40 }, (_, k) => [Math.cos((2 * Math.PI * k) / 40) * 50, Math.sin((2 * Math.PI * k) / 40) * 50]);
  const fewer = simplifyHull(convexHull(round), 1.5);
  assert.ok(fewer.length < 40 && isConvex(fewer));
  assert.equal(simplifyHull(convexHull(round), 0, 8).length, 8);
  const circle = enclosingCircle(round);
  assert.ok(close(circle.x, 0, 1e-6) && close(circle.y, 0, 1e-6) && close(circle.radius, 50, 1e-6));
  assert.deepEqual(enclosingCircle([[0, 0], [4, 0]]), { x: 2, y: 0, radius: 2 });
});

test("shape kinds: hull, box and circle, with hints for round and boxy sprites", () => {
  const disc = image(64, 64, (x, y) => (Math.hypot(x + 0.5 - 32, y + 0.5 - 32) <= 28 ? 255 : 0));
  const outline = trace(disc, 64, 64, settings());
  assert.ok(outline.roundness > 0.95, `roundness ${outline.roundness}`);
  const circle = trace(disc, 64, 64, settings({ shape: "circle" })).body.circle;
  assert.ok(close(circle.x, 32, 0.6) && close(circle.y, 32, 0.6) && close(circle.radius, 28, 0.8), JSON.stringify(circle));
  const box = trace(disc, 64, 64, settings({ shape: "box" })).body.polygons[0];
  assert.ok(isAxisBox(box));
  const hull = trace(disc, 64, 64, settings({ shape: "hull" })).body.polygons[0];
  assert.ok(isConvex(hull));
  const crate = image(32, 32, (x, y) => (x >= 2 && x < 30 && y >= 4 && y < 28 ? 255 : 0));
  assert.ok(trace(crate, 32, 32, settings()).boxiness > 0.99);
  const empty = trace(image(8, 8, () => 0), 8, 8, settings());
  assert.deepEqual(empty.body, { polygons: [], circle: null });
});

const L = [[0, 0], [40, 0], [40, 10], [10, 10], [10, 30], [0, 30]];
const sprite = (body, name = "L-shape 2") => ({ name, fileName: `${name}.png`, width: 40, height: 30, body, parts: partsOf(body) });

test("Phaser JSON is PhysicsEditor's format, convex parts in sprite pixels", () => {
  const json = JSON.parse(phaserJson([sprite({ polygons: [L], circle: null }), sprite({ polygons: [], circle: { x: 20, y: 15, radius: 12.3456 } }, "ball")], EXPORT_DEFAULTS));
  assert.match(json.generator_info, /PhysicsEditor/);
  const shape = json["L-shape 2"];
  assert.equal(shape.type, "fromPhysicsEditor");
  assert.equal(shape.isStatic, false);
  assert.deepEqual(shape.collisionFilter, { group: 0, category: 1, mask: 255 });
  assert.equal(shape.fixtures.length, 1);
  assert.equal(shape.fixtures[0].vertices.length, 2, "an L is two convex parts");
  assert.ok(shape.fixtures[0].vertices.every((set) => set.every((v) => typeof v.x === "number" && typeof v.y === "number")));
  assert.deepEqual(json.ball.fixtures[0].circle, { x: 20, y: 15, radius: 12.346 });
  const sensor = JSON.parse(phaserJson([sprite({ polygons: [L], circle: null })], { ...EXPORT_DEFAULTS, body: "sensor" }))["L-shape 2"];
  assert.equal(sensor.isStatic, true);
  assert.equal(sensor.fixtures[0].isSensor, true);
});

test("Godot scenes: centered points, body types, circles and boxes as shapes", () => {
  const scene = godotScene(sprite({ polygons: [L], circle: null }), { ...EXPORT_DEFAULTS, body: "static", godotFolder: "res://art" });
  assert.match(scene, /^\[gd_scene load_steps=2 format=3\]/);
  assert.match(scene, /\[ext_resource type="Texture2D" path="res:\/\/art\/L-shape 2\.png" id="1_texture"\]/);
  assert.match(scene, /\[node name="L-shape_2" type="StaticBody2D"\]/);
  assert.match(scene, /polygon = PackedVector2Array\(-20, -15, 20, -15, 20, -5, -10, -5, -10, 15, -20, 15\)/);
  const circle = godotScene(sprite({ polygons: [], circle: { x: 25, y: 15, radius: 8 } }), EXPORT_DEFAULTS);
  assert.match(circle, /load_steps=3/);
  assert.match(circle, /\[sub_resource type="CircleShape2D" id="CircleShape2D_1"\]\nradius = 8/);
  assert.match(circle, /position = Vector2\(5, 0\)\nshape = SubResource\("CircleShape2D_1"\)/);
  assert.match(circle, /type="RigidBody2D"/);
  const box = godotScene(sprite({ polygons: [[[4, 2], [36, 2], [36, 28], [4, 28]]], circle: null }), { ...EXPORT_DEFAULTS, body: "sensor" });
  assert.match(box, /RectangleShape2D[\s\S]*size = Vector2\(32, 26\)/);
  assert.match(box, /type="Area2D"/);
  const two = godotScene(sprite({ polygons: [L, L.map(([x, y]) => [x + 1, y])], circle: null }), EXPORT_DEFAULTS);
  assert.match(two, /name="CollisionPolygon2D"[\s\S]*name="CollisionPolygon2D2"/);
});

test("Unity scripts: units from Pixels Per Unit, y up from the pivot, valid class names", () => {
  assert.equal(unityClassName("L-shape 2"), "LShape2CollisionShape");
  assert.equal(unityClassName("2-bad"), "Sprite2BadCollisionShape");
  const script = unityScript(sprite({ polygons: [L], circle: null }), { ...EXPORT_DEFAULTS, unityPixelsPerUnit: 10 });
  assert.match(script, /\[RequireComponent\(typeof\(PolygonCollider2D\)\)\]\npublic class LShape2CollisionShape : MonoBehaviour/);
  assert.match(script, /new Vector2\(-2f, 1\.5f\), new Vector2\(2f, 1\.5f\)/);
  assert.match(script, /collider\.isTrigger = false;/);
  assert.match(script, /void Reset\(\) => Apply\(\);/);
  const bottom = unityScript(sprite({ polygons: [], circle: { x: 20, y: 25, radius: 5 } }), { ...EXPORT_DEFAULTS, pivot: "bottom", body: "sensor" });
  assert.match(bottom, /CircleCollider2D/);
  assert.match(bottom, /collider\.radius = 0\.05f;/);
  assert.match(bottom, /collider\.offset = new Vector2\(0f, 0\.05f\);/);
  assert.match(bottom, /isTrigger = true/);
  // Every brace closes.
  for (const text of [script, bottom]) assert.equal((text.match(/\{/g) || []).length, (text.match(/\}/g) || []).length);
});

test("generic JSON: origin, y axis, units and counter-clockwise winding", () => {
  const out = JSON.parse(genericJson([sprite({ polygons: [L], circle: null })], { ...EXPORT_DEFAULTS, jsonOrigin: "center", jsonYUp: true, jsonPixelsPerUnit: 10 }));
  assert.equal(out.coordinates.yAxis, "up");
  const body = out.bodies["L-shape 2"];
  assert.equal(body.width, 4);
  for (const polygon of [...body.polygons, ...body.convexParts]) assert.ok(area(polygon) > 0, "counter-clockwise with y up");
  const xs = body.polygons[0].map((p) => p[0]), ys = body.polygons[0].map((p) => p[1]);
  assert.deepEqual([Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)], [-2, 2, -1.5, 1.5]);
  assert.ok(body.convexParts.every((part) => part.length <= 8));
});

test("Arcade snippet fits a box and a circle to the pixels", () => {
  const text = arcadeSnippet(sprite({ polygons: [[[4.2, 2], [35.5, 2], [35.5, 28.7], [4.2, 28.7]]], circle: null }));
  assert.match(text, /setSize\(32, 27, false\)\.setOffset\(4, 2\)/);
  assert.match(text, /setCircle\(/);
  assert.equal(num(1.5000), "1.5");
  assert.equal(num(-0.0001), "0");
  assert.equal(num(12), "12");
});

test("Phaser's centering shortcut is corrected only where Phaser takes it", async () => {
  const { phaserCenteringOffset } = await import("../exports.ts");
  // A box that sits low in its image: center of mass is mid-bounds, so Phaser would center the texture.
  const box = sprite({ polygons: [[[4, 8], [36, 8], [36, 30], [4, 30]]], circle: null });
  const [dx, dy] = phaserCenteringOffset(box);
  assert.ok(close(dx, 20 / 40 - 0.5, 1e-9) && close(dy, 19 / 30 - 0.5, 1e-9));
  const circle = sprite({ polygons: [], circle: { x: 22, y: 18, radius: 6 } });
  assert.deepEqual(phaserCenteringOffset(circle).map((v) => Number(v.toFixed(6))), [0.05, 0.1]);
  // An L's center of mass is off-center in its bounds: Phaser already gets it right.
  assert.equal(phaserCenteringOffset(sprite({ polygons: [L], circle: null })), null);
  const json = JSON.parse(phaserJson([box, sprite({ polygons: [L], circle: null }, "L")], EXPORT_DEFAULTS));
  assert.deepEqual(json["L-shape 2"].render, { sprite: { xOffset: 0, yOffset: 0.133333 } });
  assert.equal(json.L.render, undefined);
});
