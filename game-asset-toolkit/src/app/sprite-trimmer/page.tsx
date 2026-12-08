import { toolMetadata } from "@/lib/seo";
import { ToolPage } from "@/components/tool/ToolPage";
import SpriteTrimmer from "@/tools/sprite-trimmer/SpriteTrimmer";

export const metadata = toolMetadata("sprite-trimmer");

export default function Page() {
  return <ToolPage id="sprite-trimmer" width="wide"><SpriteTrimmer /></ToolPage>;
}
