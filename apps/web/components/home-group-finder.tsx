'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import type { Locale } from '@/lib/i18n';
import { homeDesignCopy } from '@/lib/home-design-copy';
import { supportsOquVoucher, tuitionNote } from '@/lib/tuition';

type Search = { age: string; branch: string; direction: string; payment: string };
const initial: Search = { age: '', branch: '', direction: '', payment: '' };
type FinderCourse = { slug: string; title: string; ageFrom: number | null; ageTo: number | null };
type FinderBranch = { slug: string; label: string };
type FinderGroup = { id: string; name: string; branchSlug: string; directionSlug: string };

function canonicalBranch(slug: string) {
  if (slug === 'stepnoy') return 'stepnoy-4';
  if (slug === 'karbysheva') return 'karbysheva-15';
  return slug;
}

export function HomeGroupFinder({ locale, courses, branches, groups }: {
  locale: Locale;
  courses: FinderCourse[];
  branches: FinderBranch[];
  groups: FinderGroup[];
}) {
  const copy = homeDesignCopy[locale];
  const [values, setValues] = useState<Search>(initial);
  const [submitted, setSubmitted] = useState<Search | null>(null);
  const selected = submitted ?? initial;
  const age = selected.age ? Number(selected.age) : null;
  const matchingCourses = courses.filter((course) =>
    (!selected.direction || selected.direction === course.slug) &&
    (selected.payment !== 'voucher' || supportsOquVoucher(course.slug)) &&
    (age === null ||
      ((course.ageFrom === null || age >= course.ageFrom) && (course.ageTo === null || age <= course.ageTo))),
  );
  const matchingBySlug = new Map(matchingCourses.map((course) => [course.slug, course]));
  const matchingGroups = selected.payment === 'paid' ? [] : groups.filter((group) =>
    matchingBySlug.has(group.directionSlug) && supportsOquVoucher(group.directionSlug) &&
    (!selected.branch || canonicalBranch(selected.branch) === group.branchSlug),
  );
  const branchNames = new Map(branches.map((branch) => [canonicalBranch(branch.slug), branch.label]));
  const leadHref = '#lead';
  const formId = 'home-group-finder';

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitted({ ...values });
  }

  const fields: { key: keyof Search; label: string; choices: { value: string; label: string }[] }[] = [
    { key: 'age', label: copy.age, choices: Array.from({ length: 14 }, (_, index) => ({ value: String(index + 5), label: String(index + 5) })) },
    { key: 'branch', label: copy.branch, choices: branches.map((branch) => ({ value: branch.slug, label: branch.label })) },
    { key: 'direction', label: copy.direction, choices: courses.map((course) => ({ value: course.slug, label: course.title })) },
    { key: 'payment', label: copy.payment, choices: [{ value: 'paid', label: copy.paid }, { value: 'voucher', label: copy.oqu }] },
  ];

  return (
    <section id="find-group" className="container-page scroll-mt-24 pt-6 sm:pt-8" aria-labelledby={`${formId}-title`}>
      <div className="rounded-[1.5rem] border border-ink-200 bg-card p-5 shadow-sm sm:p-7">
        <h2 id={`${formId}-title`} className="text-2xl font-extrabold tracking-tight text-ink-900 sm:text-3xl">{copy.pick}</h2>
        <form onSubmit={submit} className="mt-4 grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1.15fr_1.2fr_1fr_auto]">
          {fields.map(({ key, label, choices }) => (
            <label key={key} className="grid min-w-0 gap-1.5 text-sm font-semibold text-ink-800">
              {label}
              <select name={key} value={values[key]}
                onChange={(event) => setValues({ ...values, [key]: event.target.value })}
                className="min-h-11 w-full rounded-xl border border-ink-200 bg-card px-3 text-sm text-ink-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600">
                <option value="">{copy.any}</option>
                {choices.map((choice) => <option key={choice.value} value={choice.value}>{choice.label}</option>)}
              </select>
            </label>
          ))}
          <button type="submit" className="min-h-11 rounded-xl bg-[#1d46df] px-5 text-sm font-bold text-white hover:bg-[#1636b3] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600">
            {copy.show}
          </button>
        </form>
        {submitted ? (
          <div aria-live="polite" className="mt-5 border-t border-ink-200 pt-4">
            {matchingGroups.length ? (
              <>
                <h3 className="mb-2 text-base font-extrabold text-ink-900">{copy.confirmed}</h3>
                <ul className="mb-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {matchingGroups.map((group) => (
                    <li key={group.id} className="rounded-xl border border-ink-200 p-3 text-sm text-ink-800">
                      <div className="font-bold">{group.name}</div>
                      <div>{[matchingBySlug.get(group.directionSlug)?.title, branchNames.get(group.branchSlug)].filter(Boolean).join(' · ')}</div>
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
            {matchingCourses.length ? (
              <>
                <h3 className="mb-2 text-base font-extrabold text-ink-900">{copy.suggested}</h3>
                <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {matchingCourses.map((course) => (
                    <li key={course.slug} className="rounded-xl border border-ink-200 p-3 text-sm text-ink-900">
                      <Link className="font-bold text-brand-700 underline underline-offset-2" href={`/${locale}/directions/${course.slug}`}>{course.title}</Link>
                      <p className="mt-1 text-xs text-ink-600">{tuitionNote(locale, course.slug)}</p>
                    </li>
                  ))}
                </ul>
                <p className="mt-3 text-sm text-ink-600">{copy.ageNote}</p>
                <a href={leadHref} className="mt-3 inline-block rounded-xl bg-[#1d46df] px-4 py-2.5 text-sm font-bold text-white">{copy.enquire}</a>
              </>
            ) : <p className="text-sm text-ink-700">{copy.noResults}</p>}
          </div>
        ) : null}
      </div>
    </section>
  );
}
