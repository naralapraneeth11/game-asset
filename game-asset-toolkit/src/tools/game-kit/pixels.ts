/**
 * Exact RGBA from image files, for tools that write GPU textures. Runs in
 * workers. A 2D canvas stores premultiplied alpha, which loses the color under
 * fully transparent pixels (and mipmaps then bleed dark edges), so a WebGL 2
 * texture is read back instead when the browser has one.
 */

export interface Raster { width: number; height: number; data: Uint8Array }

let gl: WebGL2RenderingContext | null | undefined;

export function readPixels(bitmap: ImageBitmap): Uint8Array {
  const { width, height } = bitmap;
  if (gl === undefined || gl?.isContextLost()) {
    try { gl = new OffscreenCanvas(1, 1).getContext("webgl2") as WebGL2RenderingContext | null; } catch { gl = null; }
  }
  if (gl && Math.max(width, height) <= gl.getParameter(gl.MAX_TEXTURE_SIZE)) {
    const texture = gl.createTexture(), framebuffer = gl.createFramebuffer();
    try {
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE) {
        const data = new Uint8Array(width * height * 4);
        gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, data);
        if (gl.getError() === gl.NO_ERROR) return data;
      }
    } finally {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.deleteFramebuffer(framebuffer);
      gl.deleteTexture(texture);
    }
  }
  const context = new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: true })!;
  context.drawImage(bitmap, 0, 0);
  return new Uint8Array(context.getImageData(0, 0, width, height).data.buffer);
}

/** Decodes an image at the size `fit` picks from its own size. */
export async function decodeExact(source: Blob | ImageBitmap, fit: (width: number, height: number) => { width: number; height: number }): Promise<{ raster: Raster; sourceWidth: number; sourceHeight: number }> {
  let bitmap = source instanceof Blob ? await createImageBitmap(source, { premultiplyAlpha: "none", colorSpaceConversion: "none" }) : source;
  const sourceWidth = bitmap.width, sourceHeight = bitmap.height;
  try {
    if (sourceWidth * sourceHeight > 64 * 1024 * 1024) throw new Error(`The image is ${sourceWidth} × ${sourceHeight}; keep textures under 8192 × 8192.`);
    const { width, height } = fit(sourceWidth, sourceHeight);
    if (width !== sourceWidth || height !== sourceHeight) {
      const resized = await createImageBitmap(bitmap, { resizeWidth: width, resizeHeight: height, resizeQuality: "high", premultiplyAlpha: "none", colorSpaceConversion: "none" });
      bitmap.close();
      bitmap = resized;
    }
    return { raster: { width, height, data: readPixels(bitmap) }, sourceWidth, sourceHeight };
  } finally { bitmap.close(); }
}

export function flipRows({ width, height, data }: Raster): Raster {
  const out = new Uint8Array(data.length), row = width * 4;
  for (let y = 0; y < height; y++) out.set(data.subarray(y * row, (y + 1) * row), (height - 1 - y) * row);
  return { width, height, data: out };
}

export const rasterToBitmap = ({ width, height, data }: Raster) => createImageBitmap(new ImageData(new Uint8ClampedArray(data), width, height));
