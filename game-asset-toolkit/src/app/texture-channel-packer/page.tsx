import { toolMetadata } from "@/lib/seo";
import { ToolPage } from "@/components/tool/ToolPage";
import ChannelPacker from "@/tools/channel-packer/ChannelPacker";

export const metadata = toolMetadata("texture-channel-packer");

export default function Page() {
  return <ToolPage id="texture-channel-packer" width="wide"><ChannelPacker key="texture-channel-packer" mode="auto" /></ToolPage>;
}
