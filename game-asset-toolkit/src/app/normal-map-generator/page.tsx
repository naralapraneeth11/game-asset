import { toolMetadata } from "@/lib/seo";
import { ToolPage } from "@/components/tool/ToolPage";
import NormalMap from "@/tools/normal-map/NormalMap";

export const metadata = toolMetadata("normal-map-generator");

export default function Page() {
  return <ToolPage id="normal-map-generator" width="wide"><NormalMap /></ToolPage>;
}
