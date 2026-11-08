import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import type { Dictionary } from '@/lib/i18n';

interface SectionHeadingProps {
  eyebrow?: string;
  title: string;
  subtitle?: string;
  href?: string;
  linkLabel?: string;
  align?: 'left' | 'center';
  dict?: Dictionary;
  className?: string;
}

export function SectionHeading({
  eyebrow,
  title,
  subtitle,
  href,
  linkLabel,
  align = 'left',
  className = '',
}: SectionHeadingProps) {
  const centered = align === 'center';

  return (
    <div
      className={`flex flex-col gap-5 ${
        centered ? 'items-center text-center' : 'md:flex-row md:items-end md:justify-between'
      } ${className}`}
    >
      <div className={centered ? 'max-w-2xl' : 'max-w-2xl'}>
        {eyebrow ? <span className="eyebrow">{eyebrow}</span> : null}
        <h2 className="mt-4 text-3xl font-extrabold leading-[1.12] text-ink-900 sm:text-4xl">
          {title}
        </h2>
        {subtitle ? <p className="mt-4 text-base leading-relaxed text-ink-500">{subtitle}</p> : null}
      </div>
      {href && linkLabel ? (
        <Link
          href={href}
          className="group inline-flex shrink-0 items-center gap-2 rounded-full border border-ink-200 bg-card px-5 py-2.5 text-sm font-bold text-ink-800 transition hover:border-brand-200 hover:bg-brand-50 hover:text-brand-700"
        >
          {linkLabel}
          <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" aria-hidden />
        </Link>
      ) : null}
    </div>
  );
}
