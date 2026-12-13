import Link from 'next/link';
import { ArrowUpRight, Check } from 'lucide-react';
import { CourseIcon } from '@/components/course-icon';
import { localizeCourse } from '@/lib/content-i18n';
import { getDirectionDetail } from '@/lib/direction-details';
import type { Dictionary, Locale } from '@/lib/i18n';
import type { Course } from '@/lib/types';
import { programsLabel } from '@/lib/plural';
import { supportsOquVoucher, tuitionNote } from '@/lib/tuition';

interface CourseCardProps {
  course: Course;
  locale: Locale;
  dict: Dictionary;
}

export function CourseCard({ course, locale, dict }: CourseCardProps) {
  const localized = localizeCourse(course, locale);
  const detail = getDirectionDetail(localized.slug, locale);
  const ageLabel =
    localized.ageFrom && localized.ageTo
      ? `${localized.ageFrom}–${localized.ageTo} ${dict.common.years}`
      : localized.ageFrom
        ? `${dict.common.from} ${localized.ageFrom} ${dict.common.years}`
        : dict.common.infoPending;

  return (
    <Link
      href={`/${locale}/directions/${localized.slug}`}
      className="group relative flex flex-col overflow-hidden rounded-3xl border border-ink-200 bg-card p-6 shadow-sm transition duration-300 hover:-translate-y-1 hover:border-brand-200 hover:shadow-lift"
    >
      <div className="absolute -right-10 -top-10 h-28 w-28 rounded-full bg-brand-50 opacity-0 blur-2xl transition group-hover:opacity-100" />
      <div className="flex items-start justify-between gap-3">
        <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-50 text-brand-700 transition group-hover:bg-brand-600 group-hover:text-white">
          <CourseIcon name={localized.icon} />
        </span>
        <ArrowUpRight
          className="h-5 w-5 text-ink-300 transition group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-brand-600"
          aria-hidden
        />
      </div>

      <h3 className="mt-6 text-xl font-extrabold text-ink-900">{localized.title}</h3>
      {detail ? (
        <>
          <p className="mt-2 text-[0.95rem] font-semibold leading-snug text-ink-700">{detail.hook}</p>
          <ul className="mt-4 grid gap-1.5">
            {detail.outcomes.slice(0, 3).map((item) => (
              <li key={item.title} className="flex items-center gap-2 text-sm text-ink-600">
                <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-emerald-50 text-emerald-600 dark:bg-emerald-950/40 dark:text-emerald-300">
                  <Check className="h-3 w-3" aria-hidden />
                </span>
                {item.title}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="mt-2 line-clamp-3 text-sm leading-relaxed text-ink-500">
          {localized.shortDescription}
        </p>
      )}

      <p className="mt-4 text-xs font-semibold leading-relaxed text-ink-600">
        {tuitionNote(locale, localized.slug)}
      </p>

      <div className="mt-auto flex flex-wrap items-center gap-2 pt-4">
        <span className="rounded-full bg-ink-50 px-3 py-1 text-xs font-bold text-ink-600">
          {ageLabel}
        </span>
        <span className="rounded-full bg-brand-50 px-3 py-1 text-xs font-bold text-brand-700">
          {localized.programs.length} {programsLabel(localized.programs.length, locale)}
        </span>
        {supportsOquVoucher(localized.slug) ? (
          <span className="rounded-full bg-sky-50 px-3 py-1 text-xs font-bold text-sky-700">
            OQU
          </span>
        ) : null}
      </div>
    </Link>
  );
}
