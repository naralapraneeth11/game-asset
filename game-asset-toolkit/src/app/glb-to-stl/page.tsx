import { toolMetadata } from "@/lib/seo";
import { ToolPage } from "@/components/tool/ToolPage";
import ModelConverter from "@/tools/3d-converter/ModelConverter";

export const metadata = toolMetadata("glb-to-stl");

export default function Page() {
  return <ToolPage id="glb-to-stl" width="wide"><ModelConverter key="glb-to-stl" task="glb-to-stl" /></ToolPage>;
}
