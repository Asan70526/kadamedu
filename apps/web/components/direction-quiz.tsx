'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Compass } from 'lucide-react';
import { BrandLogo } from '@/components/brand-logo';
import { CourseIcon } from '@/components/course-icon';
import { DIRECTION_QUIZ, scoreQuizAnswers } from '@/lib/direction-quiz';
import { LOCALE_LABELS, type Dictionary, type Locale } from '@/lib/i18n';
import type { Course } from '@/lib/types';

export function DirectionQuiz({
  locale,
  dict,
  courses,
  variant = 'page',
  orgName,
}: {
  locale: Locale;
  dict: Dictionary;
  courses: Course[];
  variant?: 'page' | 'hero';
  orgName?: string;
}) {
  const q = dict.quiz;
  const [step, setStep] = useState<-1 | number>(-1);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const isHero = variant === 'hero';

  const finished = step >= DIRECTION_QUIZ.length;
  const current = step >= 0 && step < DIRECTION_QUIZ.length ? DIRECTION_QUIZ[step] : null;

  const recommendations = useMemo(() => {
    if (!finished) return [];
    const ranked = scoreQuizAnswers(
      answers,
      courses.map((course) => course.slug),
    );
    return ranked
      .map((item) => {
        const course = courses.find((c) => c.slug === item.slug);
        return course ? { course, score: item.score } : null;
      })
      .filter((item): item is { course: Course; score: number } => Boolean(item));
  }, [finished, answers, courses]);

  const shell = isHero
    ? 'relative'
    : 'rounded-3xl border border-ink-200 bg-card p-6 shadow-sm sm:p-8';

  if (courses.length === 0) {
    return (
      <div className="rounded-3xl border border-dashed border-ink-200 px-6 py-12 text-center text-sm text-ink-500">
        {q.emptyCourses}
      </div>
    );
  }

  if (step === -1) {
    return (
      <div className={shell}>
        {isHero ? (
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-2.5">
              <BrandLogo size={36} className="rounded-lg" />
              <span className="text-sm font-extrabold tracking-tight text-ink-900">
                {orgName || 'KADAMEDU'}
              </span>
            </div>
            <span className="rounded-full border border-ink-200 bg-card px-3 py-1 text-[0.65rem] font-bold tracking-wide text-ink-500">
              {LOCALE_LABELS.ru} · {LOCALE_LABELS.kk} · {LOCALE_LABELS.en}
            </span>
          </div>
        ) : (
          <span className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-50 text-brand-700">
            <Compass className="h-6 w-6" aria-hidden />
          </span>
        )}

        <div className={isHero ? 'mt-7 rounded-2xl border border-brand-100 bg-gradient-to-br from-brand-50 to-card p-5' : 'mt-4'}>
          <p className="text-[0.68rem] font-bold uppercase tracking-[0.14em] text-brand-700">
            {q.badge}
          </p>
          <h2 className={`mt-2 font-extrabold text-ink-900 ${isHero ? 'text-xl' : 'text-2xl'}`}>
            {q.title}
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-ink-500">{q.subtitle}</p>
          <p className="mt-3 text-xs text-ink-400">{q.privacy}</p>
        </div>

        <button
          type="button"
          onClick={() => setStep(0)}
          className={`group inline-flex items-center justify-center gap-2 rounded-full bg-brand-600 text-sm font-bold text-white transition hover:bg-brand-700 ${
            isHero ? 'mt-6 w-full px-4 py-3.5' : 'mt-6 px-5 py-3'
          }`}
        >
          {q.start}
          <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" aria-hidden />
        </button>
      </div>
    );
  }

  if (finished) {
    return (
      <div className={isHero ? shell : 'rounded-3xl border border-ink-200 bg-card p-6 shadow-sm sm:p-8'}>
        <h2 className="text-xl font-extrabold text-ink-900 sm:text-2xl">{q.resultTitle}</h2>
        <p className="mt-2 text-sm text-ink-500">{q.resultText}</p>
        <div className={`mt-5 grid gap-3 ${isHero ? '' : 'md:grid-cols-2'}`}>
          {recommendations.map(({ course }) => (
            <article
              key={course.id}
              className="rounded-2xl border border-ink-200 bg-background p-4 shadow-sm"
            >
              <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-brand-50 text-brand-700">
                <CourseIcon name={course.icon} />
              </span>
              <h3 className="mt-3 text-base font-extrabold text-ink-900">{course.title}</h3>
              <p className="mt-1 line-clamp-2 text-sm text-ink-500">{course.shortDescription}</p>
              <Link
                href={`/${locale}/directions/${course.slug}`}
                className="mt-3 inline-flex items-center gap-1.5 text-sm font-bold text-brand-700 hover:text-brand-900"
              >
                {q.openDirection}
                <ArrowRight className="h-3.5 w-3.5" aria-hidden />
              </Link>
            </article>
          ))}
        </div>
        <div className="mt-5 flex flex-wrap gap-2">
          <Link
            href={`/${locale}/contacts#lead`}
            className="rounded-full bg-brand-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-brand-700"
          >
            {q.book}
          </Link>
          <button
            type="button"
            onClick={() => {
              setAnswers({});
              setStep(-1);
            }}
            className="rounded-full border border-ink-200 px-5 py-2.5 text-sm font-bold text-ink-700"
          >
            {q.restart}
          </button>
        </div>
      </div>
    );
  }

  if (!current) return null;

  return (
    <div className={isHero ? shell : 'rounded-3xl border border-ink-200 bg-card p-6 shadow-sm sm:p-8'}>
      <p className="text-xs font-bold uppercase tracking-[0.14em] text-brand-600">
        {step + 1} / {DIRECTION_QUIZ.length}
      </p>
      <h2 className="mt-3 text-lg font-extrabold text-ink-900 sm:text-xl">
        {current.prompt[locale]}
      </h2>
      <div className="mt-5 grid gap-2.5">
        {current.options.map((option) => {
          const selected = answers[current.id] === option.id;
          return (
            <button
              key={option.id}
              type="button"
              onClick={() => setAnswers((prev) => ({ ...prev, [current.id]: option.id }))}
              className={`rounded-2xl border px-4 py-3 text-left text-sm font-semibold transition ${
                selected
                  ? 'border-brand-400 bg-brand-50 text-brand-800'
                  : 'border-ink-200 text-ink-700 hover:border-brand-200'
              }`}
            >
              {option.label[locale]}
            </button>
          );
        })}
      </div>
      <div className="mt-5 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setStep((prev) => (typeof prev === 'number' ? Math.max(0, prev - 1) : 0) as number)}
          disabled={step === 0}
          className="rounded-full border border-ink-200 px-4 py-2 text-sm font-bold text-ink-700 disabled:opacity-40"
        >
          {q.back}
        </button>
        <button
          type="button"
          disabled={!answers[current.id]}
          onClick={() => setStep((prev) => (typeof prev === 'number' ? prev + 1 : 1))}
          className="rounded-full bg-brand-600 px-5 py-2 text-sm font-bold text-white hover:bg-brand-700 disabled:opacity-40"
        >
          {q.next}
        </button>
      </div>
    </div>
  );
}
