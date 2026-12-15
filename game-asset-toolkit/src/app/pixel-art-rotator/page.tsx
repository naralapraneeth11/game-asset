import { toolMetadata } from "@/lib/seo";
import { ToolPage } from "@/components/tool/ToolPage";
import PixelRotator from "@/tools/pixel-rotator/PixelRotator";

export const metadata = toolMetadata("pixel-art-rotator");

export default function Page() {
  return <ToolPage id="pixel-art-rotator" width="wide"><PixelRotator key="pixel-art-rotator" mode="single" /></ToolPage>;
}
