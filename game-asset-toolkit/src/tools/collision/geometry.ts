/**
 * Polygon geometry for collision shapes: tracing a sprite's outline at
 * sub-pixel precision, simplifying it, and splitting it into convex parts
 * that physics engines accept. Pure functions, no DOM.
 *
 * Coordinates are image pixels with y down, (0, 0) at the top-left corner of
 * the top-left pixel. Polygons are wound so their shoelace area is positive.
 */

export type Point = readonly [number, number];
export type Polygon = Point[];

export const area = (polygon: readonly Point[]): number => {
  let sum = 0;
  for (let index = 0, count = polygon.length; index < count; index++) {
    const [x1, y1] = polygon[index], [x2, y2] = polygon[(index + 1) % count];
    sum += x1 * y2 - x2 * y1;
  }
  return sum / 2;
};

const cross = (o: Point, a: Point, b: Point) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

/** Positive area winding. */
export const oriented = (polygon: Polygon): Polygon => (area(polygon) < 0 ? [...polygon].reverse() : polygon);

export function isConvex(polygon: readonly Point[], epsilon = 1e-9): boolean {
  const count = polygon.length;
  if (count < 3) return false;
  for (let index = 0; index < count; index++) if (cross(polygon[index], polygon[(index + 1) % count], polygon[(index + 2) % count]) < -epsilon) return false;
  return area(polygon) > 0;
}

/* ---------------------------------------------------------------- masks */

export interface Mask { width: number; height: number; solid: Uint8Array }

/** Solid where alpha reaches the threshold (1–255). */
export function alphaMask(alpha: Uint8Array, width: number, height: number, threshold: number): Mask {
  const solid = new Uint8Array(width * height);
  for (let index = 0; index < solid.length; index++) solid[index] = alpha[index] >= threshold ? 1 : 0;
  return { width, height, solid };
}

/** The alpha channel of RGBA pixels. */
export function alphaChannel(rgba: Uint8Array | Uint8ClampedArray): Uint8Array {
  const out = new Uint8Array(rgba.length / 4);
  for (let index = 0; index < out.length; index++) out[index] = rgba[index * 4 + 3];
  return out;
}

/**
 * For images with no transparency: the background color, when all four
 * corners share it. Such sprites (JPEG exports, old sheets) use it as a key.
 */
export function backgroundKey(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number): [number, number, number] | null {
  for (let index = 3; index < rgba.length; index += 4) if (rgba[index] < 255) return null;
  const at = (x: number, y: number) => { const i = (y * width + x) * 4; return [rgba[i], rgba[i + 1], rgba[i + 2]] as [number, number, number]; };
  const corners = [at(0, 0), at(width - 1, 0), at(0, height - 1), at(width - 1, height - 1)];
  const close = (a: number[], b: number[]) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) <= 12;
  return corners.every((corner) => close(corner, corners[0])) ? corners[0] : null;
}

/** Alpha with a background color keyed out: 0 near the key, 255 elsewhere, soft in between. */
export function keyedAlpha(rgba: Uint8Array | Uint8ClampedArray, key: readonly [number, number, number], tolerance = 24): Uint8Array {
  const out = new Uint8Array(rgba.length / 4);
  for (let index = 0; index < out.length; index++) {
    const distance = Math.abs(rgba[index * 4] - key[0]) + Math.abs(rgba[index * 4 + 1] - key[1]) + Math.abs(rgba[index * 4 + 2] - key[2]);
    out[index] = distance <= tolerance ? 0 : distance >= tolerance * 2 ? 255 : Math.round(((distance - tolerance) / tolerance) * 255);
  }
  return out;
}

export interface CleanResult { solid: Uint8Array; specks: number; holes: number; parts: number }

/**
 * Removes solid specks smaller than `minArea` pixels (8-connected) and fills
 * every hole (background not 4-connected to the border): collision shapes
 * can't have holes in Godot, Matter.js or Box2D.
 */
