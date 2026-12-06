import { ImageResponse } from "next/og";
import { BRAND, LogoGlyph } from "@/components/shell/Logo";

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

/** Home-screen icon. iOS rounds the corners itself, so the tile is square. */
export default function AppleIcon() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", background: BRAND.carrot }}>
        <svg width="150" height="150" viewBox="3 2 26 26">
          {LogoGlyph({})}
        </svg>
      </div>
    ),
    size,
  );
}
