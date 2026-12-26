import { toolMetadata } from "@/lib/seo";
import { ToolPage } from "@/components/tool/ToolPage";
import MocapStudio from "@/tools/mocap-studio/MocapStudio";

export const metadata = toolMetadata("mocap-studio");

export default function Page() {
  return <ToolPage id="mocap-studio" width="wide" studio><MocapStudio /></ToolPage>;
}
