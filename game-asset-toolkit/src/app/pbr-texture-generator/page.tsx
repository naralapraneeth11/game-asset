import { toolMetadata } from "@/lib/seo";
import { ToolPage } from "@/components/tool/ToolPage";
import PbrTexture from "@/tools/pbr-texture/PbrTexture";

export const metadata = toolMetadata("pbr-texture-generator");

export default function Page() {
  return <ToolPage id="pbr-texture-generator" width="wide"><PbrTexture /></ToolPage>;
}
