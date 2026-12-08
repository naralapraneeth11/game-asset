import { toolMetadata } from "@/lib/seo";
import { ToolPage } from "@/components/tool/ToolPage";
import SfxGenerator from "@/tools/sfx-generator/SfxGenerator";

export const metadata = toolMetadata("sound-effect-generator");

export default function Page() {
  return <ToolPage id="sound-effect-generator" width="wide"><SfxGenerator /></ToolPage>;
}
