import { toolMetadata } from "@/lib/seo";
import { ToolPage } from "@/components/tool/ToolPage";
import PixelArtConverter from "@/tools/image-to-pixel-art/PixelArtConverter";

export const metadata = toolMetadata("image-to-pixel-art");

export default function Page() {
  return <ToolPage id="image-to-pixel-art" width="wide"><PixelArtConverter /></ToolPage>;
}
