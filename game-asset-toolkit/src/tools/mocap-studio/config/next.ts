import type { NextConfig } from "next";

/**
 * Headers for Mocap Studio.
 *
 * MediaPipe posts usage metrics to Google (odml.pa.googleapis.com) from the page that runs it, and
 * has no switch for it. The Content-Security-Policy below refuses every connection to another
 * host, which is what keeps "nothing leaves this device" true. It arrives with the document, so
 * links to the page must be full page loads: see `ownDocument` in src/lib/tools.ts.
 */
export function withMocapStudio(config: NextConfig, page: string): NextConfig {
  const originalHeaders = config.headers;
  const dev = process.env.NODE_ENV === "development" ? " ws:" : "";
  const forever = [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }];
  return {
    ...config,
    async headers() {
      const previous = originalHeaders ? await originalHeaders.call(config) : [];
      return [
        ...previous,
        { source: page, headers: [
          { key: "Content-Security-Policy", value: `connect-src 'self' blob: data:${dev}` },
          { key: "Permissions-Policy", value: "camera=(self), microphone=()" },
        ] },
        // Named by content hash or package version, so they can never go stale.
        { source: "/tools/mocap-studio/models/:path*", headers: forever },
        { source: "/tools/mocap-studio/vendor/:path*", headers: forever },
      ];
    },
  };
}