export function cleanMask({ width, height, solid }: Mask, minArea: number): CleanResult {
  const out = solid.slice();
  const seen = new Uint8Array(width * height);
  const stack: number[] = [];
  let specks = 0, holes = 0, parts = 0;
  // Solid components, 8-connected.
  for (let start = 0; start < out.length; start++) {
    if (!out[start] || seen[start]) continue;
    const members: number[] = [];
    stack.push(start); seen[start] = 1;
    while (stack.length) {
      const at = stack.pop()!;
      members.push(at);
      const x = at % width, y = (at - x) / width;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if ((dx || dy) && nx >= 0 && ny >= 0 && nx < width && ny < height) {
          const next = ny * width + nx;
          if (out[next] && !seen[next]) { seen[next] = 1; stack.push(next); }
        }
      }
    }
    if (members.length < minArea) { specks++; for (const at of members) out[at] = 0; }
  }
  // Background reachable from the border, 4-connected; the rest are holes.
  const outside = new Uint8Array(width * height);
  const push = (at: number) => { if (!out[at] && !outside[at]) { outside[at] = 1; stack.push(at); } };
  for (let x = 0; x < width; x++) { push(x); push((height - 1) * width + x); }
  for (let y = 0; y < height; y++) { push(y * width); push(y * width + width - 1); }
  while (stack.length) {
    const at = stack.pop()!;
    const x = at % width, y = (at - x) / width;
    if (x > 0) push(at - 1);
    if (x < width - 1) push(at + 1);
    if (y > 0) push(at - width);
    if (y < height - 1) push(at + width);
  }
  const hole = new Uint8Array(width * height);
  for (let start = 0; start < out.length; start++) {
    if (out[start] || outside[start] || hole[start]) continue;
    holes++;
    stack.push(start); hole[start] = 1;
    while (stack.length) {
      const at = stack.pop()!;
      out[at] = 1;
      const x = at % width, y = (at - x) / width;
      for (const next of [x > 0 ? at - 1 : -1, x < width - 1 ? at + 1 : -1, y > 0 ? at - width : -1, y < height - 1 ? at + width : -1]) {
        if (next >= 0 && !out[next] && !hole[next]) { hole[next] = 1; stack.push(next); }
      }
    }
  }
  // What's left, for the summary.
  seen.fill(0);
  for (let start = 0; start < out.length; start++) {
    if (!out[start] || seen[start]) continue;
    parts++;
    stack.push(start); seen[start] = 1;
    while (stack.length) {
      const at = stack.pop()!;
      const x = at % width, y = (at - x) / width;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if ((dx || dy) && nx >= 0 && ny >= 0 && nx < width && ny < height) {
          const next = ny * width + nx;
          if (out[next] && !seen[next]) { seen[next] = 1; stack.push(next); }
        }
      }
    }
  }
  return { solid: out, specks, holes, parts };
}

/** 1D squared Euclidean distance transform (Felzenszwalb & Huttenlocher). */
function edt1d(f: Float64Array, n: number, d: Float64Array, v: Int32Array, z: Float64Array) {
  let k = 0;
  v[0] = 0; z[0] = -Infinity; z[1] = Infinity;
  for (let q = 1; q < n; q++) {
    let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) { k--; s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); }
    k++; v[k] = q; z[k] = s; z[k + 1] = Infinity;
  }
  k = 0;
  for (let q = 0; q < n; q++) { while (z[k + 1] < q) k++; d[q] = (q - v[k]) * (q - v[k]) + f[v[k]]; }
}

/** Distance from each pixel center to the nearest pixel center where `target` is 1. */
function distanceTo(target: Uint8Array, width: number, height: number): Float64Array {
  const big = 1e20, size = Math.max(width, height);
  const grid = new Float64Array(width * height);
  for (let index = 0; index < grid.length; index++) grid[index] = target[index] ? 0 : big;
  const f = new Float64Array(size), d = new Float64Array(size), v = new Int32Array(size), z = new Float64Array(size + 1);
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) f[y] = grid[y * width + x];
    edt1d(f, height, d, v, z);
    for (let y = 0; y < height; y++) grid[y * width + x] = d[y];
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) f[x] = grid[y * width + x];
    edt1d(f, width, d, v, z);
    for (let x = 0; x < width; x++) grid[y * width + x] = Math.sqrt(d[x]);
  }
  return grid;
}

/**
 * The field the outline is traced from, sampled at pixel centers: positive
 * inside. With no offset it follows the alpha channel, so anti-aliased edges
 * land between pixels; growing or shrinking uses a signed distance field.
 * The cleaned mask overrides alpha wherever specks were removed or holes filled.
 */
export function outlineField(alpha: Uint8Array, mask: Uint8Array, width: number, height: number, threshold: number, offset: number): Float64Array {
  const field = new Float64Array(width * height);
  if (offset === 0) {
    for (let index = 0; index < field.length; index++) {
      const value = (alpha[index] - threshold + 0.5) / 255;
      field[index] = mask[index] ? Math.max(value, 0.5 / 255) : Math.min(value, -0.5 / 255);
    }
    return field;
  }
  const inverse = new Uint8Array(width * height);
  for (let index = 0; index < inverse.length; index++) inverse[index] = mask[index] ? 0 : 1;
  const toSolid = distanceTo(mask, width, height), toEmpty = distanceTo(inverse, width, height);
  // Half a pixel puts the zero level on the pixel edge; the offset moves it out (or in).
  for (let index = 0; index < field.length; index++) field[index] = (mask[index] ? toEmpty[index] - 0.5 : 0.5 - toSolid[index]) + offset;
  return field;
}

