'use client';

import { useMemo, useState } from 'react';
import { ProgramCard } from '@/components/program-card';
import { EmptyState } from '@/components/empty-state';
import type { Dictionary, Locale } from '@/lib/i18n';
import type { Course, Program } from '@/lib/types';
import { BookOpen } from 'lucide-react';

type Item = { program: Program; course: Course };

export function ProgramsExplorer({
  items,
  locale,
  dict,
}: {
  items: Item[];
  locale: Locale;
  dict: Dictionary;
}) {
  const [courseId, setCourseId] = useState('all');
  const [query, setQuery] = useState('');

  const courses = useMemo(() => {
    const map = new Map<string, Course>();
    for (const item of items) map.set(item.course.id, item.course);
    return [...map.values()];
  }, [items]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter(({ program, course }) => {
      if (courseId !== 'all' && course.id !== courseId) return false;
      if (!q) return true;
      return (
        program.title.toLowerCase().includes(q)
        || course.title.toLowerCase().includes(q)
        || (program.priceNote || '').toLowerCase().includes(q)
      );
    });
  }, [items, courseId, query]);

  return (
    <div className="grid gap-8">
      <div className="flex flex-col gap-3 rounded-3xl border border-ink-200 bg-card p-4 sm:flex-row sm:items-center sm:justify-between">
        <label className="flex min-w-0 flex-1 flex-col gap-1.5 text-xs font-bold uppercase tracking-wide text-ink-400">
          {dict.nav.directions}
          <select
            value={courseId}
            onChange={(event) => setCourseId(event.target.value)}
            className="rounded-2xl border border-ink-200 bg-background px-3 py-2.5 text-sm font-semibold text-ink-800"
          >
            <option value="all">{dict.common.allDirections}</option>
            {courses.map((course) => (
              <option key={course.id} value={course.id}>
                {course.title}
              </option>
            ))}
          </select>
        </label>
        <label className="flex min-w-0 flex-1 flex-col gap-1.5 text-xs font-bold uppercase tracking-wide text-ink-400">
          {dict.common.more}
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={dict.programs.title}
            className="rounded-2xl border border-ink-200 bg-background px-3 py-2.5 text-sm font-semibold text-ink-800"
          />
        </label>
        {(courseId !== 'all' || query) ? (
          <button
            type="button"
            onClick={() => {
              setCourseId('all');
              setQuery('');
            }}
            className="rounded-full border border-ink-200 px-4 py-2.5 text-sm font-bold text-ink-700 transition hover:border-brand-300 hover:text-brand-700"
          >
            {locale === 'kk' ? 'Тазалау' : locale === 'en' ? 'Reset' : 'Сбросить'}
          </button>
        ) : null}
      </div>

      {filtered.length > 0 ? (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {filtered.map(({ program, course }) => (
            <ProgramCard
              key={program.id}
              program={program}
              locale={locale}
              dict={dict}
              courseTitle={course.title}
              courseSlug={course.slug}
            />
          ))}
        </div>
      ) : (
        <EmptyState
          icon={<BookOpen className="h-6 w-6" aria-hidden />}
          title={dict.programs.emptyTitle}
          text={dict.programs.emptyText}
          actionHref={`/${locale}/contacts#lead`}
          actionLabel={dict.common.bookTrial}
        />
      )}
    </div>
  );
}
