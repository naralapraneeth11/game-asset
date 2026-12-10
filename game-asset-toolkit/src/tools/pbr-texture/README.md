# PBR Texture Generator

`/pbr-texture-generator` turns one photo of a surface into a game-ready material:

- base color with the lighting taken out;
- height (16-bit PNG);
- normal;
- roughness;
- ambient occlusion;
- a packed texture for the chosen engine.

All of it comes with a live 3D preview.

The maps are estimates, and the page says so. One photo records colour, not depth or shininess,
so height and roughness are read from brightness and the settings tune them.

## Pieces

- `material.ts` is pure and has tests. Every filter wraps around the edges when Tileable is on.
  - **Base color:** each pixel is scaled, in linear light, by how its surroundings (a blur of
    1/8 of the shorter side) compare with the whole photo.
  - **Height:** the photo is split into detail layers an octave apart (1 px up to 1/16 of the
    shorter side). The layers are summed with weights tilted toward fine grain or broad shapes,
    then stretched by percentile. The coarsest layer, mostly lighting, is dropped.
  - **Which way is up:** `lighterIsRaised` reads the skew of the fine detail. Grooves are the
    thin minority tone: dark cracks in stone, or light mortar between darker bricks.
  - **Normal:** Sobel slopes via the Normal Map Generator's `normalMap`, in OpenGL or DirectX
    convention per engine.
  - **Shadow detail:** a horizon search on the height field, with eight directions and six
    steps, a rotating start angle and a light blur.
  - **Roughness:** local brightness (brighter is smoother or rougher), around an overall
    level, and crevices read a little rougher.
  - **`seamRatio`:** tells a tiling photo from one that doesn't. It compares the step across
    each wrapped edge with the photo's 99th-percentile step between neighbouring rows or
    columns. A seamless brick wall cut on a mortar line still reads as tiling.
  - **`MaterialBuilder`:** remembers each stage by the settings it depends on, so a roughness
    change doesn't redo height and shadow detail.
- `png.ts` writes 8- and 16-bit grayscale PNGs, because canvas can only write 8-bit RGBA.
- `material.worker.ts` and `engine.ts` keep one worker that holds the photo:
  - a preview copy (up to 768 px) for live updates;
  - the full-size pixels (up to 4096 px a side and 16 MP; larger photos are scaled to fit)
    for export.
  - Cancelling an export ends the worker and loads the photo into a fresh one.
- `preview3d.ts` is the three.js preview, loaded on demand:
  - a sphere, cube or flat tile with a soft room environment and a circling light;
  - displacement from the height map;
  - 2 × 2 tiling while Tileable is on.

## Exports

- **Every engine:** `_basecolor`, `_normal`, `_height` (16-bit unless switched off),
  `_roughness` and `_ao`.
- **Unity:** `_metallic_smoothness`, with metallic in RGB and smoothness in alpha. The normal
  map is OpenGL style.
- **Unreal:** `_orm`, with occlusion, roughness and metallic in R, G and B. The normal map is
  DirectX style.
- **Godot:** `_orm` and an `ORMMaterial3D` `.tres` that points at the textures next to it. The
  normal map is OpenGL style.
- **Blender / glTF:** `_orm`, the glTF metallic-roughness layout with occlusion in R. The normal
  map is OpenGL style.

## Quality checks

The reference textures from the three.js examples (brick and hardwood) come with artist-made
bump and roughness maps. With default settings:

- The exported brick height correlates with the bump map at r ≈ 0.74.
- Hardwood correlates at about 0.4; wood grain is subtle.
- Roughness correlates with the artist's at about 0.34–0.4, with the right sign.

The browser tests check these numbers on every run.