/* ------------------------------------------------------- marching squares */

/**
 * Closed contours of the field's zero level, with linear interpolation along
 * cell edges. The field is padded with "outside" so every contour closes.
 * Saddles join diagonal neighbors when the cell's center is inside.
 */
export function traceContours(field: Float64Array, width: number, height: number): Polygon[] {
  const W = width + 2;
  const value = (i: number, j: number) => (i < 0 || j < 0 || i >= height || j >= width ? -1 : field[i * width + j]);
  // Edge ids: horizontal edge at row i between columns j and j+1, vertical edge at column j between rows i and i+1.
  const hId = (i: number, j: number) => ((i + 1) * W + (j + 1)) * 2;
  const vId = (i: number, j: number) => ((i + 1) * W + (j + 1)) * 2 + 1;
  const points = new Map<number, Point>();
  const next = new Map<number, number>();
  const crossing = (id: number, x0: number, y0: number, a: number, x1: number, y1: number, b: number) => {
    if (!points.has(id)) { const t = a / (a - b); points.set(id, [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t]); }
    return id;
  };
  for (let i = -1; i < height; i++) {
    for (let j = -1; j < width; j++) {
      const v = [value(i, j), value(i, j + 1), value(i + 1, j + 1), value(i + 1, j)]; // tl, tr, br, bl
      const inside = v.map((x) => x > 0);
      const mask = (inside[0] ? 8 : 0) | (inside[1] ? 4 : 0) | (inside[2] ? 2 : 0) | (inside[3] ? 1 : 0);
      if (mask === 0 || mask === 15) continue;
      const cx = [j + 0.5, j + 1.5, j + 1.5, j + 0.5], cy = [i + 0.5, i + 0.5, i + 1.5, i + 1.5];
      // Edge k joins corner k and corner k+1: top, right, bottom, left.
      const ids = [hId(i, j), vId(i, j + 1), hId(i + 1, j), vId(i, j)];
      const edges: (number | null)[] = [0, 1, 2, 3].map((k) => {
        const a = k, b = (k + 1) % 4;
        return inside[a] !== inside[b] ? crossing(ids[k], cx[a], cy[a], v[a], cx[b], cy[b], v[b]) : null;
      });
      const segment = (from: number, to: number, corner: number) => {
        // Inside on the right (y down): flip when the cut-off corner says otherwise.
        const p = points.get(from)!, q = points.get(to)!;
        const side = (q[0] - p[0]) * (cy[corner] - p[1]) - (q[1] - p[1]) * (cx[corner] - p[0]);
        if ((side > 0) === inside[corner]) next.set(from, to); else next.set(to, from);
      };
      const crossed = [0, 1, 2, 3].filter((k) => edges[k] !== null);
      if (crossed.length === 2) {
        const [a, b] = crossed;
        // The corner between the two crossed edges is cut off; for opposite edges any corner on one side works.
        const corner = b - a === 1 ? b : a === 0 && b === 3 ? 0 : (a + 1) % 4;
        segment(edges[a]!, edges[b]!, corner);
      } else {
        // Ties join, matching the mask's 8-connected islands.
        const center = (v[0] + v[1] + v[2] + v[3]) / 4 >= 0;
        for (let corner = 0; corner < 4; corner++) {
          // Cut off the corners on the side the center isn't on.
          if (inside[corner] === center) continue;
          segment(edges[(corner + 3) % 4]!, edges[corner]!, corner);
        }
      }
    }
  }
  const loops: Polygon[] = [];
  const used = new Set<number>();
  for (const start of next.keys()) {
    if (used.has(start)) continue;
    const loop: Point[] = [];
    let at: number | undefined = start;
    while (at !== undefined && !used.has(at)) { used.add(at); loop.push(points.get(at)!); at = next.get(at); }
    if (loop.length >= 3) loops.push(loop);
  }
  return loops;
}

/* ------------------------------------------------------------ simplifying */

function perpendicular(point: Point, a: Point, b: Point): number {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const length = Math.hypot(dx, dy);
  if (length === 0) return Math.hypot(point[0] - a[0], point[1] - a[1]);
  return Math.abs(dx * (a[1] - point[1]) - dy * (a[0] - point[0])) / length;
}

