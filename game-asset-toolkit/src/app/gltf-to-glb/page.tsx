import { toolMetadata } from "@/lib/seo";
import { ToolPage } from "@/components/tool/ToolPage";
import ModelConverter from "@/tools/3d-converter/ModelConverter";

export const metadata = toolMetadata("gltf-to-glb");

export default function Page() {
  return <ToolPage id="gltf-to-glb" width="wide"><ModelConverter key="gltf-to-glb" task="gltf-to-glb" /></ToolPage>;
}
