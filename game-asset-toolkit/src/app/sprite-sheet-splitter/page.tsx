import { toolMetadata } from "@/lib/seo";
import { ToolPage } from "@/components/tool/ToolPage";
import SheetSplitter from "@/tools/sprite-utilities/SheetSplitter";

export const metadata = toolMetadata("sprite-sheet-splitter");

export default function Page() {
  return <ToolPage id="sprite-sheet-splitter" width="wide"><SheetSplitter /></ToolPage>;
}
