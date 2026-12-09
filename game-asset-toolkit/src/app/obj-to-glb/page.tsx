import { toolMetadata } from "@/lib/seo";
import { ToolPage } from "@/components/tool/ToolPage";
import ModelConverter from "@/tools/3d-converter/ModelConverter";

export const metadata = toolMetadata("obj-to-glb");

export default function Page() {
  return <ToolPage id="obj-to-glb" width="wide"><ModelConverter key="obj-to-glb" task="obj-to-glb" /></ToolPage>;
}
