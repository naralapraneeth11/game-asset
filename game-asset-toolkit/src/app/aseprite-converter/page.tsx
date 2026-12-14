import { toolMetadata } from "@/lib/seo";
import { ToolPage } from "@/components/tool/ToolPage";
import AsepriteConverter from "@/tools/aseprite/AsepriteConverter";

export const metadata = toolMetadata("aseprite-converter");

export default function Page() {
  return <ToolPage id="aseprite-converter" width="wide"><AsepriteConverter key="aseprite-converter" mode="auto" /></ToolPage>;
}
