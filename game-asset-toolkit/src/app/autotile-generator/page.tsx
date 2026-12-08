import { toolMetadata } from "@/lib/seo";
import { ToolPage } from "@/components/tool/ToolPage";
import AutotileGenerator from "@/tools/autotile/AutotileGenerator";

export const metadata = toolMetadata("autotile-generator");

export default function Page() {
  return <ToolPage id="autotile-generator" width="wide"><AutotileGenerator /></ToolPage>;
}
