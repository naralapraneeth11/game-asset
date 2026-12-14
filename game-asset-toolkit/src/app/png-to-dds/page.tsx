import { toolMetadata } from "@/lib/seo";
import { ToolPage } from "@/components/tool/ToolPage";
import DdsConverter from "@/tools/dds/DdsConverter";

export const metadata = toolMetadata("png-to-dds");

export default function Page() {
  return <ToolPage id="png-to-dds" width="wide"><DdsConverter key="png-to-dds" mode="to-dds" /></ToolPage>;
}