function douglasPeucker(points: readonly Point[], first: number, last: number, tolerance: number, keep: Uint8Array) {
  const stack: [number, number][] = [[first, last]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let worst = -1, index = -1;
    for (let k = a + 1; k < b; k++) { const distance = perpendicular(points[k], points[a], points[b]); if (distance > worst) { worst = distance; index = k; } }
    if (index >= 0 && worst > tolerance) { keep[index] = 1; stack.push([a, index], [index, b]); }
  }
}

/** Douglas–Peucker on a closed loop, split at its two farthest-apart points. */
export function simplifyLoop(loop: readonly Point[], tolerance: number): Polygon {
  const count = loop.length;
  if (count <= 3 || tolerance <= 0) return [...loop];
  let far = 0, best = -1;
  for (let index = 1; index < count; index++) { const d = (loop[index][0] - loop[0][0]) ** 2 + (loop[index][1] - loop[0][1]) ** 2; if (d > best) { best = d; far = index; } }
  const doubled = [...loop, loop[0]];
  const keep = new Uint8Array(count + 1);
  keep[0] = 1; keep[far] = 1; keep[count] = 1;
  douglasPeucker(doubled, 0, far, tolerance, keep);
  douglasPeucker(doubled, far, count, tolerance, keep);
  const kept: number[] = [];
  for (let index = 0; index < count; index++) if (keep[index]) kept.push(index);
  return removeCollinear(refineCorners(loop, kept, tolerance));
}

type Line = { x: number; y: number; dx: number; dy: number } | null;

/** The total-least-squares line through some of a loop's points, or null for fewer than two. */
function fitLine(loop: readonly Point[], from: number, to: number): Line {
  const count = loop.length;
  let n = 0, mx = 0, my = 0;
  for (let k = from; k !== to; k = (k + 1) % count) { mx += loop[k][0]; my += loop[k][1]; n++; }
  if (n < 2) return null;
  mx /= n; my /= n;
  let sxx = 0, syy = 0, sxy = 0;
  for (let k = from; k !== to; k = (k + 1) % count) { const dx = loop[k][0] - mx, dy = loop[k][1] - my; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; }
  const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  return { x: mx, y: my, dx: Math.cos(angle), dy: Math.sin(angle) };
}

/**
 * Moves each kept corner to where the lines fitted through its two edges
 * meet. Marching squares rounds hard corners off by half a pixel; this puts
 * a pixel-art crate's corners back on its pixel corners, and fits curves
 * more closely. A corner only moves within the tolerance.
 */
function refineCorners(loop: readonly Point[], kept: readonly number[], tolerance: number): Polygon {
  const m = kept.length, count = loop.length;
  if (m < 3) return kept.map((index) => loop[index]);
  // Each edge's line through the points strictly between its two corners.
  const lines: Line[] = kept.map((start, i) => {
    const end = kept[(i + 1) % m];
    return fitLine(loop, (start + 1) % count, end);
  });
  const limit = Math.max(tolerance, 0.75);
  return kept.map((index, i) => {
    const a = lines[(i + m - 1) % m], b = lines[i];
    const original = loop[index];
    if (!a || !b) return original;
    const det = a.dx * b.dy - a.dy * b.dx;
    if (Math.abs(det) < 0.05) return original;
    const t = ((b.x - a.x) * b.dy - (b.y - a.y) * b.dx) / det;
    const point: Point = [a.x + a.dx * t, a.y + a.dy * t];
    return Math.hypot(point[0] - original[0], point[1] - original[1]) <= limit ? point : original;
  });
}

/** Drops repeated points and points on a straight line between their neighbors. */
export function removeCollinear(polygon: readonly Point[], epsilon = 1e-6): Polygon {
  const points = [...polygon];
  let changed = true;
  while (changed && points.length > 3) {
    changed = false;
    for (let index = 0; index < points.length && points.length > 3; index++) {
      const prev = points[(index + points.length - 1) % points.length], here = points[index], after = points[(index + 1) % points.length];
      const duplicate = Math.abs(here[0] - prev[0]) < epsilon && Math.abs(here[1] - prev[1]) < epsilon;
      const length = Math.hypot(after[0] - prev[0], after[1] - prev[1]);
      const straight = length > 0 && Math.abs(cross(prev, here, after)) / length < epsilon && (here[0] - prev[0]) * (after[0] - here[0]) + (here[1] - prev[1]) * (after[1] - here[1]) >= 0;
      if (duplicate || straight) { points.splice(index, 1); index--; changed = true; }
    }
  }
  return points;
}

