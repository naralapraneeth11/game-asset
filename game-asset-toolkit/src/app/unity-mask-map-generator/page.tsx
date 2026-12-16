import { toolMetadata } from "@/lib/seo";
import { ToolPage } from "@/components/tool/ToolPage";
import ChannelPacker from "@/tools/channel-packer/ChannelPacker";

export const metadata = toolMetadata("unity-mask-map-generator");

export default function Page() {
  return <ToolPage id="unity-mask-map-generator" width="wide"><ChannelPacker key="unity-mask-map-generator" mode="mask-map" /></ToolPage>;
}
