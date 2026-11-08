import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, ArrowRight, Check, Users } from 'lucide-react';
import { CourseIcon } from '@/components/course-icon';
import { LeadForm } from '@/components/lead-form';
import { ProgramCard } from '@/components/program-card';
import { localizeBranchName, localizeCourse, localizeProgram } from '@/lib/content-i18n';
import { getDictionary, isLocale, localeAlternates, type Locale } from '@/lib/i18n';
import { getSiteContent } from '@/lib/site';
import type { Course } from '@/lib/types';
import { programsLabel } from '@/lib/plural';

async function findCourse(locale: Locale, slug: string): Promise<Course | null> {
  const content = await getSiteContent();
  const course = content.courses.find((item) => item.slug === slug);
  return course ? localizeCourse(course, locale) : null;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}): Promise<Metadata> {
  const { locale, slug } = await params;
  if (!isLocale(locale)) return {};
  const dict = getDictionary(locale);
  const course = await findCourse(locale, slug);
  if (!course) return { title: dict.directions.emptyTitle };
  return {
    title: `${course.title} — KADAMEDU`,
    description: course.shortDescription,
    alternates: {
      canonical: `/${locale}/directions/${slug}`,
      languages: localeAlternates(`/directions/${slug}`),
    },
  };
}

export default async function DirectionPage({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}) {
  const { locale: rawLocale, slug } = await params;
  const locale = (isLocale(rawLocale) ? rawLocale : 'ru') as Locale;
  const dict = getDictionary(locale);
  const content = await getSiteContent();
  const course = content.courses.find((item) => item.slug === slug);

  if (!course) notFound();

  const localized = localizeCourse(course, locale);
  const otherCourses = content.courses
    .filter((item) => item.id !== course.id)
    .slice(0, 3)
    .map((item) => localizeCourse(item, locale));

  const formCourses = content.courses.map((item) => {
    const text = localizeCourse(item, locale);
    return { id: item.id, title: text.title };
  });
  const formBranches = content.branches.map((branch) => ({
    id: branch.id,
    title: localizeBranchName(branch.name, locale),
  }));

  const ageLabel =
    localized.ageFrom && localized.ageTo
      ? `${localized.ageFrom}–${localized.ageTo} ${dict.common.years}`
      : dict.common.infoPending;

  return (
    <>
      <section className="panel-soft relative overflow-hidden border-b border-ink-100">
        <div className="grid-fade pointer-events-none absolute inset-0" aria-hidden />
        <div className="container-page relative py-12 sm:py-16">
          <Link
            href={`/${locale}/directions`}
            className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-[0.12em] text-ink-500 transition hover:text-brand-700"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
            {dict.nav.directions}
          </Link>

          <div className="mt-8 grid gap-8 lg:grid-cols-[1fr_auto] lg:items-end">
            <div className="max-w-2xl">
              <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-600 text-white shadow-sm">
                <CourseIcon name={localized.icon} className="h-7 w-7" />
              </span>
              <h1 className="mt-6 text-4xl font-extrabold leading-tight text-ink-900 sm:text-5xl">
                {localized.title}
              </h1>
              <p className="mt-4 text-base leading-relaxed text-ink-500 sm:text-lg">
                {localized.description}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <span className="rounded-full border border-ink-200 bg-card px-4 py-2 text-sm font-bold text-ink-700">
                {dict.common.age}: {ageLabel}
              </span>
              <span className="rounded-full border border-brand-100 bg-brand-50 px-4 py-2 text-sm font-bold text-brand-700">
                {localized.programs.length} {programsLabel(localized.programs.length, locale)}
              </span>
            </div>
          </div>
        </div>
      </section>

      <section className="container-page py-14 sm:py-20">
        <div className="grid gap-10 lg:grid-cols-[1.1fr_0.9fr] lg:items-start">
          <div>
            <h2 className="text-2xl font-extrabold text-ink-900">{dict.nav.programs}</h2>
            {localized.programs.length > 0 ? (
              <div className="mt-5 grid gap-4">
                {localized.programs.map((program) => (
                  <ProgramCard
                    key={program.id}
                    program={program}
                    locale={locale}
                    dict={dict}
                    courseTitle={localized.title}
                  />
                ))}
              </div>
            ) : (
              <p className="mt-5 rounded-2xl border border-dashed border-ink-300 bg-ink-50 px-5 py-8 text-sm text-ink-500">
                {dict.programs.emptyText}
              </p>
            )}

            <div className="mt-8 rounded-2xl border border-brand-100 bg-brand-50/60 p-5">
              <div className="flex items-start gap-3">
                <Users className="mt-0.5 h-5 w-5 shrink-0 text-brand-700" aria-hidden />
                <p className="text-sm leading-relaxed text-ink-600">
                  {dict.directions.subtitle}
                </p>
              </div>
            </div>
          </div>

          <div id="lead" className="scroll-mt-24">
            <LeadForm
              locale={locale}
              dict={dict}
              courses={formCourses}
              branches={formBranches}
              compact
              defaultCourseId={course.id}
            />
          </div>
        </div>
      </section>

      {otherCourses.length > 0 ? (
        <section className="container-page pb-16 sm:pb-20">
          <div className="flex items-center justify-between gap-4">
            <h2 className="text-2xl font-extrabold text-ink-900">{dict.directions.badge}</h2>
            <Link
              href={`/${locale}/directions`}
              className="group inline-flex items-center gap-2 text-sm font-bold text-brand-700"
            >
              {dict.common.allDirections}
              <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" aria-hidden />
            </Link>
          </div>
          <div className="mt-6 grid gap-4 sm:grid-cols-3">
            {otherCourses.map((item) => (
              <Link
                key={item.id}
                href={`/${locale}/directions/${item.slug}`}
                className="group rounded-2xl border border-ink-200 bg-card p-5 shadow-sm transition hover:border-brand-200 hover:shadow-soft"
              >
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-50 text-brand-700">
                  <CourseIcon name={item.icon} className="h-5 w-5" />
                </span>
                <h3 className="mt-4 text-sm font-extrabold text-ink-900">{item.title}</h3>
                <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-ink-500">
                  {item.shortDescription}
                </p>
              </Link>
            ))}
          </div>
        </section>
      ) : null}
    </>
  );
}