function segmentsCross(a: Point, b: Point, c: Point, d: Point): boolean {
  const d1 = cross(c, d, a), d2 = cross(c, d, b), d3 = cross(a, b, c), d4 = cross(a, b, d);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  const on = (p: Point, q: Point, r: Point) => Math.min(p[0], q[0]) <= r[0] && r[0] <= Math.max(p[0], q[0]) && Math.min(p[1], q[1]) <= r[1] && r[1] <= Math.max(p[1], q[1]);
  return (d1 === 0 && on(c, d, a)) || (d2 === 0 && on(c, d, b)) || (d3 === 0 && on(a, b, c)) || (d4 === 0 && on(a, b, d));
}

/** Whether a polygon's edges only meet at shared corners. */
export function isSimple(polygon: readonly Point[]): boolean {
  const count = polygon.length;
  if (count < 3) return false;
  for (let i = 0; i < count; i++) {
    const a = polygon[i], b = polygon[(i + 1) % count];
    for (let j = i + 1; j < count; j++) {
      if (j === i || (j + 1) % count === i || (i + 1) % count === j) continue;
      if (segmentsCross(a, b, polygon[j], polygon[(j + 1) % count])) return false;
    }
  }
  return true;
}

/** Simplifies, backing off the tolerance until the result doesn't cross itself. */
export function simplify(loop: readonly Point[], tolerance: number): Polygon {
  for (let attempt = tolerance; attempt > 0.05; attempt *= 0.6) {
    const out = simplifyLoop(loop, attempt);
    if (out.length >= 3 && isSimple(out)) return oriented(out);
  }
  return oriented(removeCollinear(loop));
}

/* ------------------------------------------------------ convex partition */

/** Whether point p lies inside or on triangle abc (positive winding). */
function inTriangle(p: Point, a: Point, b: Point, c: Point): boolean {
  return cross(a, b, p) >= -1e-12 && cross(b, c, p) >= -1e-12 && cross(c, a, p) >= -1e-12;
}

/** Ear clipping; `pick` chooses among the current ears, for varied runs. */
function triangulate(polygon: readonly Point[], pick: (count: number) => number): [number, number, number][] {
  const indices = polygon.map((_, index) => index);
  const triangles: [number, number, number][] = [];
  let guard = 0;
  while (indices.length > 3 && guard++ < 10000) {
    const count = indices.length;
    const ears: number[] = [];
    for (let k = 0; k < count; k++) {
      const ia = indices[(k + count - 1) % count], ib = indices[k], ic = indices[(k + 1) % count];
      const a = polygon[ia], b = polygon[ib], c = polygon[ic];
      if (cross(a, b, c) <= 1e-12) continue;
      let blocked = false;
      for (const other of indices) {
        if (other === ia || other === ib || other === ic) continue;
        const p = polygon[other];
        if ((p[0] === a[0] && p[1] === a[1]) || (p[0] === b[0] && p[1] === b[1]) || (p[0] === c[0] && p[1] === c[1])) continue;
        if (inTriangle(p, a, b, c)) { blocked = true; break; }
      }
      if (!blocked) ears.push(k);
    }
    if (!ears.length) break;
    const k = ears[pick(ears.length)];
    triangles.push([indices[(k + count - 1) % count], indices[k], indices[(k + 1) % count]]);
    indices.splice(k, 1);
  }
  if (indices.length === 3) triangles.push([indices[0], indices[1], indices[2]]);
  return triangles;
}

