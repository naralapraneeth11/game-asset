import type { Faq as FaqItem } from "@/lib/seo-copy";

/** Questions and answers, always visible so readers and search engines see every answer. */
export function Faq({ id, title, items }: { id: string; title: string; items: readonly FaqItem[] }) {
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className="display text-[28px]">{title}</h2>
      <div className="mt-5 divide-y-2 divide-dashed divide-border overflow-hidden rounded-2xl border-2 border-line bg-surface-elevated">
        {items.map((item) => (
          <div key={item.q} className="px-5 py-5 sm:px-6">
            <h3 className="font-display text-[17px] font-bold tracking-[-0.01em]">{item.q}</h3>
            <p className="mt-1.5 text-[15px] leading-relaxed text-muted-foreground">{item.a}</p>
          </div>
        ))}
      </div>
    </section>
  );
}
