import { toolMetadata } from "@/lib/seo";
import { ToolPage } from "@/components/tool/ToolPage";
import UnitypackageExtractor from "@/tools/unitypackage/UnitypackageExtractor";

export const metadata = toolMetadata("unitypackage-to-fbx");

export default function Page() {
  return <ToolPage id="unitypackage-to-fbx" width="wide"><UnitypackageExtractor key="unitypackage-to-fbx" mode="models" /></ToolPage>;
}
