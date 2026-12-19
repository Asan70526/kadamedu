import Link from 'next/link';
import { ArrowRight, CalendarDays, Clock3, Users } from 'lucide-react';
import { localizeProgram } from '@/lib/content-i18n';
import type { Dictionary, Locale } from '@/lib/i18n';
import { tuitionNote } from '@/lib/tuition';
import type { Program } from '@/lib/types';

interface ProgramCardProps {
  program: Program;
  locale: Locale;
  dict: Dictionary;
  courseTitle?: string;
  courseSlug?: string;
}

export function ProgramCard({ program, locale, dict, courseTitle, courseSlug }: ProgramCardProps) {
  const localized = localizeProgram(program, locale, courseSlug);
  const details = [
    localized.format ? { icon: Users, label: dict.programs.format, value: localized.format } : null,
    localized.durationMonths
      ? {
          icon: CalendarDays,
          label: dict.programs.duration,
          value: `${localized.durationMonths} ${dict.programs.months}`,
        }
      : null,
    localized.lessonsPerWeek
      ? {
          icon: Clock3,
          label: dict.programs.lessons,
          value: String(localized.lessonsPerWeek),
        }
      : null,
  ].filter((item): item is NonNullable<typeof item> => Boolean(item));

  return (
    <article className="flex h-full flex-col rounded-3xl border border-ink-200 bg-card p-6 shadow-sm transition hover:border-brand-200 hover:shadow-soft">
      {courseTitle ? (
        <span className="text-[0.68rem] font-bold uppercase tracking-[0.14em] text-brand-600">
          {courseTitle}
        </span>
      ) : null}
      <h3 className="mt-2 text-lg font-extrabold leading-snug text-ink-900">{localized.title}</h3>
      <p className="mt-2 text-sm leading-relaxed text-ink-500">{localized.description}</p>

      {details.length > 0 ? (
        <dl className="mt-5 grid gap-2.5 border-t border-ink-100 pt-5 text-sm">
          {details.map((item) => (
            <div key={item.label} className="flex items-center justify-between gap-3">
              <dt className="flex items-center gap-2 text-ink-500">
                <item.icon className="h-4 w-4 text-brand-500" aria-hidden />
                {item.label}
              </dt>
              <dd className="text-right font-semibold text-ink-800">{item.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      <div className="mt-auto flex items-center justify-between gap-3 pt-6">
        <div className="text-sm">
          <span className="block text-[0.7rem] font-semibold uppercase tracking-wide text-ink-400">
            {dict.programs.price}
          </span>
          <span className="font-bold text-ink-800">
            {courseSlug ? tuitionNote(locale, courseSlug) : localized.priceNote || dict.programs.byRequest}
          </span>
        </div>
        <Link
          href={`/${locale}/contacts#lead`}
          className="group inline-flex items-center gap-1.5 rounded-full bg-brand-50 px-4 py-2 text-xs font-bold text-brand-700 transition hover:bg-brand-600 hover:text-white"
        >
          {dict.common.book}
          <ArrowRight className="h-3.5 w-3.5 transition group-hover:translate-x-0.5" aria-hidden />
        </Link>
      </div>
    </article>
  );
}