/** Hertel–Mehlhorn: removes diagonals while both sides stay convex and small enough. */
function mergeTriangles(polygon: readonly Point[], triangles: [number, number, number][], maxVertices: number, order: (count: number) => number[]): number[][] {
  let pieces = triangles.map((triangle) => [...triangle]);
  const n = polygon.length;
  const isBoundary = (a: number, b: number) => (a + 1) % n === b || (b + 1) % n === a;
  const diagonals: [number, number][] = [];
  const seen = new Set<string>();
  for (const [a, b, c] of triangles) for (const [p, q] of [[a, b], [b, c], [c, a]]) {
    if (isBoundary(p, q)) continue;
    const key = p < q ? `${p},${q}` : `${q},${p}`;
    if (!seen.has(key)) { seen.add(key); diagonals.push([p, q]); }
  }
  const convexAt = (piece: number[], position: number) => {
    const count = piece.length;
    return cross(polygon[piece[(position + count - 1) % count]], polygon[piece[position]], polygon[piece[(position + 1) % count]]) >= -1e-9;
  };
  for (const index of order(diagonals.length)) {
    const [u, v] = diagonals[index];
    const pi = pieces.findIndex((piece) => piece.some((value, k) => value === u && piece[(k + 1) % piece.length] === v));
    const qi = pieces.findIndex((piece) => piece.some((value, k) => value === v && piece[(k + 1) % piece.length] === u));
    if (pi < 0 || qi < 0 || pi === qi) continue;
    const p = pieces[pi], q = pieces[qi];
    if (p.length + q.length - 2 > maxVertices) continue;
    // p runs ... u, v ...; q runs ... v, u ...
    const ps = p.indexOf(v), qs = q.indexOf(u);
    const pRun = [...p.slice(ps), ...p.slice(0, ps)]; // v ... u
    const qRun = [...q.slice(qs), ...q.slice(0, qs)]; // u ... v
    const merged = [...pRun, ...qRun.slice(1, -1)];
    const atV = 0, atU = pRun.length - 1;
    if (!convexAt(merged, atV) || !convexAt(merged, atU)) continue;
    pieces = pieces.filter((_, k) => k !== pi && k !== qi);
    pieces.push(merged);
  }
  return pieces;
}

/** A small deterministic random generator, so results repeat. */
function random(seed: number) {
  let state = seed >>> 0 || 1;
  return () => { state ^= state << 13; state ^= state >>> 17; state ^= state << 5; return (state >>> 0) / 4294967296; };
}

const sqdist = (a: Point, b: Point) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;

function lineIntersection(p1: Point, p2: Point, q1: Point, q2: Point): Point {
  const a1 = p2[1] - p1[1], b1 = p1[0] - p2[0], c1 = a1 * p1[0] + b1 * p1[1];
  const a2 = q2[1] - q1[1], b2 = q1[0] - q2[0], c2 = a2 * q1[0] + b2 * q1[1];
  const det = a1 * b2 - a2 * b1;
  if (Math.abs(det) < 1e-12) return [Number.NaN, Number.NaN];
  return [(b2 * c1 - b1 * c2) / det, (a1 * c2 - a2 * c1) / det];
}

/** Whether vertex i can see vertex j: the diagonal crosses no edge. */
function canSee(polygon: readonly Point[], i: number, j: number): boolean {
  const n = polygon.length, at = (k: number) => polygon[((k % n) + n) % n];
  for (let k = 0; k < n; k++) {
    if ((k + 1) % n === i || k === i || (k + 1) % n === j % n || k === j % n) continue;
    if (segmentsCross(at(i), at(j), at(k), at(k + 1))) return false;
  }
  return true;
}

/**
 * Bayazit's decomposition: cut at each reflex corner toward the nearest
 * visible vertex, or a new point between the two nearest edges. It often
 * needs fewer parts than merging a triangulation. Returns null if the
 * polygon is too awkward, so the caller can fall back.
 */
