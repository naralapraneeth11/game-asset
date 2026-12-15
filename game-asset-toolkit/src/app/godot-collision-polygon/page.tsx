import { toolMetadata } from "@/lib/seo";
import { ToolPage } from "@/components/tool/ToolPage";
import CollisionShapes from "@/tools/collision/CollisionShapes";

export const metadata = toolMetadata("godot-collision-polygon");

export default function Page() {
  return <ToolPage id="godot-collision-polygon" width="wide"><CollisionShapes key="godot-collision-polygon" mode="godot" /></ToolPage>;
}
