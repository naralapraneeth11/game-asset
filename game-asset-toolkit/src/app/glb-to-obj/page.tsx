import { toolMetadata } from "@/lib/seo";
import { ToolPage } from "@/components/tool/ToolPage";
import ModelConverter from "@/tools/3d-converter/ModelConverter";

export const metadata = toolMetadata("glb-to-obj");

export default function Page() {
  return <ToolPage id="glb-to-obj" width="wide"><ModelConverter key="glb-to-obj" task="glb-to-obj" /></ToolPage>;
}
