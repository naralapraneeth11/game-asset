import path from "node:path";
import type { NextConfig } from "next";
import { withVideoEditor } from "./src/tools/video-editor/config/next";
import { LEGACY_REDIRECTS, VIDEO_ROUTES } from "./src/lib/routes";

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
    return config;
  },
};

export default withVideoEditor(nextConfig, VIDEO_ROUTES);
