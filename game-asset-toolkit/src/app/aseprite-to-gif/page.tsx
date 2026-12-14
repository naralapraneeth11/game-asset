import { toolMetadata } from "@/lib/seo";
import { ToolPage } from "@/components/tool/ToolPage";
import AsepriteConverter from "@/tools/aseprite/AsepriteConverter";

export const metadata = toolMetadata("aseprite-to-gif");

export default function Page() {
  return <ToolPage id="aseprite-to-gif" width="wide"><AsepriteConverter key="aseprite-to-gif" mode="gif" /></ToolPage>;
}
