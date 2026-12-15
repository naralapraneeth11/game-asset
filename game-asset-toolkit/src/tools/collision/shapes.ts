/**
 * From a sprite's pixels to a collision body: one of a traced outline, a
 * convex hull, a box or a circle, plus the convex parts engines need.
 */

import {
  alphaChannel, alphaMask, area, backgroundKey, bounds, cleanMask, convexHull, convexParts, enclosingCircle, keyedAlpha, outlineField, simplify, simplifyHull, traceContours,
  type Circle, type Point, type Polygon,
} from "./geometry";

export type ShapeKind = "outline" | "hull" | "box" | "circle";

export interface TraceSettings {
  shape: ShapeKind;
  /** Alpha (1–255) at which a pixel counts as solid. */
  threshold: number;
  /** How far, in pixels, the simplified outline may stray from the traced one. */
  tolerance: number;
  /** Pixels to grow (positive) or shrink (negative) the shape by. */
  offset: number;
  /** Solid islands smaller than this many pixels are ignored. */
  minSpeck: number;
}

export const TRACE_DEFAULTS: TraceSettings = { shape: "outline", threshold: 128, tolerance: 1.5, offset: 0, minSpeck: 16 };

/** Box2D, LÖVE and most engines allow 8 corners per convex polygon. */
export const MAX_PART_VERTICES = 8;

export interface Body {
  /** Outlines (or the hull, or the box), positive winding, image pixels. */
  polygons: Polygon[];
  circle: Circle | null;
}

export interface Traced {
  width: number;
  height: number;
  body: Body;
  /** The background color keyed out of an image with no transparency. */
  keyed: [number, number, number] | null;
  specks: number;
  holes: number;
  /** Separate solid islands. */
  islands: number;
  /** How much of its smallest enclosing circle, and of its bounding box, the sprite fills (0–1). */
  roundness: number;
  boxiness: number;
}

/** Islands smaller than this (in px², after tracing) are noise from the threshold. */
const MIN_POLYGON_AREA = 2;

export function trace(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number, settings: TraceSettings): Traced {
  const key = backgroundKey(rgba, width, height);
  const alpha = key ? keyedAlpha(rgba, key) : alphaChannel(rgba);
  const mask = alphaMask(alpha, width, height, settings.threshold);
  const cleaned = cleanMask(mask, Math.max(1, settings.minSpeck));
  const field = outlineField(alpha, cleaned.solid, width, height, settings.threshold, settings.offset);
  const contours = traceContours(field, width, height).filter((loop) => Math.abs(area(loop)) >= MIN_POLYGON_AREA);
  const points = contours.flat();
  const filled = contours.reduce((sum, loop) => sum + Math.abs(area(loop)), 0);
  const enclosing = points.length ? enclosingCircle(points) : null, box = points.length ? bounds(points) : null;
  const result = {
    width, height, keyed: key, specks: cleaned.specks, holes: cleaned.holes, islands: contours.length,
    roundness: enclosing && enclosing.radius > 0 ? filled / (Math.PI * enclosing.radius ** 2) : 0,
    boxiness: box && box.width * box.height > 0 ? filled / (box.width * box.height) : 0,
  };
  if (!contours.length) return { ...result, body: { polygons: [], circle: null } };
  if (settings.shape === "circle") return { ...result, body: { polygons: [], circle: enclosing } };
  if (settings.shape === "box" && box) {
    return { ...result, body: { polygons: [[[box.x, box.y], [box.x + box.width, box.y], [box.x + box.width, box.y + box.height], [box.x, box.y + box.height]]], circle: null } };
  }
  if (settings.shape === "hull") return { ...result, body: { polygons: [simplifyHull(convexHull(points), settings.tolerance)], circle: null } };
  const polygons = contours.map((loop) => simplify(loop, settings.tolerance)).filter((polygon) => polygon.length >= 3 && area(polygon) >= MIN_POLYGON_AREA);
  return { ...result, body: { polygons, circle: null } };
}

/** The convex parts of each polygon, at most 8 corners each. */
export function partsOf(body: Body): Polygon[][] {
  return body.polygons.map((polygon) => convexParts(polygon, MAX_PART_VERTICES));
}

export function vertexCount(body: Body): number {
  return body.polygons.reduce((sum, polygon) => sum + polygon.length, 0);
}

/** Rounds points to `places` decimals, which is plenty for pixels and keeps files small. */
export const roundPoint = ([x, y]: Point, places = 2): Point => {
  const factor = 10 ** places;
  return [Math.round(x * factor) / factor, Math.round(y * factor) / factor];
};
