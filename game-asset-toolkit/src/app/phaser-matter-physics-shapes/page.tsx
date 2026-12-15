import { toolMetadata } from "@/lib/seo";
import { ToolPage } from "@/components/tool/ToolPage";
import CollisionShapes from "@/tools/collision/CollisionShapes";

export const metadata = toolMetadata("phaser-matter-physics-shapes");

export default function Page() {
  return <ToolPage id="phaser-matter-physics-shapes" width="wide"><CollisionShapes key="phaser-matter-physics-shapes" mode="phaser" /></ToolPage>;
}
