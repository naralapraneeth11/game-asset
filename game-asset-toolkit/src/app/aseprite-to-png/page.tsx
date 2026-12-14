import { toolMetadata } from "@/lib/seo";
import { ToolPage } from "@/components/tool/ToolPage";
import AsepriteConverter from "@/tools/aseprite/AsepriteConverter";

export const metadata = toolMetadata("aseprite-to-png");

export default function Page() {
  return <ToolPage id="aseprite-to-png" width="wide"><AsepriteConverter key="aseprite-to-png" mode="png" /></ToolPage>;
}
