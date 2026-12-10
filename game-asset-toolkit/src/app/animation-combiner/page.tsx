import { toolMetadata } from "@/lib/seo";
import { ToolPage } from "@/components/tool/ToolPage";
import AnimationCombiner from "@/tools/animation-combiner/AnimationCombiner";

export const metadata = toolMetadata("animation-combiner");

export default function Page() {
  return <ToolPage id="animation-combiner" width="wide"><AnimationCombiner /></ToolPage>;
}
