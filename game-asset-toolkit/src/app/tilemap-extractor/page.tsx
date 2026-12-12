import { toolMetadata } from "@/lib/seo";
import { ToolPage } from "@/components/tool/ToolPage";
import Tilemap from "@/tools/tilemap/Tilemap";

export const metadata = toolMetadata("tilemap-extractor");

export default function Page() {
  return <ToolPage id="tilemap-extractor" width="wide"><Tilemap /></ToolPage>;
}
