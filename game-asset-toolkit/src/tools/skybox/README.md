# Skybox Converter

`/skybox-converter` converts skies between 2:1 equirectangular panoramas and
cube maps. Supported cube layouts:

- horizontal and vertical crosses;
- 6 × 1 strips and 1 × 6 columns;
- 3 × 2 and 2 × 3 grids;
- six separate face images.

Inputs can be PNG, JPEG, WebP or Radiance `.hdr`.

## Conventions

`cubemap.ts` is pure and has tests.

- **Faces** use the standard cube map orientation shared by Direct3D, OpenGL,
  Vulkan and every cross or strip layout. Looking along +Z with +Y up, +X is
  to the right (a left-handed view).
- **Panorama:** the centre column looks along +Z, and the right quarter along
  +X.
- **Crosses:** the classic arrangement, with the vertical cross's −Z face
  turned 180°.
- **Strips and grids** run +X, −X, +Y, −Y, +Z, −Z: Godot's order, and Unity's
  for strips.
- **three.js:** it reads cube textures with X flipped (it's right-handed), and
  shows an equirect panorama with +X on its centre. Faces made for three.js
  are therefore generated with a 90° yaw. The browser tests check this: they
  render the exported faces and the source panorama in three.js from eight
  directions, and the pictures match within 0.4/255 on average.
- **Other engines:** they disagree on which way is forward, so the page has a
  Yaw control and says so. Faces stay seamless whatever the yaw.

## Pieces

- **Resampling:**
  - `panoramaToFaces`, `facesToPanorama`, `facesToFaces` (yaw) and
    `turnPanorama` use bilinear sampling with 2–4 samples per pixel per side,
    more when shrinking.
  - Quarter turns of faces at the same size are exact.
- **Layouts:** `joinFaces` and `splitFaces` build and read the single-image
  layouts; `detectLayout` reads the layout from an image's shape.
- **Six face images:** `faceFromName` matches face names (px/nx…, posx/negx…,
  right/left/top/bottom/front/back, rt/lf/up/dn/ft/bk, +x/−x). Anything left
  over fills in order, and the page lets you reassign, swap left and right,
  or turn a face.
- **HDR:**
  - `parseHdr` reads RGBE, flat or run-length encoded; `encodeHdr` writes
    run-length encoded RGBE.
  - `toneMap` turns HDR into 8-bit with exposure and the ACES fit.
- **Worker and preview:** `skybox.worker.ts` decodes, converts and encodes.
  `skyview.ts` is the three.js 360° preview, with grab-to-look and wheel
  zoom.

## Limits

- 8-bit panoramas up to 8192 × 4096.
- HDR images larger than 4096 × 2048 are halved on load.
- Faces up to 4096 px.
