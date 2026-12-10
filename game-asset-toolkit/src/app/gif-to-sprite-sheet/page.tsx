import { toolMetadata } from "@/lib/seo";
import { ToolPage } from "@/components/tool/ToolPage";
import GifToSheet from "@/tools/sprite-utilities/GifToSheet";

export const metadata = toolMetadata("gif-to-sprite-sheet");

export default function Page() {
  return <ToolPage id="gif-to-sprite-sheet" width="wide"><GifToSheet /></ToolPage>;
}
