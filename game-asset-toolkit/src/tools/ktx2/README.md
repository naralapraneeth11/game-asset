# KTX2 Converter

`/ktx2-converter` compresses textures to KTX2 files with Basis Universal
supercompression. Web engines transcode these to whatever compressed format
the GPU reads (BC7, ASTC, ETC), so they stay compressed in video memory. It
takes:

- PNG, JPEG or WebP images, up to 64 at a time, each saved as a `.ktx2`;
- one GLB, whose textures are compressed in place. The file is then marked
  with `KHR_texture_basisu`.

## How it works

`ktx2.ts` is pure and has tests.

- **Kinds.** A texture's kind decides its color space and, under Balanced, its
  codec.
  - Color is stored as sRGB.
  - Normal maps and data maps (roughness, metalness, AO, masks, height) are
    stored as linear.
  - For images, `kindFromName` guesses the kind from the file name, and the
    page lets you change it.
  - For a GLB, `kindFromSlots` reads it from the material slots that use the
    texture, via glTF-Transform's `listTextureSlots` and
    `getTextureColorSpace`.
- **Presets** (`codecFor`). Balanced uses ETC1S, with UASTC for normal maps.
  Smallest uses ETC1S throughout; Best quality uses UASTC throughout.
- **`fitSize`** works out the encoded size.
  - It applies the largest side you ask for.
  - It halves until the image is within Basis Universal 2.x's 12-megapixel
    limit.
  - Then it rounds the sides to multiples of 4 (three.js warns otherwise), to
    powers of two, or leaves them exact.
- **`encodeKtx2`** drives the encoder directly, so every setting is reachable.
  - Codec, quality and effort.
  - UASTC RDO and Zstandard.
  - The KTX2 transfer function.
  - Perceptual error and sRGB-aware mipmaps for color, renormalized mipmaps
    for normal maps.
  - Wrapped mipmaps for tiling textures, and flipping.
- **`readKtx2Header`** reads the size, levels, supercompression, codec (from
  the DFD color model) and transfer function back.
- **`transcodeKtx2`** decodes level 0 to RGBA with the transcoder three.js
  ships. The page uses it for PSNR and the before/after view.
- **`glb.ts`** walks a glTF-Transform document. It skips textures that are
  already KTX2, unused, or in formats it can't read, and drops
  `EXT_texture_webp` and `EXT_texture_avif` once nothing uses them.
- **`ktx2.worker.ts`** decodes, encodes and checks the result.
  - Images are read through a WebGL 2 texture where possible. A 2D canvas
    premultiplies alpha, which would blacken the color under fully clear
    pixels and bleed into mipmaps. Without WebGL 2 it falls back to a canvas.
  - It loads the encoder from `ktx2-encoder` (Basis Universal compiled to
    WebAssembly).
  - The transcoder is copied from three.js to
    `public/tools/3d-converter/basis/` by the 3D converter's
    `scripts/prepare.mjs`.
  - `next.config.ts` points `ktx2-encoder` at its web build and stubs the
    Node-only `module` import in its Emscripten glue.

The GPU memory figure counts the full mip chain. Plain RGBA is 32 bits per
pixel. For KTX2 it assumes 8 bits per pixel, as BC7, ASTC 4×4 or ETC2 with
alpha, so it is an upper bound: opaque ETC1S becomes BC1 or ETC1 at 4 bits per
pixel on GPUs that three.js serves those formats to.

The 3D model converter's viewer also loads `KHR_texture_basisu` models now,
using the same transcoder. That is how the page shows a compressed GLB
next to its original.

## Quality checks

Measured on real textures with this encoder build:

| Texture | Mode | Size | PSNR |
| --- | --- | --- | --- |
| Brick photo, 1024² | ETC1S q128 | 190 KB | 26.6 dB |
| Brick photo, 1024² | UASTC | 1.34 MB | 38.1 dB |
| Hardwood, 2048 × 1024 | ETC1S q128 | 349 KB | 34.5 dB |
| Hardwood, 2048 × 1024 | UASTC | 2.58 MB | 47.6 dB |
| Generated brick normal map, 512² | ETC1S q255 | 113 KB | 15.8 dB |
| Generated brick normal map, 512² | UASTC | 334 KB | 25.8 dB |

The brick photo is very noisy, and side by side the ETC1S version is hard to
tell apart at 1:1. ETC1S does badly on normal maps, which is why Balanced
gives them UASTC.

In the browser, a batch of four (1024² and 512²) takes about 11 s. Basis
Universal is single-threaded here. The DamagedHelmet sample's five 2048²
textures, scaled to 1024, take about 14 s.

## Tests

- `tests/ktx2.test.mjs` encodes with the real WebAssembly encoder in Node,
  then decodes with three.js's transcoder. It checks:
  - name and slot kinds, presets, sizing and GPU memory;
  - headers, color spaces and supercompression;
  - mipmaps, quality, flipping and alpha;
  - the GLB pass, including skipped and unreadable textures and a written GLB
    read back.
- The browser test checks the downloaded files independently:
  - headers, and PSNR against the sources;
  - the page's PSNR against Node's;
  - that the color under clear pixels is kept;
  - that three.js's `KTX2Loader` reads each color space and draws exactly
    what the Node decode shows, the right way up;
  - that the compressed DamagedHelmet looks like the original in the viewer;
  - that the 3D converter opens the result.
