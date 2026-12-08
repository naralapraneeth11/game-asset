import { serveJob } from "../game-kit/job";
import { makeCanvas, png, readSheet } from "../sprite-utilities/canvas";
import { baseName } from "../sprite-utilities/geometry";
import { extrudedLayout, extrudePixels, tileLayout, tiledTileset, type ExtruderRequest, type ExtruderResult } from "./extrude";

serveJob<ExtruderRequest, ExtruderResult>(async ({ file, settings }, progress) => {
  progress(0.05, "Reading tileset");
  const bitmap = await readSheet(file);
  const canvases: OffscreenCanvas[] = [];
  try {
    const layout = tileLayout(bitmap.width, bitmap.height, settings);
    const extruded = extrudedLayout(layout, settings.extrusion);

    const [sourceCanvas, sourceCtx] = makeCanvas(bitmap.width, bitmap.height);
    canvases.push(sourceCanvas);
    sourceCtx.drawImage(bitmap, 0, 0);
    const source = sourceCtx.getImageData(0, 0, bitmap.width, bitmap.height);

    progress(0.3, `Extruding ${layout.columns * layout.rows} tiles`);
    const [outCanvas, outCtx] = makeCanvas(extruded.width, extruded.height);
    canvases.push(outCanvas);
    const out = outCtx.createImageData(extruded.width, extruded.height);
    extrudePixels(new Uint32Array(source.data.buffer), bitmap.width, layout, settings.extrusion, new Uint32Array(out.data.buffer), extruded.width);
    outCtx.putImageData(out, 0, 0);

    progress(0.75, "Encoding PNG");
    const name = baseName(file.name);
    const pngName = `${name}-extruded.png`;
    const image = await png(outCanvas);
    const tsx = new Blob([tiledTileset(name, pngName, layout, extruded)], { type: "application/xml" });

    const warnings: string[] = [];
    if (layout.unusedRight > layout.margin || layout.unusedBottom > layout.margin) {
      warnings.push(`${layout.unusedRight} px on the right and ${layout.unusedBottom} px at the bottom are not part of a whole tile and were left out. Check the tile size, margin and spacing if that is unexpected.`);
    }
    progress(1, "Tileset ready");
    return { result: { png: image, pngName, tsx, tsxName: `${name}-extruded.tsx`, layout, extruded, warnings } };
  } finally {
    bitmap.close();
    for (const canvas of canvases) canvas.width = canvas.height = 1;
  }
}, "The tileset could not be extruded. Try a smaller image.");
