import type { ReactNode } from "react";
import { Breadcrumb } from "./Breadcrumb";

/** Layout for plain text pages: About, Privacy, Licenses. */
export function ContentPage({ title, path, intro, children }: { title: string; path: string; intro?: string; children: ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-3xl px-4 pt-6 sm:px-6 sm:pt-8">
      <Breadcrumb items={[{ name: "Home", href: "/" }, { name: title, href: path }]} />
      <h1 className="display mt-5 text-[36px] sm:text-[48px]">{title}</h1>
      {intro && <p className="mt-3 text-pretty text-[17px] leading-relaxed text-muted-foreground">{intro}</p>}
      <div className="mt-10 space-y-10 text-[15px] leading-relaxed [&_a]:underline [&_a]:underline-offset-4 hover:[&_a]:text-foreground [&_h2]:font-display [&_h2]:text-[22px] [&_h2]:font-extrabold [&_h2]:tracking-[-0.02em] [&_li]:text-muted-foreground [&_p]:text-muted-foreground [&_section>*+*]:mt-3 [&_ul]:list-disc [&_ul]:space-y-1.5 [&_ul]:pl-5">
        {children}
      </div>
    </div>
  );
}
