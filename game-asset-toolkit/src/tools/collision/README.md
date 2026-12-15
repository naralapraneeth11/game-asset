# Collision Shape Generator

There are three pages: `/collision-shape-generator`, `/godot-collision-polygon`
and `/phaser-matter-physics-shapes`. All three use one component,
`CollisionShapes`; the page only picks which engine the export starts on.

Drop sprites and you get collision shapes. Each sprite can be one of:

- a traced outline;
- a convex hull;
- a box;
- a circle.

You can edit the shapes, test them in a live Matter.js box, and export for:

- **Phaser 3 and 4** (Matter.js), in PhysicsEditor's JSON format;
- **Godot 4**, as scenes;
- **Unity**, as a C# component;
- **Box2D, Planck.js and LÖVE**, as engine-neutral JSON.

## Tracing (`geometry.ts`, `shapes.ts`)

1. **Mask.** A pixel is solid when its alpha reaches the threshold (50% by
   default). An image with no transparency whose four corners share a color
   has that color keyed out. Solid specks under the speck size are dropped
   (8-connected). Holes are filled (4-connected background not reaching the
   border), because Godot, Matter.js and Box2D shapes can't have holes.
2. **Field.** Values are sampled at pixel centers, positive inside. With no
   grow or shrink it follows the alpha channel, so anti-aliased edges land
   between pixels at the threshold. Growing or shrinking uses a signed
   distance field (Felzenszwalb–Huttenlocher EDT) moved by the offset. The
   cleaned mask overrides alpha where specks were removed or holes filled.
3. **Contours.** Marching squares with linear interpolation, padded with
   "outside" so every contour closes. Saddles join diagonal neighbors when the
   cell's center is inside, and ties join, matching the mask's 8-connected
   islands. Segments are directed with the inside on the right and linked by
   edge id into loops.
4. **Simplifying.** Douglas–Peucker on each closed loop, split at its two
   farthest-apart points. Then each kept corner moves to where
   total-least-squares lines through its two edges' traced points meet, but
   only within the tolerance. Marching squares cuts hard corners by half a
   pixel; this puts a pixel-art crate's corners back on its pixel corners
   and fits curves more closely. If the result crosses itself, the tolerance
   backs off until it doesn't.
5. **Convex parts.** Physics engines collide convex shapes, and Box2D and
   LÖVE allow at most 8 corners each. Two splits are tried, and the valid one
   with the fewest parts wins:
   - Bayazit's decomposition (the algorithm poly-decomp and Matter.js use),
     with oversized parts split into fans;
   - Hertel–Mehlhorn merging over 24 ear-clipping triangulations.

   A split is valid when every part is convex, has at most 8 corners, and
   the parts' total area equals the outline's.

Hull, box and circle use Andrew's monotone chain (simplified by area lost), the
bounds, and Welzl's smallest enclosing circle. The tracer also reports how
much of its enclosing circle and of its bounding box the sprite fills. The
page uses that to suggest a circle or a box.

### Against PhysicsEditor

These are measured on Phaser's example fruit, which ships with shapes made by
PhysicsEditor. Coverage is the share of solid pixels inside the shape;
excess is the share of empty pixels inside it, relative to the solid count.

| Sprite | PhysicsEditor: parts, coverage, excess | Here, at 1.5 px: parts, coverage, excess |
|---|---|---|
| banana | 7 parts, 98.4%, 1.5% | 8 parts, 99.0%, 0.8% |
| crate | 3 parts, 98.9%, 0.1% | 4 parts, 99.9%, 0.0% |
| ground | 34 parts, 99.2%, 1.5% | 35 parts, 99.6%, 0.2% |
| cherries | 4 parts + 2 circles, 95.8%, 19.1% | 17 parts, 99.0%, 1.6% |

The part counts equal poly-decomp's, or come in lower once its parts are
capped at 8 corners.

## Exports (`exports.ts`)

### Phaser

PhysicsEditor's "Phaser 3 (Matter.js)" JSON:

- `type: "fromPhysicsEditor"`, with PhysicsEditor's default material values;
- convex parts in sprite pixels;
- `fixtures[].circle` for circles;
- static and sensor flags.

Phaser loads it with `this.matter.add.sprite(x, y, key, frame, { shape })`.

**Phaser's centering shortcut.** Phaser puts a Matter sprite's origin at the
body's center of mass, except when that center is within 0.0001 of the middle
of the body's bounds. In that case it centers the texture on the body instead.
That is wrong for:

- any box that doesn't fill its image;
- any symmetric shape that doesn't fill its image;
- every circle, because Matter builds circles with an even number of sides.

PhysicsEditor's own export suffers from this: its orange circle renders
3.07 px off. `phaserCenteringOffset` predicts that branch the way Phaser
computes it. When it applies, the JSON carries the `render.sprite.xOffset` /
`yOffset` that Phaser adds in exactly that case.

The page also shows an Arcade Physics `setSize`/`setOffset` and `setCircle`
fitted to each sprite.

### Godot 4

One `.tscn` per sprite: the chosen body (`RigidBody2D`, `StaticBody2D`,
`CharacterBody2D` or `Area2D`), a centered `Sprite2D` pointing at
`<folder>/<file>`, and a `CollisionPolygon2D` per outline. Godot splits concave
polygons itself. Circles become `CircleShape2D` and boxes `RectangleShape2D`.

### Unity

One component per sprite. Points are converted to Unity units (pixels ÷ Pixels
Per Unit, y up, from the center or bottom-center pivot). The component fills
the collider when it's added (`Reset`) or from its context menu:
`PolygonCollider2D`, `CircleCollider2D` or `BoxCollider2D`, with `isTrigger`
for sensors.

### JSON

Outlines, convex parts (≤ 8 corners) or a circle. You choose the origin, the y
direction and pixels per unit. Every polygon has a positive shoelace area in
the output coordinates, which is counter-clockwise when y points up, as Box2D
wants.

## The page

- Sprites are decoded and traced in a worker. Every sprite waiting to be
  traced goes into one job, and a newer job takes over the queue, so nothing
  is dropped.
- Changing a setting re-traces the sprites you haven't edited.
- The editor draws on a canvas:
  - drag a point (mouse or touch) to move it;
  - double-click an edge to add a point;
  - press Delete to remove the selected point;
  - arrow keys nudge it, Shift for 10 px; `[` and `]` pick the previous or
    next point;
  - Ctrl+Z undoes.
- Convex parts are worked out again once a drag ends. If edges cross, the
  page says so and exporting waits until they don't.
- The test box builds Matter.js bodies from the exported parts with the same
  steps as Phaser's `PhysicsEditorParser`. Matter.js is loaded only when the
  box first appears.

## Tests

- `tests/collision.test.mjs` covers:
  - tracing: pixel edges, the anti-aliased threshold, specks, holes, diagonal
    joins, grow and shrink, keyed backgrounds;
  - convex parts on stars, an L, a comb and a random polygon, checked for
    convexity, corner count and exact area;
  - simplifying that never crosses itself;
  - hulls, enclosing circles and the round and boxy hints;
  - every export format, including the centering correction.
- The browser test (39 checks per theme) drives the editor with mouse and
  keyboard, and covers the phone layout with touch. It then checks the
  page's own downloads in real engines:
  - `shapes.json` in Phaser 3.90 and Phaser 4.3: every body lines up with its
    sprite to under 0.001 px before and after tumbling, and lands on the
    ground;
  - the scenes in Godot 4.4 headless: they open with their textures, the
    bodies fall and rest on a floor, and Godot prints no warnings.