export function bayazit(polygon: Polygon, depth = 0): Polygon[] | null {
  const n = polygon.length;
  if (depth > 200 || n < 3) return null;
  const at = (k: number) => polygon[((k % n) + n) % n];
  for (let i = 0; i < n; i++) {
    if (cross(at(i - 1), at(i), at(i + 1)) >= 0) continue;
    let upperDist = Infinity, lowerDist = Infinity, upperIndex = 0, lowerIndex = 0;
    let upperInt: Point = [0, 0], lowerInt: Point = [0, 0];
    for (let j = 0; j < n; j++) {
      if (cross(at(i - 1), at(i), at(j)) > 0 && cross(at(i - 1), at(i), at(j - 1)) <= 0) {
        const p = lineIntersection(at(i - 1), at(i), at(j), at(j - 1));
        if (Number.isFinite(p[0]) && cross(at(i + 1), at(i), p) < 0) {
          const d = sqdist(at(i), p);
          if (d < lowerDist) { lowerDist = d; lowerInt = p; lowerIndex = j; }
        }
      }
      if (cross(at(i + 1), at(i), at(j + 1)) > 0 && cross(at(i + 1), at(i), at(j)) <= 0) {
        const p = lineIntersection(at(i + 1), at(i), at(j), at(j + 1));
        if (Number.isFinite(p[0]) && cross(at(i - 1), at(i), p) > 0) {
          const d = sqdist(at(i), p);
          if (d < upperDist) { upperDist = d; upperInt = p; upperIndex = j; }
        }
      }
    }
    const lower: Point[] = [], upper: Point[] = [];
    if (lowerIndex === (upperIndex + 1) % n) {
      const p: Point = [(lowerInt[0] + upperInt[0]) / 2, (lowerInt[1] + upperInt[1]) / 2];
      if (i < upperIndex) { for (let k = i; k <= upperIndex; k++) lower.push(polygon[k]); lower.push(p); upper.push(p); if (lowerIndex !== 0) for (let k = lowerIndex; k < n; k++) upper.push(polygon[k]); for (let k = 0; k <= i; k++) upper.push(polygon[k]); }
      else { if (i !== 0) for (let k = i; k < n; k++) lower.push(polygon[k]); for (let k = 0; k <= upperIndex; k++) lower.push(polygon[k]); lower.push(p); upper.push(p); for (let k = lowerIndex; k <= i; k++) upper.push(polygon[k]); }
    } else {
      let high = upperIndex;
      if (lowerIndex > high) high += n;
      let closest = -1, closestDist = Infinity;
      for (let j = lowerIndex; j <= high; j++) {
        if (cross(at(i - 1), at(i), at(j)) >= 0 && cross(at(i + 1), at(i), at(j)) <= 0) {
          const d = sqdist(at(i), at(j));
          if (d < closestDist && j % n !== i && canSee(polygon, i, j % n)) { closestDist = d; closest = j % n; }
        }
      }
      if (closest < 0) return null;
      if (i < closest) { for (let k = i; k <= closest; k++) lower.push(polygon[k]); if (closest !== 0) for (let k = closest; k < n; k++) upper.push(polygon[k]); for (let k = 0; k <= i; k++) upper.push(polygon[k]); }
      else { if (i !== 0) for (let k = i; k < n; k++) lower.push(polygon[k]); for (let k = 0; k <= closest; k++) lower.push(polygon[k]); for (let k = closest; k <= i; k++) upper.push(polygon[k]); }
    }
    if (lower.length < 3 || upper.length < 3 || lower.length >= n + 1 || upper.length >= n + 1) return null;
    const first = bayazit(removeCollinear(lower), depth + 1), second = first && bayazit(removeCollinear(upper), depth + 1);
    return first && second ? [...first, ...second] : null;
  }
  return [polygon];
}

/** Splits a convex polygon into fans of at most `maxVertices` corners. */
function capVertices(polygon: Polygon, maxVertices: number): Polygon[] {
  if (polygon.length <= maxVertices) return [polygon];
  const out: Polygon[] = [];
  for (let start = 1; start < polygon.length - 1; start += maxVertices - 2) out.push([polygon[0], ...polygon.slice(start, Math.min(start + maxVertices - 1, polygon.length))]);
  return out;
}

/** Each part convex, at most `maxVertices` corners, and together exactly the polygon's area. */
function validParts(parts: readonly Polygon[], polygon: readonly Point[], maxVertices: number): boolean {
  const total = parts.reduce((sum, part) => sum + area(part), 0);
  return parts.every((part) => part.length >= 3 && part.length <= maxVertices && isConvex(part, 1e-7)) && Math.abs(total - area(polygon)) <= 1e-6 * Math.max(1, area(polygon));
}

/**
 * Splits a simple polygon into convex parts of at most `maxVertices` corners
 * (Box2D and LÖVE allow 8). Bayazit's cuts and several merged
 * triangulations are tried; the valid result with the fewest parts wins.
 */
export function convexParts(input: readonly Point[], maxVertices = 8, attempts = 24): Polygon[] {
  const polygon = oriented(removeCollinear(input));
  if (polygon.length < 3) return [];
  if (polygon.length <= maxVertices && isConvex(polygon)) return [polygon];
  const cut = bayazit(polygon);
  const bayazitParts = cut ? cut.map((part) => oriented(removeCollinear(part))).flatMap((part) => capVertices(part, maxVertices)).filter((part) => part.length >= 3 && area(part) > 1e-9) : null;
  const merged = mergedTriangulation(polygon, maxVertices, attempts);
  const candidates = [bayazitParts, merged].filter((parts): parts is Polygon[] => !!parts && validParts(parts, polygon, maxVertices));
  candidates.sort((a, b) => a.length - b.length || a.reduce((s, p) => s + p.length, 0) - b.reduce((s, p) => s + p.length, 0));
  return candidates[0] ?? merged;
}

