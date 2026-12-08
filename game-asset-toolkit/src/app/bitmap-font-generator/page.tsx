import { toolMetadata } from "@/lib/seo";
import { ToolPage } from "@/components/tool/ToolPage";
import BitmapFont from "@/tools/bitmap-font/BitmapFont";

export const metadata = toolMetadata("bitmap-font-generator");

export default function Page() {
  return <ToolPage id="bitmap-font-generator" width="wide"><BitmapFont /></ToolPage>;
}
