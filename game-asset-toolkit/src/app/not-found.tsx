import Link from "next/link";
import { popularTools } from "@/lib/tools";
import { Bunny } from "@/components/brand/Bunny";
import { ToolCard } from "@/components/tool/ToolCard";
import { buttonClass } from "@/components/tool/buttons";

export default function NotFound() {
  return (
    <div className="mx-auto w-full max-w-[1000px] px-4 pt-14 text-center sm:px-6">
      <div className="relative mx-auto w-fit">
        <span aria-hidden className="display absolute -left-10 top-6 -rotate-12 text-[34px] text-muted-foreground">?</span>
        <span aria-hidden className="display absolute -right-8 top-0 rotate-12 text-[26px] text-muted-foreground">?</span>
        <Bunny size={220} mood="lost" bounce="var(--pop-lavender)" title="A lost bunny" />
      </div>
      <span className="sticker mt-6 bg-pop-butter">Error 404</span>
      <h1 className="display mt-4 text-balance text-[40px] sm:text-[56px]">This burrow is empty</h1>
      <p className="mx-auto mt-4 max-w-md text-pretty text-muted-foreground">
        The page may have moved, or it is a tool that is not ready yet. Press / to search every tool, or hop to one of these.
      </p>
      <Link href="/" className={buttonClass("primary", "lg", "mt-8")}>Back to the warren</Link>
      <div className="mt-16 grid gap-4 text-left sm:grid-cols-2 lg:grid-cols-3">
        {popularTools.map((tool) => <ToolCard key={tool.id} tool={tool} />)}
      </div>
    </div>
  );
}
