import { toolMetadata } from "@/lib/seo";
import { ToolPage } from "@/components/tool/ToolPage";
import UnitypackageExtractor from "@/tools/unitypackage/UnitypackageExtractor";

export const metadata = toolMetadata("unitypackage-to-zip");

export default function Page() {
  return <ToolPage id="unitypackage-to-zip" width="wide"><UnitypackageExtractor key="unitypackage-to-zip" mode="zip" /></ToolPage>;
}
