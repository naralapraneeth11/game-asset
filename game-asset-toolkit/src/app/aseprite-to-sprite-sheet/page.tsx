import { toolMetadata } from "@/lib/seo";
import { ToolPage } from "@/components/tool/ToolPage";
import AsepriteConverter from "@/tools/aseprite/AsepriteConverter";

export const metadata = toolMetadata("aseprite-to-sprite-sheet");

export default function Page() {
  return <ToolPage id="aseprite-to-sprite-sheet" width="wide"><AsepriteConverter key="aseprite-to-sprite-sheet" mode="sheet" /></ToolPage>;
}
