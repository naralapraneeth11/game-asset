import { toolMetadata } from "@/lib/seo";
import { ToolPage } from "@/components/tool/ToolPage";
import ModelConverter from "@/tools/3d-converter/ModelConverter";

export const metadata = toolMetadata("glb-to-usdz");

export default function Page() {
  return <ToolPage id="glb-to-usdz" width="wide"><ModelConverter key="glb-to-usdz" task="glb-to-usdz" /></ToolPage>;
}
