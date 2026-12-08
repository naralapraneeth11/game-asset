import { toolMetadata } from "@/lib/seo";
import { ToolPage } from "@/components/tool/ToolPage";
import TilesetExtruder from "@/tools/tileset-extruder/TilesetExtruder";

export const metadata = toolMetadata("tileset-extruder");

export default function Page() {
  return <ToolPage id="tileset-extruder" width="wide"><TilesetExtruder /></ToolPage>;
}