function mergedTriangulation(polygon: Polygon, maxVertices: number, attempts: number): Polygon[] {
  let best: number[][] | null = null;
  for (let attempt = 0; attempt < attempts; attempt++) {
    const rand = random(attempt * 7919 + polygon.length);
    const triangles = triangulate(polygon, attempt === 0 ? () => 0 : (count) => Math.floor(rand() * count));
    if (!triangles.length) continue;
    const order = (count: number) => {
      const list = Array.from({ length: count }, (_, k) => k);
      if (attempt > 0) for (let k = count - 1; k > 0; k--) { const r = Math.floor(rand() * (k + 1)); [list[k], list[r]] = [list[r], list[k]]; }
      return list;
    };
    const pieces = mergeTriangles(polygon, triangles, maxVertices, order);
    if (!best || pieces.length < best.length || (pieces.length === best.length && pieces.reduce((s, p) => s + p.length, 0) < best.reduce((s, p) => s + p.length, 0))) best = pieces;
  }
  return (best ?? []).map((piece) => removeCollinear(piece.map((index) => polygon[index]))).filter((piece) => piece.length >= 3 && area(piece) > 1e-9);
}

/* ------------------------------------------------------------ other shapes */

/** Andrew's monotone chain, positive winding. */
export function convexHull(points: readonly Point[]): Polygon {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (sorted.length < 3) return sorted;
  const lower: Point[] = [], upper: Point[] = [];
  for (const point of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], point) <= 0) lower.pop();
    lower.push(point);
  }
  for (let index = sorted.length - 1; index >= 0; index--) {
    const point = sorted[index];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], point) <= 0) upper.pop();
    upper.push(point);
  }
  return oriented([...lower.slice(0, -1), ...upper.slice(0, -1)]);
}

/**
 * Drops hull corners while the area lost stays under `tolerance` × the
 * neighbors' distance, so the hull still hugs the sprite with fewer points.
 */
export function simplifyHull(hull: readonly Point[], tolerance: number, maxVertices = Infinity): Polygon {
  const points = [...hull];
  while (points.length > 3) {
    let best = -1, cost = Infinity;
    for (let index = 0; index < points.length; index++) {
      const a = points[(index + points.length - 1) % points.length], b = points[index], c = points[(index + 1) % points.length];
      const lost = cross(a, b, c) / 2;
      const allowed = tolerance * Math.hypot(c[0] - a[0], c[1] - a[1]) / 2;
      if (lost < cost && (lost <= allowed || points.length > maxVertices)) { cost = lost; best = index; }
    }
    if (best < 0) break;
    points.splice(best, 1);
  }
  return points;
}

export interface Circle { x: number; y: number; radius: number }

/** The smallest circle around the points (Welzl, iterative). */
export function enclosingCircle(input: readonly Point[]): Circle {
  const points = [...input];
  const rand = random(points.length + 1);
  for (let k = points.length - 1; k > 0; k--) { const r = Math.floor(rand() * (k + 1)); [points[k], points[r]] = [points[r], points[k]]; }
  const contains = (c: Circle, p: Point) => Math.hypot(p[0] - c.x, p[1] - c.y) <= c.radius + 1e-7;
  const two = (a: Point, b: Point): Circle => ({ x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, radius: Math.hypot(a[0] - b[0], a[1] - b[1]) / 2 });
  const three = (a: Point, b: Point, c: Point): Circle => {
    const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
    if (Math.abs(d) < 1e-12) { const pairs = [two(a, b), two(a, c), two(b, c)]; return pairs.reduce((m, p) => (p.radius > m.radius ? p : m)); }
    const a2 = a[0] ** 2 + a[1] ** 2, b2 = b[0] ** 2 + b[1] ** 2, c2 = c[0] ** 2 + c[1] ** 2;
    const x = (a2 * (b[1] - c[1]) + b2 * (c[1] - a[1]) + c2 * (a[1] - b[1])) / d;
    const y = (a2 * (c[0] - b[0]) + b2 * (a[0] - c[0]) + c2 * (b[0] - a[0])) / d;
    return { x, y, radius: Math.hypot(a[0] - x, a[1] - y) };
  };
  if (!points.length) return { x: 0, y: 0, radius: 0 };
  let circle: Circle = { x: points[0][0], y: points[0][1], radius: 0 };
  for (let i = 1; i < points.length; i++) {
    if (contains(circle, points[i])) continue;
    circle = { x: points[i][0], y: points[i][1], radius: 0 };
    for (let j = 0; j < i; j++) {
      if (contains(circle, points[j])) continue;
      circle = two(points[i], points[j]);
      for (let k = 0; k < j; k++) if (!contains(circle, points[k])) circle = three(points[i], points[j], points[k]);
    }
  }
  return circle;
}

export interface Box { x: number; y: number; width: number; height: number }

export function bounds(points: readonly Point[]): Box {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of points) { minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}
