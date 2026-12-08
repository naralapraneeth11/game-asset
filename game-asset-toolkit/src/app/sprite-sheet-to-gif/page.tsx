import { toolMetadata } from "@/lib/seo";
import { ToolPage } from "@/components/tool/ToolPage";
import SpriteAnimator from "@/tools/sprite-animator/SpriteAnimator";

export const metadata = toolMetadata("sprite-sheet-to-gif");

export default function Page() {
  return <ToolPage id="sprite-sheet-to-gif" width="wide"><SpriteAnimator /></ToolPage>;
}
