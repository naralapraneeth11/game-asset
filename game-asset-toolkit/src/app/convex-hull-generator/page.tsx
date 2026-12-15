import { toolMetadata } from "@/lib/seo";
import { ToolPage } from "@/components/tool/ToolPage";
import ConvexHulls from "@/tools/convex-hull/ConvexHulls";

export const metadata = toolMetadata("convex-hull-generator");

export default function Page() {
  return <ToolPage id="convex-hull-generator" width="wide"><ConvexHulls key="convex-hull-generator" mode="auto" /></ToolPage>;
}
