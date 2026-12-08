import { toolMetadata } from "@/lib/seo";
import { ToolPage } from "@/components/tool/ToolPage";
import AudioTrimmer from "@/tools/audio-trimmer/AudioTrimmer";

export const metadata = toolMetadata("audio-trimmer");

export default function Page() {
  return <ToolPage id="audio-trimmer" width="wide"><AudioTrimmer /></ToolPage>;
}
