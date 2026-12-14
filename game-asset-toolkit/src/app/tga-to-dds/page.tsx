import { toolMetadata } from "@/lib/seo";
import { ToolPage } from "@/components/tool/ToolPage";
import DdsConverter from "@/tools/dds/DdsConverter";

export const metadata = toolMetadata("tga-to-dds");

export default function Page() {
  return <ToolPage id="tga-to-dds" width="wide"><DdsConverter key="tga-to-dds" mode="to-dds" /></ToolPage>;
}
