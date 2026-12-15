/**
 * Collision shapes in each engine's own format. Shapes come in image pixels
 * (y down, origin at the top-left corner); each writer moves them to where
 * its engine expects them.
 */

import { area, bounds, enclosingCircle, type Circle, type Point, type Polygon } from "./geometry";
import type { Body } from "./shapes";

export interface SpriteShape {
  /** File name without extension: the Phaser key, Godot node and Unity class base. */
  name: string;
  fileName: string;
  width: number;
  height: number;
  body: Body;
  /** Convex parts of each polygon, at most 8 corners each. */
  parts: Polygon[][];
}

export type Target = "phaser" | "godot" | "unity" | "json";
export type BodyType = "dynamic" | "static" | "kinematic" | "sensor";
export type Pivot = "center" | "bottom";

export interface ExportSettings {
  body: BodyType;
  /** Unity's Pixels Per Unit for the sprite. */
  unityPixelsPerUnit: number;
  pivot: Pivot;
  /** The res:// folder holding the images in the Godot project. */
  godotFolder: string;
  /** Generic JSON: where the origin is, which way y points, and pixels per unit. */
  jsonOrigin: "top-left" | "center";
  jsonYUp: boolean;
  jsonPixelsPerUnit: number;
}

export const EXPORT_DEFAULTS: ExportSettings = { body: "dynamic", unityPixelsPerUnit: 100, pivot: "center", godotFolder: "res://", jsonOrigin: "top-left", jsonYUp: false, jsonPixelsPerUnit: 1 };

/** Up to `places` decimals, without trailing zeros. */
export function num(value: number, places = 3): string {
  const fixed = value.toFixed(places);
  const trimmed = fixed.includes(".") ? fixed.replace(/0+$/, "").replace(/\.$/, "") : fixed;
  return trimmed === "-0" ? "0" : trimmed;
}
const round = (value: number, places = 3) => Number(num(value, places));

/* ------------------------------------------------------------------ Phaser */

/**
 * PhysicsEditor's "Phaser 3 (Matter.js)" format, which Phaser reads with
 * `this.matter.add.sprite(x, y, key, frame, { shape })`. Convex parts in
 * sprite pixels, with PhysicsEditor's default material values.
 */
export function phaserJson(sprites: readonly SpriteShape[], settings: ExportSettings): string {
  const out: Record<string, unknown> = { generator_info: "Shape definitions generated with Rabbit's Collision Shape Generator. Same format as PhysicsEditor's Phaser 3 (Matter.js) exporter." };
  const sensor = settings.body === "sensor";
  for (const sprite of sprites) {
    const fixtures = sprite.body.circle
      ? [{ label: "", isSensor: sensor, circle: { x: round(sprite.body.circle.x), y: round(sprite.body.circle.y), radius: round(sprite.body.circle.radius) } }]
      : [{ label: "", isSensor: sensor, vertices: sprite.parts.flat().map((part) => part.map(([x, y]) => ({ x: round(x), y: round(y) }))) }];
    const offset = phaserCenteringOffset(sprite);
    out[sprite.name] = {
      type: "fromPhysicsEditor",
      label: sprite.name,
      ...(offset ? { render: { sprite: { xOffset: round(offset[0], 6), yOffset: round(offset[1], 6) } } } : {}),
      isStatic: settings.body === "static" || settings.body === "sensor",
      density: 0.1,
      restitution: 0.1,
      friction: 0.1,
      frictionAir: 0.01,
      frictionStatic: 0.5,
      collisionFilter: { group: 0, category: 1, mask: 255 },
      fixtures,
    };
  }
  return `${JSON.stringify(out, null, 2)}\n`;
}

/** The area-weighted center of convex parts. */
function centroid(parts: readonly Polygon[]): Point {
  let total = 0, x = 0, y = 0;
  for (const part of parts) {
    const a = area(part);
    let cx = 0, cy = 0;
    for (let i = 0; i < part.length; i++) {
      const [x1, y1] = part[i], [x2, y2] = part[(i + 1) % part.length];
      const f = x1 * y2 - x2 * y1;
      cx += (x1 + x2) * f; cy += (y1 + y2) * f;
    }
    if (a === 0) continue;
    x += (cx / (6 * a)) * a; y += (cy / (6 * a)) * a; total += a;
  }
  return total ? [x / total, y / total] : [0, 0];
}

