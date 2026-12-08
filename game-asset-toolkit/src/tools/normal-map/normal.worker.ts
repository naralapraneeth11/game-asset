import { serveJob } from "../game-kit/job";
import { makeCanvas, png, readSheet } from "../sprite-utilities/canvas";
import { baseName } from "../sprite-utilities/geometry";
import { NORMAL_LIMITS, heightField, normalMap, opaqueWarning, type NormalOutput, type NormalRequest, type NormalResult } from "./normal";

serveJob<NormalRequest, NormalResult>(async ({ files, settings }, progress) => {
  if (!files.length || files.length > NORMAL_LIMITS.files) throw new Error(`Add between 1 and ${NORMAL_LIMITS.files} images.`);
  if (!(settings.strength > 0 && settings.strength <= 20)) throw new Error("Strength must be between 0.1 and 20.");
  if (!Number.isInteger(settings.bevel) || settings.bevel < 1 || settings.bevel > 64) throw new Error("The bevel must be 1 to 64 px.");
  const outputs: NormalOutput[] = [];
  const names = new Set<string>();
  for (const [index, file] of files.entries()) {
    progress(index / files.length, `Reading image ${index + 1} of ${files.length}`);
    const bitmap = await readSheet(file);
    const [canvas, ctx] = makeCanvas(bitmap.width, bitmap.height);
    try {
      ctx.drawImage(bitmap, 0, 0);
      const { width, height } = bitmap;
      const rgba = ctx.getImageData(0, 0, width, height).data;
      let transparent = false;
      for (let at = 3; at < rgba.length && !transparent; at += 4) if (rgba[at] < 255) transparent = true;
      progress((index + 0.4) / files.length, `Building normals ${index + 1} of ${files.length}`);
      const field = heightField(rgba, width, height, settings);
      const normals = normalMap(field, rgba, width, height, settings.strength, settings.convention, settings.wrap);
      const image = ctx.createImageData(width, height);
      image.data.set(normals);
      ctx.putImageData(image, 0, 0);
      const normal = await png(canvas);
      let heightBlob: Blob | null = null;
      if (settings.exportHeight) {
        const gray = ctx.createImageData(width, height);
        for (let pixel = 0; pixel < field.length; pixel++) {
          const value = Math.round(Math.max(0, Math.min(1, field[pixel])) * 255);
          gray.data[pixel * 4] = gray.data[pixel * 4 + 1] = gray.data[pixel * 4 + 2] = value;
          gray.data[pixel * 4 + 3] = rgba[pixel * 4 + 3];
        }
        ctx.putImageData(gray, 0, 0);
        heightBlob = await png(canvas);
      }
      let name = baseName(file.name);
      for (let suffix = 2; names.has(name.toLowerCase()); suffix++) name = `${baseName(file.name)}_${suffix}`;
      names.add(name.toLowerCase());
      outputs.push({ name, normal, height: heightBlob, width, heightPx: height, warning: transparent ? null : opaqueWarning(settings) });
    } finally { bitmap.close(); canvas.width = canvas.height = 1; }
  }
  return { result: { outputs, convention: settings.convention } };
}, "The normal map could not be created. Try a smaller image.");
