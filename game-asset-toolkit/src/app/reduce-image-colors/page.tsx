import { toolMetadata } from "@/lib/seo";
import { ToolPage } from "@/components/tool/ToolPage";
import PaletteReducer from "@/tools/palette-reducer/PaletteReducer";

export const metadata = toolMetadata("reduce-image-colors");

export default function Page() {
  return <ToolPage id="reduce-image-colors" width="wide"><PaletteReducer /></ToolPage>;
}
