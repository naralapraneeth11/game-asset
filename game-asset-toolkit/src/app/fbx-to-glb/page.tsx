import { toolMetadata } from "@/lib/seo";
import { ToolPage } from "@/components/tool/ToolPage";
import ModelConverter from "@/tools/3d-converter/ModelConverter";

export const metadata = toolMetadata("fbx-to-glb");

export default function Page() {
  return <ToolPage id="fbx-to-glb" width="wide"><ModelConverter key="fbx-to-glb" task="fbx-to-glb" /></ToolPage>;
}
