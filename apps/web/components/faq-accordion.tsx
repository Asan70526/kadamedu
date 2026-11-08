import { Plus } from 'lucide-react';
import type { FaqItem } from '@/lib/types';

export function FaqAccordion({ items }: { items: FaqItem[] }) {
  return (
    <div className="grid gap-3">
      {items.map((item) => (
        <details
          key={item.id}
          className="group rounded-2xl border border-ink-200 bg-card px-5 py-1 shadow-sm transition open:border-brand-200 open:shadow-soft"
        >
          <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-4 text-left text-[0.95rem] font-bold text-ink-900 [&::-webkit-details-marker]:hidden">
            <span>{item.question}</span>
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ink-50 text-ink-500 transition group-open:bg-brand-50 group-open:text-brand-700">
              <Plus className="h-4 w-4 transition duration-300 group-open:rotate-45" aria-hidden />
            </span>
          </summary>
          <div className="pb-5 pr-10 text-sm leading-relaxed text-ink-500">{item.answer}</div>
        </details>
      ))}
    </div>
  );
}
