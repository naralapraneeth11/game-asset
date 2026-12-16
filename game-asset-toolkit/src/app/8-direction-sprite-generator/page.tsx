import { toolMetadata } from "@/lib/seo";
import { ToolPage } from "@/components/tool/ToolPage";
import PixelRotator from "@/tools/pixel-rotator/PixelRotator";

export const metadata = toolMetadata("8-direction-sprite-generator");

export default function Page() {
  return <ToolPage id="8-direction-sprite-generator" width="wide"><PixelRotator key="8-direction-sprite-generator" mode="sheet" /></ToolPage>;
}
