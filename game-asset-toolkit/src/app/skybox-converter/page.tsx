import { toolMetadata } from "@/lib/seo";
import { ToolPage } from "@/components/tool/ToolPage";
import Skybox from "@/tools/skybox/Skybox";

export const metadata = toolMetadata("skybox-converter");

export default function Page() {
  return <ToolPage id="skybox-converter" width="wide"><Skybox /></ToolPage>;
}
