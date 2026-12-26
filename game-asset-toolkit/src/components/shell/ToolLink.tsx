import Link from "next/link";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import type { Tool } from "@/lib/tools";

type Linkable = Pick<Tool, "href" | "isolated" | "ownDocument">;
type Props = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & { tool: Linkable; children: ReactNode };

/**
 * Link to a tool page. Some tools need response headers of their own: COOP/COEP
 * for the video pages, a Content-Security-Policy for Mocap Studio. Headers only
 * arrive with a full document load, so those get a plain anchor instead of
 * client-side navigation.
 */
export function ToolLink({ tool, children, ...props }: Props) {
  if (tool.isolated || tool.ownDocument) return <a href={tool.href} {...props}>{children}</a>;
  return <Link href={tool.href} {...props}>{children}</Link>;
}

/** Navigate programmatically with the same rule as ToolLink. */
export function navigateToTool(tool: Linkable, push: (href: string) => void) {
  if (tool.isolated || tool.ownDocument) window.location.assign(tool.href);
  else push(tool.href);
}
