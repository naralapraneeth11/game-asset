import { toolMetadata } from "@/lib/seo";
import { ToolPage } from "@/components/tool/ToolPage";
import AnimationCombiner from "@/tools/animation-combiner/AnimationCombiner";

export const metadata = toolMetadata("animation-retargeter");

export default function Page() {
  return <ToolPage id="animation-retargeter" width="wide"><AnimationCombiner key="retarget" mode="retarget" /></ToolPage>;
}
