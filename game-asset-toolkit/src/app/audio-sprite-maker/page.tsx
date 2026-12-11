import { toolMetadata } from "@/lib/seo";
import { ToolPage } from "@/components/tool/ToolPage";
import AudioSprite from "@/tools/audio-sprite/AudioSprite";

export const metadata = toolMetadata("audio-sprite-maker");

export default function Page() {
  return <ToolPage id="audio-sprite-maker" width="wide"><AudioSprite /></ToolPage>;
}
