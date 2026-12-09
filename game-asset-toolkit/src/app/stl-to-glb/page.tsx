import { toolMetadata } from "@/lib/seo";
import { ToolPage } from "@/components/tool/ToolPage";
import ModelConverter from "@/tools/3d-converter/ModelConverter";

export const metadata = toolMetadata("stl-to-glb");

export default function Page() {
  return <ToolPage id="stl-to-glb" width="wide"><ModelConverter key="stl-to-glb" task="stl-to-glb" /></ToolPage>;
}