/**
 * Phaser places a Matter sprite's origin at the body's center of mass, except
 * when that center sits in the middle of the body's bounds (to 0.0001): then
 * it centers the texture on the body. That is wrong for a box, circle or
 * symmetric shape that doesn't fill the image, so for those the JSON carries
 * the render offset Phaser adds in exactly that case. Circles always take it,
 * because Matter builds them with an even number of sides.
 */
export function phaserCenteringOffset(sprite: SpriteShape): Point | null {
  let center: Point, box: { x: number; y: number; width: number; height: number };
  if (sprite.body.circle) {
    const { x, y } = sprite.body.circle;
    center = [x, y];
    box = { x: x - 1, y: y - 1, width: 2, height: 2 };
  } else {
    const parts = sprite.parts.flat();
    if (!parts.length) return null;
    center = centroid(parts);
    box = bounds(parts.flat());
  }
  const fx = (center[0] - box.x) / box.width, fy = (center[1] - box.y) / box.height;
  if (!(Math.abs(fx - 0.5) < 0.0001 && Math.abs(fy - 0.5) < 0.0001)) return null;
  return [center[0] / sprite.width - 0.5, center[1] / sprite.height - 0.5];
}

export function phaserSnippet(sprites: readonly SpriteShape[], file = "shapes.json"): string {
  const first = sprites[0]?.name ?? "sprite";
  return [
    "// preload()",
    ...sprites.slice(0, 3).map((sprite) => `this.load.image(${JSON.stringify(sprite.name)}, ${JSON.stringify(sprite.fileName)});`),
    `this.load.json("shapes", ${JSON.stringify(file)});`,
    "",
    "// create(), with the Matter physics plugin enabled",
    'const shapes = this.cache.json.get("shapes");',
    `this.matter.add.sprite(400, 200, ${JSON.stringify(first)}, null, { shape: shapes[${JSON.stringify(first)}] });`,
  ].join("\n");
}

/** Arcade Physics only has boxes and circles: the tightest of each, for `body.setSize` / `setCircle`. */
export function arcadeSnippet(sprite: SpriteShape): string {
  const points = sprite.body.circle ? circlePoints(sprite.body.circle) : sprite.body.polygons.flat();
  if (!points.length) return "";
  const box = bounds(points);
  const circle = sprite.body.circle ?? enclosingCircle(points);
  const x = Math.floor(box.x), y = Math.floor(box.y);
  return [
    `// Arcade Physics, for ${sprite.fileName}: a box…`,
    `sprite.body.setSize(${Math.ceil(box.x + box.width) - x}, ${Math.ceil(box.y + box.height) - y}, false).setOffset(${x}, ${y});`,
    "// …or a circle",
    `sprite.body.setCircle(${num(circle.radius, 1)}, ${num(circle.x - circle.radius, 1)}, ${num(circle.y - circle.radius, 1)});`,
  ].join("\n");
}

function circlePoints(circle: Circle): Point[] {
  return [[circle.x - circle.radius, circle.y - circle.radius], [circle.x + circle.radius, circle.y + circle.radius]];
}

/* ------------------------------------------------------------------- Godot */

const GODOT_BODIES: Record<BodyType, string> = { dynamic: "RigidBody2D", static: "StaticBody2D", kinematic: "CharacterBody2D", sensor: "Area2D" };

