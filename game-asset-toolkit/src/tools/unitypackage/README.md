# Unitypackage Extractor

There are four pages: `/unitypackage-extractor`, `/unitypackage-to-zip`,
`/unitypackage-to-fbx` and `/unitypackage-to-glb`. All use one component,
`UnitypackageExtractor`. The mode sets what starts selected and shown. The
FBX page starts with models and textures selected and the 3D models filter
on; the GLB page starts with every model, prefab and scene selected and the
Convert to GLB panel first.

It opens a `.unitypackage` without Unity. You can browse the original folder
tree, preview files, and save the files you pick as a ZIP or straight into a
folder.

## The format

A `.unitypackage` is a gzipped tar with one folder per asset, named by the
asset's GUID:

    <guid>/asset        the file itself (absent for folders)
    <guid>/asset.meta   Unity's import settings (YAML)
    <guid>/pathname     where it goes, e.g. "Assets/Art/Rock.fbx" (older ones add "\n00")
    <guid>/preview.png  Unity's thumbnail, when the exporter made one
    .icon.png           the Asset Store's package icon, at the root

Entries come in any order, often with a `./` prefix. Records are therefore
gathered by GUID and assembled once the stream ends.

## Reading

`tar.ts` is a push-style streaming tar reader. It handles ustar prefixes, GNU
long names (`L`), pax `path`/`size` records, base-256 sizes, links and
devices. It separates a damaged archive from one that was cut short. A
missing end marker is accepted when every file arrived.

The worker streams `File.stream()` through the browser's
`DecompressionStream("gzip")`. Bytes after the archive's end marker are
ignored, though the browser's decoder rejects them. If the native decoder
stops early, the file is read again with fflate's `Gunzip`, which also handles
packages made of several gzip members. Plain tars are read as they are.

`PackageReader` collects each asset into Blobs in 8 MiB slices, so a large
package never sits whole in worker memory. Chrome keeps large Blobs on disk.
In the stress test, a 420 MB package opened in about 2 s, a 400 MB ZIP built
in about 4 s, and the page's JS heap stayed under 20 MiB.

## References

Unity YAML files (`%YAML` header: materials, prefabs, scenes, controllers…)
and every `.meta` are scanned for `guid: <32 hex>` while they stream.
`GuidScanner` carries a tail across chunks so no reference is split and lost.
Each asset's own GUID is dropped. References to GUIDs in the package become
`uses`; the rest (built-in shaders, other packages) are counted as `outside`.
"Select it with what it uses" follows `uses` transitively. For example, a
prefab picks up its model and material, and the material picks up its
texture. A model's `.meta` adds the materials remapped in `externalObjects`.

## Paths

`cleanPath` keeps the first line, uses forward slashes and drops empty, `.`
and `..` parts, so a path can't escape the output folder. Records without a
pathname go under `Unnamed/<guid>`. Duplicate paths, and a file whose path is
a folder, are numbered (`Readme (2).txt`). `safePath` makes names valid on
every OS: Windows-reserved characters and names are replaced, and trailing
dots and spaces are removed.

## Previews

- PNG, JPEG, GIF, WebP, BMP, SVG: `<img>`. Textures of 128 px or smaller are
  scaled by a whole number, without smoothing.
- TGA (`decodeTga` from the DDS tool), PSD/PSB (`psd.ts`) and TIFF (`tiff.ts`,
  the Rust engine below): decoded in the worker and drawn to a canvas.
- FBX, OBJ, glTF, GLB, STL, PLY: the 3D converter's three.js viewer, loaded
  on demand. Package textures are matched to the model by file name; the
  nearest folder wins. Browsers can't show PSDs, so any PSD named in the
  model's bytes is converted to PNG and handed over under its own name.
  Unity's materials are not applied.
- WAV, MP3, OGG, FLAC, AIFF: `<audio>`. MP4, WebM, MOV: `<video>`.
- TTF, OTF: a sample rendered with `FontFace`.
- Scripts, shaders, text and Unity YAML: the first 200 KB as text. A Unity
  file saved in binary says so.
- Any file with a `.meta` can show its import settings instead.

## PSD

`decodePsd` reads the merged image that Photoshop saves with Maximize
Compatibility, which is also what Unity imports. It supports bitmap,
grayscale, indexed, RGB, CMYK, multichannel and duotone. Depths are 1, 8, 16
and 32 bits, raw or PackBits, PSD or PSB. Lab and ZIP-compressed merged
images get a clear error.

- The first extra channel is alpha.
- When the layer count is negative (including in `Lr16`/`Lr32` blocks), that
  channel is the document's transparency. Its colors are then unmatted from
  white.
- Resource 1057 says when the merged image is only a placeholder.

Against Pillow on psd-tools' 652 test files:

| Result | Files | Notes |
|---|---|---|
| Identical pixels | 559 | |
| Different on purpose | 9 | Pillow inverts 1-bit images. It also ignores extra gray and CMYK channels. |
| Clear error | 6 | 5 Lab files, and one test file that is itself truncated |
| Not compared | 78 | Pillow can't open 16- or 32-bit files, or PSBs |

## GLB conversion

Models, prefabs and scenes open in a "With materials (GLB)" view, and the
Convert to GLB panel writes the selected ones as GLB files in a ZIP that keeps
their folders. `unity-convert.ts` (three.js, loaded with the 3D viewer) does
the work:

- **YAML** (`unity-yaml.ts`): Unity's subset, with 64-bit file IDs kept as
  strings. It reads all 533 Unity files of ML-Agents' examples exactly as
  PyYAML does.
- **IDs inside models** (`unity-ids.ts`): a prefab names a mesh, material or
  renderer inside an FBX by fileID. The `.meta`'s `internalIDToNameTable` and
  legacy `fileIDToRecycleName` come first; otherwise Unity generates the ID as
  the signed xxHash64 of `Type:<Class>-><Name><n>`, which was worked out from
  and checked against real prefabs.
- **Materials** (`unity-material.ts`): Standard, Standard (Specular setup),
  Autodesk Interactive (roughness), URP Lit/Simple Lit/Unlit, HDRP Lit/Unlit,
  and custom shaders by Unity's usual property names. Channels are repacked for
  glTF: metallic R + smoothness A (or the base map's A) become roughness G +
  metallic B; occlusion moves from G to R; HDRP's mask map becomes one ORM
  texture with its remap ranges. Colors are converted from sRGB, emission
  keeps HDR intensity, and the render mode, cutoff, culling and tiling carry
  over. Textures are resized to the import's max size, use point filtering
  when Unity does, and flip green when the importer says to.
- **Models** load with the 3D viewer, are scaled to meters the way Unity's
  importer scales them (file units and Scale Factor), and get the materials
  Unity's importer would give them: `externalObjects` remaps, the legacy
  Materials-folder search, or their own. FBX pivots are baked as Unity does,
  so a mesh used on its own sits where Unity puts it.
- **Prefabs and scenes**: GameObjects and Transforms (left-handed, so X is
  mirrored), Unity's built-in meshes at Unity's sizes, nested prefabs and
  models with their overrides (transforms, names, activity, renderer
  materials), stripped objects, and Unity's XOR IDs for objects inside nested
  instances. Inactive objects and disabled renderers are left out, as are
  LOD1 and lower by default. Scripts, lights, cameras, particles and terrain
  are not converted.
- **Export**: GLTFExporter with TRS nodes, binary.

Checked on ML-Agents' example assets (Apache-2.0), packed as a
`.unitypackage`: 111 models, prefabs and scenes convert in about 7 s; every
GLB passes the Khronos glTF Validator with no errors; each of 44 FBX meshes
that carries a BoxCollider in its prefab shares at least 4 of the 6 faces of
the box Unity fitted to it (18 share all 6; the rest are colliders drawn over
part of a mesh); Godot 4.4 imports the GLBs with the same meshes, materials
and textures.

The TIFF engine (`rust/tiff-engine`, built with `npm run build:tiff-rust`) is
the `tiff` crate with LZW, Deflate, PackBits and JPEG, plus palette and planar
images the crate itself refuses (rewritten as one-channel images first) and
YCbCr from JPEG. Of Pillow's 109 test TIFFs it decodes 78, matching tifffile;
the rest are fax, Lab, LZMA, WebP-in-TIFF and deliberately broken files.

## Saving

`outputFiles` lists the selected files and, when asked, their `.meta` files
plus the `.meta` of every folder above them. With those, the files keep their
GUIDs if they go back into a Unity project.

- **ZIP**: built in the worker with fflate, streaming each Blob. Scripts and
  YAML are deflated; everything else is stored. There's no ZIP64, so one ZIP
  is capped at 65,000 files and 4 GB.
- **Save to a folder**: in browsers with `showDirectoryPicker` (Chrome and
  Edge on desktop), each file is written straight to disk, with no limit.

## Tests

`tests/unitypackage.test.mjs` builds tars in memory. It covers:

- chunk sizes from 1 byte up, GNU, pax, prefix and base-256 headers;
- truncation and damage;
- GUID references split at every byte;
- path cleaning and numbering, unnamed records, ignored entries;
- the tree, the folders opened at first, dependencies, selections and
  `.meta` output;
- PSD decoding in every mode, with transparency and errors.

The browser checks (52 per theme, run against a production build) cover:

- a package laid out like Unity's exports;
- two real packages, UniTask and StandaloneFileBrowser;
- PSD and TGA previews compared with Pillow;
- ZIP bytes compared with Python's `tarfile`;
- Save to a folder, with the picker stubbed by the origin-private file system.
