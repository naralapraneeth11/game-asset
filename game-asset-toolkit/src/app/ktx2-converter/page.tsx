import { toolMetadata } from "@/lib/seo";
import { ToolPage } from "@/components/tool/ToolPage";
import Ktx2 from "@/tools/ktx2/Ktx2";

export const metadata = toolMetadata("ktx2-converter");

export default function Page() {
  return <ToolPage id="ktx2-converter" width="wide"><Ktx2 /></ToolPage>;
}
