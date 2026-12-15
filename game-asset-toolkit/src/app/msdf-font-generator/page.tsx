import { toolMetadata } from "@/lib/seo";
import { ToolPage } from "@/components/tool/ToolPage";
import BitmapFont from "@/tools/bitmap-font/BitmapFont";

export const metadata = toolMetadata("msdf-font-generator");

export default function Page() {
  return <ToolPage id="msdf-font-generator" width="wide"><BitmapFont key="msdf-font-generator" mode="msdf" /></ToolPage>;
}
