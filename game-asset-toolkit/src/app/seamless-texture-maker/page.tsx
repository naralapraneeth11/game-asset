import { toolMetadata } from "@/lib/seo";
import { ToolPage } from "@/components/tool/ToolPage";
import SeamlessTexture from "@/tools/seamless-texture/SeamlessTexture";

export const metadata = toolMetadata("seamless-texture-maker");

export default function Page() {
  return <ToolPage id="seamless-texture-maker" width="wide"><SeamlessTexture /></ToolPage>;
}
