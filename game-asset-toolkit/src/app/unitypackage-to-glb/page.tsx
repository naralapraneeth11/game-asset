import { toolMetadata } from "@/lib/seo";
import { ToolPage } from "@/components/tool/ToolPage";
import UnitypackageExtractor from "@/tools/unitypackage/UnitypackageExtractor";

export const metadata = toolMetadata("unitypackage-to-glb");

export default function Page() {
  return <ToolPage id="unitypackage-to-glb" width="wide"><UnitypackageExtractor key="unitypackage-to-glb" mode="glb" /></ToolPage>;
}
