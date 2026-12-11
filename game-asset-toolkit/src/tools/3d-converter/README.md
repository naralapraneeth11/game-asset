# 3D Model Converter

Views, converts and optimizes 3D models in the browser. Route: `/3d-model-converter`.

- `viewer.ts` (three.js, loaded on demand): reads GLB, glTF (with linked .bin and textures), FBX, OBJ (+ MTL), STL and PLY from dropped files, matching linked files by name. Orbit preview with studio lighting, grid, wireframe and animation playback. Saves STL, OBJ and USDZ copies.
- `optimize.ts` (glTF-Transform + meshoptimizer, runs in `optimize.worker.ts`): lossless clean-up (dedup, prune that keeps empty nodes and extra UV sets, weld, resample, reorder), optional simplification capped at 1 % shape error, texture resize and WebP, quantization, meshopt compression and a bottom-center pivot.
- Formats the optimizer cannot read directly (FBX, OBJ, STL, PLY, Draco-compressed glTF) are first written as GLB by three.js's exporter.
- The Draco decoder is copied from `three` into `public/tools/3d-converter/draco/` by `scripts/prepare.mjs` on install, dev and build.

Not supported yet: reading USD/USDZ or .blend. KTX2 (Basis) textures preview with the transcoder that ships with three.js, copied to `public/tools/3d-converter/basis/` by `scripts/prepare.mjs`. Separate task pages for common pairs (FBX to GLB, OBJ to GLB, GLB to USDZ) would each need their own copy.
