# Convex Hull Collision Generator

Wraps 3D models in convex collision hulls: one hull, or an approximate convex decomposition (V-HACD) for concave models. Routes: `/convex-hull-generator`, `/unity-convex-mesh-collider` and `/godot-convex-collision-shape` (the same tool starting on a different export).

- `rust/hull-engine` (built to `public/tools/convex-hull/hull-engine.wasm` with `npm run build:hull-rust`): a C-ABI WebAssembly library around Parry 0.31 (`parry3d`). It normalizes the mesh to a longest side of 1, runs Parry's V-HACD with exact hulls (hulls of the mesh's own triangles, not of voxels), merges the pair that adds the least volume until the hull limit holds (Parry splits to a depth that can give up to four times the hulls asked for and has no merge step), and caps each hull's points by farthest-point insertion from an extreme tetrahedron, so capped hulls sit inside the full ones. It also measures the result: the share of area-weighted surface samples within 1 % of the size of a hull, and the hull volume outside a 64-voxel flood-filled copy of the model (NaN when the mesh encloses no voxels).
- `hulls.ts`: the engine wrapper and its output layout. `hull.worker.ts` runs it off the main thread.
- `scene.ts` (three.js, loaded with the 3D viewer): `collectTriangles` takes every visible mesh in its rest pose with skinning and morphs applied, in model space; `hullOverlay` draws the hulls; `setModelLook` ghosts or hides the model.
- `exports.ts`: a Godot 4 `.tscn` (body plus a CollisionShape3D with a ConvexPolygonShape3D per hull), a Unity component that adds convex Mesh Colliders on start and draws gizmos (X mirrored for Unity's axes), JSON for Rapier, cannon-es and others, and OBJ. Coordinates keep about 1/10 000 of the model's size.

Checked outside the unit tests (`tests/hulls.test.mjs`):

- Against V-HACD 4 (vhacdx) and CoACD on nine Khronos glTF sample models, 16 hulls of 32 points, scored by the same independent metric: surface within 1 % of a hull was as high as V-HACD 4 or higher on all nine, extra volume lower on eight; in 0.06–0.6 s of WebAssembly against 0.5–5.5 s for native V-HACD 4. CoACD's 32-point decimation lost most of its coverage.
- Godot 4.4 headless: the scenes load, rigid bodies settle on a floor within Godot's 1 cm contact slop, and a ball dropped in a cup comes to rest on its bottom with several hulls and on its rim with one. Godot imports a centimeter FBX in meters, which the 0.01 default scale for such files matches.
- Rapier 0.14 and cannon-es 0.20 with the page's snippets: the same results, and no cannon-es warnings (its shapes are centered with an offset, as cannon-es expects).
- The Unity script compiles with `mcs -warnaserror` against stubs of the Unity API it calls. It hasn't been run in Unity here.
