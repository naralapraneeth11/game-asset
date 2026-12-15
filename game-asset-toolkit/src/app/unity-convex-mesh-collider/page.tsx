import { toolMetadata } from "@/lib/seo";
import { ToolPage } from "@/components/tool/ToolPage";
import ConvexHulls from "@/tools/convex-hull/ConvexHulls";

export const metadata = toolMetadata("unity-convex-mesh-collider");

export default function Page() {
  return <ToolPage id="unity-convex-mesh-collider" width="wide"><ConvexHulls key="unity-convex-mesh-collider" mode="unity" /></ToolPage>;
}