/** A name Godot accepts for a node: no . : @ / " % characters. */
export const godotName = (name: string) => name.replace(/[.:@/"%\s]+/g, "_").replace(/^_+|_+$/g, "") || "Sprite";

const vector2 = ([x, y]: Point) => `${num(x)}, ${num(y)}`;

/**
 * A Godot 4 scene: the body, a centered Sprite2D with the image, and a
 * CollisionPolygon2D per outline (Godot splits concave ones itself), or a
 * circle or rectangle shape.
 */
export function godotScene(sprite: SpriteShape, settings: ExportSettings): string {
  const cx = sprite.width / 2, cy = sprite.height / 2;
  const local = ([x, y]: Point): Point => [x - cx, y - cy];
  const folder = settings.godotFolder.endsWith("/") ? settings.godotFolder : `${settings.godotFolder}/`;
  const subs: string[] = [], nodes: string[] = [];
  const { circle, polygons } = sprite.body;
  if (circle) {
    subs.push(`[sub_resource type="CircleShape2D" id="CircleShape2D_1"]\nradius = ${num(circle.radius)}`);
    nodes.push(`[node name="CollisionShape2D" type="CollisionShape2D" parent="."]\nposition = Vector2(${vector2(local([circle.x, circle.y]))})\nshape = SubResource("CircleShape2D_1")`);
  } else if (polygons.length === 1 && isAxisBox(polygons[0])) {
    const box = bounds(polygons[0]);
    subs.push(`[sub_resource type="RectangleShape2D" id="RectangleShape2D_1"]\nsize = Vector2(${num(box.width)}, ${num(box.height)})`);
    nodes.push(`[node name="CollisionShape2D" type="CollisionShape2D" parent="."]\nposition = Vector2(${vector2(local([box.x + box.width / 2, box.y + box.height / 2]))})\nshape = SubResource("RectangleShape2D_1")`);
  } else {
    polygons.forEach((polygon, index) => {
      nodes.push(`[node name="CollisionPolygon2D${index ? index + 1 : ""}" type="CollisionPolygon2D" parent="."]\npolygon = PackedVector2Array(${polygon.map((point) => vector2(local(point))).join(", ")})`);
    });
  }
  return [
    `[gd_scene load_steps=${2 + subs.length} format=3]`,
    `[ext_resource type="Texture2D" path="${folder}${sprite.fileName}" id="1_texture"]`,
    ...subs,
    `[node name="${godotName(sprite.name)}" type="${GODOT_BODIES[settings.body]}"]`,
    `[node name="Sprite2D" type="Sprite2D" parent="."]\ntexture = ExtResource("1_texture")`,
    ...nodes,
  ].join("\n\n") + "\n";
}

/** Whether a polygon is an axis-aligned rectangle. */
export function isAxisBox(polygon: readonly Point[]): boolean {
  if (polygon.length !== 4) return false;
  const box = bounds(polygon);
  return polygon.every(([x, y]) => (x === box.x || x === box.x + box.width) && (y === box.y || y === box.y + box.height)) && Math.abs(Math.abs(area(polygon)) - box.width * box.height) < 1e-6;
}

/* ------------------------------------------------------------------- Unity */

/** A C# class name: letters and digits in PascalCase, never starting with a digit. */
export function unityClassName(name: string): string {
  const words = name.split(/[^A-Za-z0-9]+/).filter(Boolean);
  let base = words.map((word) => word[0].toUpperCase() + word.slice(1)).join("") || "Sprite";
  if (/^\d/.test(base)) base = `Sprite${base}`;
  return `${base}CollisionShape`;
}

const float = (value: number) => `${num(value, 4)}f`;

/**
 * A component that sets up the sprite's 2D collider when it's added in the
 * editor, or from its context menu. Units are Unity's: pixels divided by
 * Pixels Per Unit, y up, measured from the sprite's pivot.
 */
export function unityScript(sprite: SpriteShape, settings: ExportSettings): string {
  const className = unityClassName(sprite.name);
  const ppu = settings.unityPixelsPerUnit || 100;
  const px = sprite.width / 2, py = settings.pivot === "bottom" ? sprite.height : sprite.height / 2;
  const unit = ([x, y]: Point): Point => [(x - px) / ppu, (py - y) / ppu];
  const trigger = settings.body === "sensor";
  const { circle, polygons } = sprite.body;
  let collider: string, fields: string[], apply: string[];
  if (circle) {
    const [ox, oy] = unit([circle.x, circle.y]);
    collider = "CircleCollider2D";
    fields = [];
    apply = [`collider.radius = ${float(circle.radius / ppu)};`, `collider.offset = new Vector2(${float(ox)}, ${float(oy)});`];
  } else if (polygons.length === 1 && isAxisBox(polygons[0])) {
    const box = bounds(polygons[0]);
    const [ox, oy] = unit([box.x + box.width / 2, box.y + box.height / 2]);
    collider = "BoxCollider2D";
    fields = [];
    apply = [`collider.size = new Vector2(${float(box.width / ppu)}, ${float(box.height / ppu)});`, `collider.offset = new Vector2(${float(ox)}, ${float(oy)});`];
  } else {
    collider = "PolygonCollider2D";
    fields = [
      "    static readonly Vector2[][] Paths =",
      "    {",
      ...polygons.map((polygon) => `        new[] { ${polygon.map((point) => { const [x, y] = unit(point); return `new Vector2(${float(x)}, ${float(y)})`; }).join(", ")} },`),
      "    };",
      "",
    ];
    apply = ["collider.pathCount = Paths.Length;", "for (var i = 0; i < Paths.Length; i++) collider.SetPath(i, Paths[i]);"];
  }
  return [
    `// Generated by Rabbit's Collision Shape Generator from ${sprite.fileName}`,
    `// (${sprite.width} × ${sprite.height} px, ${ppu} pixels per unit, pivot at the ${settings.pivot === "bottom" ? "bottom center" : "center"}).`,
    "// Add it to the GameObject with the sprite: the collider is set up as soon as it's added,",
    "// or again from the component's menu > Apply Collision Shape. You can remove it afterwards;",
    "// the collider keeps the shape.",
    "using UnityEngine;",
    "",
    `[RequireComponent(typeof(${collider}))]`,
    `public class ${className} : MonoBehaviour`,
    "{",
    ...fields,
    "    void Reset() => Apply();",
    "",
    '    [ContextMenu("Apply Collision Shape")]',
    "    void Apply()",
    "    {",
    `        var collider = GetComponent<${collider}>();`,
    `        collider.isTrigger = ${trigger};`,
    ...apply.map((line) => `        ${line}`),
    "    }",
    "}",
    "",
  ].join("\n");
}

/* -------------------------------------------------------------------- JSON */

/**
 * Engine-neutral JSON for Box2D, Planck.js, LÖVE and others: outlines,
 * convex parts of at most 8 corners, or a circle. Every polygon has a
 * positive shoelace area in the output coordinates, which is
 * counter-clockwise when y points up, as Box2D wants.
 */
export function genericJson(sprites: readonly SpriteShape[], settings: ExportSettings): string {
  const scale = 1 / (settings.jsonPixelsPerUnit || 1);
  const bodies: Record<string, unknown> = {};
  for (const sprite of sprites) {
    const ox = settings.jsonOrigin === "center" ? sprite.width / 2 : 0, oy = settings.jsonOrigin === "center" ? sprite.height / 2 : 0;
    const map = ([x, y]: Point): Point => [round((x - ox) * scale, 4), round((settings.jsonYUp ? oy - y : y - oy) * scale, 4)];
    const wind = (polygon: Polygon): number[][] => {
      const mapped = polygon.map(map);
      return (area(mapped) < 0 ? mapped.reverse() : mapped).map(([x, y]) => [x, y]);
    };
    const circle = sprite.body.circle;
    bodies[sprite.name] = {
      image: sprite.fileName,
      width: round(sprite.width * scale, 4),
      height: round(sprite.height * scale, 4),
      polygons: sprite.body.polygons.map(wind),
      convexParts: sprite.parts.flat().map(wind),
      circle: circle ? (() => { const [x, y] = map([circle.x, circle.y]); return { x, y, radius: round(circle.radius * scale, 4) }; })() : null,
    };
  }
  return `${JSON.stringify({
    generator: "Rabbit's Collision Shape Generator",
    coordinates: { origin: settings.jsonOrigin, yAxis: settings.jsonYUp ? "up" : "down", pixelsPerUnit: settings.jsonPixelsPerUnit, winding: "positive shoelace area (counter-clockwise when y points up)" },
    bodies,
  }, null, 2)}\n`;
}
