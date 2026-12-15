import { toolMetadata } from "@/lib/seo";
import { ToolPage } from "@/components/tool/ToolPage";
import ChannelPacker from "@/tools/channel-packer/ChannelPacker";

export const metadata = toolMetadata("orm-texture-packer");

export default function Page() {
  return <ToolPage id="orm-texture-packer" width="wide"><ChannelPacker key="orm-texture-packer" mode="orm" /></ToolPage>;
}
