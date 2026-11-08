import Link from 'next/link';
import { ArrowRight } from 'lucide-react';

interface EmptyStateProps {
  icon: React.ReactNode;
  title: string;
  text: string;
  actionHref?: string;
  actionLabel?: string;
}

export function EmptyState({ icon, title, text, actionHref, actionLabel }: EmptyStateProps) {
  return (
    <div className="rounded-3xl border border-dashed border-ink-300 bg-ink-50/60 px-6 py-14 text-center">
      <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-brand-100 bg-card text-brand-600 shadow-sm">
        {icon}
      </span>
      <h3 className="mt-6 text-xl font-extrabold text-ink-900">{title}</h3>
      <p className="mx-auto mt-3 max-w-xl text-sm leading-relaxed text-ink-500">{text}</p>
      {actionHref && actionLabel ? (
        <Link
          href={actionHref}
          className="group mt-7 inline-flex items-center gap-2 rounded-full bg-brand-600 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-brand-700"
        >
          {actionLabel}
          <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" aria-hidden />
        </Link>
      ) : null}
    </div>
  );
}
