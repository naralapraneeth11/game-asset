import { toolMetadata } from "@/lib/seo";
import { ToolPage } from "@/components/tool/ToolPage";
import CollisionShapes from "@/tools/collision/CollisionShapes";

export const metadata = toolMetadata("collision-shape-generator");

export default function Page() {
  return <ToolPage id="collision-shape-generator" width="wide"><CollisionShapes key="collision-shape-generator" mode="auto" /></ToolPage>;
}
