import { toolMetadata } from "@/lib/seo";
import { ToolPage } from "@/components/tool/ToolPage";
import DdsConverter from "@/tools/dds/DdsConverter";

export const metadata = toolMetadata("dds-converter");

export default function Page() {
  return <ToolPage id="dds-converter" width="wide"><DdsConverter key="dds-converter" mode="auto" /></ToolPage>;
}
