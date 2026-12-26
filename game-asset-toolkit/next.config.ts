import path from "node:path";
import type { NextConfig } from "next";
import { withMocapStudio } from "./src/tools/mocap-studio/config/next";
import { withVideoEditor } from "./src/tools/video-editor/config/next";
import { LEGACY_REDIRECTS, MOCAP_ROUTE, VIDEO_ROUTES } from "./src/lib/routes";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  async redirects() {
    return LEGACY_REDIRECTS.map((redirect) => ({ ...redirect, permanent: true }));
  },
  webpack(config, { webpack }) {
    // glTF-Transform's NodeIO imports node:fs and node:path lazily. The 3D
    // converter only uses WebIO, but webpack still has to resolve the imports,
    // including in the worker it bundles during the server build.
    const stub = path.join(process.cwd(), "src/tools/3d-converter/node-stub.js");
    config.plugins.push(new webpack.NormalModuleReplacementPlugin(/^node:(fs|path)$/, (resource: { context?: string; request: string }) => {
      if (/[\\/]@gltf-transform[\\/]/.test(resource.context ?? "")) resource.request = stub;
    }));
    // The Basis Universal encoder's Emscripten glue imports Node's "module" on a
    // path only Node takes; the KTX2 converter's worker runs it in the browser.
    config.plugins.push(new webpack.NormalModuleReplacementPlugin(/^module$/, (resource: { context?: string; request: string }) => {
      if (/[\\/]ktx2-encoder[\\/]/.test(resource.context ?? "")) resource.request = stub;
    }));
    // Its package picks the Node build for the server compile, which also bundles
    // the worker; the worker always runs in a browser, so use the web build.
    config.resolve.alias = { ...config.resolve.alias, "ktx2-encoder$": path.join(process.cwd(), "node_modules/ktx2-encoder/dist/web/index.js") };
    // Several workers share chunks (glTF-Transform, the KTX2 and DDS code). Per-runtime
    // export analysis made webpack skip a module in one worker while another
    // worker's chunk list lacked it, so the KTX2 worker failed to start. Analysing
    // exports across all runtimes together avoids those runtime-specific gaps.
    if (config.optimization) config.optimization.usedExports = "global";
    return config;
  },
};

export default withMocapStudio(withVideoEditor(nextConfig, VIDEO_ROUTES), MOCAP_ROUTE);
