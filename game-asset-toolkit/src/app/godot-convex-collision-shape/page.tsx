import { toolMetadata } from "@/lib/seo";
import { ToolPage } from "@/components/tool/ToolPage";
import ConvexHulls from "@/tools/convex-hull/ConvexHulls";

export const metadata = toolMetadata("godot-convex-collision-shape");

export default function Page() {
  return <ToolPage id="godot-convex-collision-shape" width="wide"><ConvexHulls key="godot-convex-collision-shape" mode="godot" /></ToolPage>;
}
