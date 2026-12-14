import { toolMetadata } from "@/lib/seo";
import { ToolPage } from "@/components/tool/ToolPage";
import DdsConverter from "@/tools/dds/DdsConverter";

export const metadata = toolMetadata("dds-to-png");

export default function Page() {
  return <ToolPage id="dds-to-png" width="wide"><DdsConverter key="dds-to-png" mode="from-dds" /></ToolPage>;
}
