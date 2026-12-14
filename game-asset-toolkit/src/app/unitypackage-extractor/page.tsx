import { toolMetadata } from "@/lib/seo";
import { ToolPage } from "@/components/tool/ToolPage";
import UnitypackageExtractor from "@/tools/unitypackage/UnitypackageExtractor";

export const metadata = toolMetadata("unitypackage-extractor");

export default function Page() {
  return <ToolPage id="unitypackage-extractor" width="wide"><UnitypackageExtractor key="unitypackage-extractor" mode="auto" /></ToolPage>;
}
