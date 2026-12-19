import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, ArrowRight, Baby, MessageCircle, Sparkles, Wallet } from 'lucide-react';
import { CourseIcon } from '@/components/course-icon';
import { FaqAccordion } from '@/components/faq-accordion';
import { LeadForm } from '@/components/lead-form';
import { ProgramCard } from '@/components/program-card';
import { localizeBranch, localizeCourse, localizeProgram } from '@/lib/content-i18n';
import { getDictionary, isLocale, pageAlternates, type Locale } from '@/lib/i18n';
import { getSiteContent, whatsappHref } from '@/lib/site';
import { DIRECTION_UI, getDirectionDetail } from '@/lib/direction-details';
import type { Course, FaqItem } from '@/lib/types';
import { supportsOquVoucher } from '@/lib/tuition';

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
    alternates: pageAlternates(locale, `/directions/${slug}`),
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
    return { id: item.id, title: text.title, slug: item.slug };
  });
  const formBranches = content.branches.map((branch) => {
    const localizedBranch = localizeBranch(branch, locale);
    return { id: branch.id, title: localizedBranch.name };
  });

  const ageLabel =
    localized.ageFrom && localized.ageTo
      ? `${localized.ageFrom}–${localized.ageTo} ${dict.common.years}`
      : dict.common.infoPending;

  const detail = getDirectionDetail(course.slug, locale);
  const ui = DIRECTION_UI[locale];
  const waHref = content.settings?.whatsapp ? whatsappHref(content.settings.whatsapp) : '';
  const voucher = supportsOquVoucher(localized.slug);

  return (
    <>
      {/* Hero */}
      <section className="panel-soft relative overflow-hidden border-b border-ink-100">
        <div className="grid-fade pointer-events-none absolute inset-0" aria-hidden />
        <div className="container-page relative py-10 sm:py-14">
          <Link
            href={`/${locale}/directions`}
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-ink-500 transition hover:text-brand-700"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden />
            {dict.nav.directions}
          </Link>

          <div className="mt-6 grid gap-10 lg:grid-cols-[minmax(0,1fr)_380px] lg:items-center">
            <div>
              <div className="flex items-center gap-3">
                <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-600 text-white shadow-sm">
                  <CourseIcon name={localized.icon} className="h-6 w-6" />
                </span>
                {voucher ? (
                  <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
                    OQU
                  </span>
                ) : null}
              </div>
              <h1 className="mt-5 text-4xl font-extrabold leading-[1.08] tracking-tight text-ink-900 sm:text-5xl">
                {localized.title}
              </h1>
              {detail ? (
                <p className="mt-4 max-w-2xl text-xl font-semibold leading-snug text-ink-800 sm:text-2xl">
                  {detail.hook}
                </p>
              ) : null}
              <p className="mt-4 max-w-2xl text-base leading-relaxed text-ink-500">{localized.description}</p>

              <div className="mt-7 flex flex-wrap gap-3">
                <a
                  href="#lead"
                  className="group inline-flex items-center gap-2 rounded-full bg-brand-600 px-6 py-3.5 text-sm font-bold text-white shadow-sm transition hover:bg-brand-700"
                >
                  {ui.cta}
                  <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" aria-hidden />
                </a>
                {waHref ? (
                  <a
                    href={waHref}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-2 rounded-full border border-ink-200 bg-card px-6 py-3.5 text-sm font-bold text-ink-800 transition hover:border-emerald-300 hover:text-emerald-700"
                  >
                    <MessageCircle className="h-4 w-4" aria-hidden />
                    {ui.ctaSecondary}
                  </a>
                ) : null}
              </div>
            </div>

            {/* Key facts */}
            <dl className="grid grid-cols-2 gap-3 lg:grid-cols-1">
              <div className="rounded-2xl border border-ink-200 bg-card p-4">
                <dt className="flex items-center gap-2 text-xs font-semibold text-ink-500">
                  <Baby className="h-4 w-4 text-brand-600" aria-hidden />
                  {dict.common.age}
                </dt>
                <dd className="mt-1 text-lg font-extrabold text-ink-900">{ageLabel}</dd>
              </div>
              <div className="rounded-2xl border border-ink-200 bg-card p-4">
                <dt className="flex items-center gap-2 text-xs font-semibold text-ink-500">
                  <Wallet className="h-4 w-4 text-brand-600" aria-hidden />
                  {locale === 'en' ? 'Price' : locale === 'kk' ? 'Бағасы' : 'Стоимость'}
                </dt>
                <dd className="mt-1 text-lg font-extrabold text-ink-900">
                  {locale === 'en' ? '20,000 ₸ / mo' : locale === 'kk' ? 'Айына 20 000 ₸' : '20 000 ₸ / мес'}
                </dd>
                {voucher ? (
                  <p className="mt-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                    {locale === 'en' ? 'Free with an OQU voucher' : locale === 'kk' ? 'OQU ваучерімен тегін' : 'Бесплатно по ваучеру OQU'}
                  </p>
                ) : null}
              </div>
              {detail ? (
                <div className="col-span-2 rounded-2xl border border-ink-200 bg-card p-4 lg:col-span-1">
                  <dt className="flex items-center gap-2 text-xs font-semibold text-ink-500">
                    <Sparkles className="h-4 w-4 text-brand-600" aria-hidden />
                    {ui.goodForTitle}
                  </dt>
                  <dd className="mt-2 flex flex-wrap gap-1.5">
                    {detail.goodFor.map((item) => (
                      <span key={item} className="rounded-full bg-ink-50 px-2.5 py-1 text-xs font-semibold text-ink-700">
                        {item}
                      </span>
                    ))}
                  </dd>
                </div>
              ) : null}
            </dl>
          </div>
        </div>
      </section>

      {detail ? (
        <>
          {/* Outcomes */}
          <section className="container-page py-14 sm:py-20">
            <h2 className="text-2xl font-extrabold text-ink-900 sm:text-3xl">{ui.outcomesTitle}</h2>
            <div className="mt-7 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {detail.outcomes.map((item, index) => (
                <div
                  key={item.title}
                  className="group rounded-2xl border border-ink-200 bg-card p-5 transition hover:-translate-y-0.5 hover:border-brand-200 hover:shadow-soft"
                >
                  <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-50 text-sm font-extrabold text-brand-700 transition group-hover:bg-brand-600 group-hover:text-white">
                    {index + 1}
                  </span>
                  <h3 className="mt-4 text-base font-extrabold text-ink-900">{item.title}</h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-ink-500">{item.text}</p>
                </div>
              ))}
            </div>
          </section>

          {/* Lesson flow */}
          <section className="border-y border-ink-100 bg-ink-50/60">
            <div className="container-page py-14 sm:py-16">
              <h2 className="text-2xl font-extrabold text-ink-900 sm:text-3xl">{ui.lessonTitle}</h2>
              <ol className="mt-7 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {detail.lesson.map((step, index) => (
                  <li key={step} className="relative rounded-2xl bg-card p-5 shadow-sm ring-1 ring-ink-200/70">
                    <p className="text-xs font-bold text-brand-600">
                      {ui.step} {index + 1}
                    </p>
                    <p className="mt-1.5 text-[0.95rem] font-bold leading-snug text-ink-900">{step}</p>
                    {index < detail.lesson.length - 1 ? (
                      <ArrowRight
                        className="absolute -right-3.5 top-1/2 z-10 hidden h-5 w-5 -translate-y-1/2 rounded-full bg-card p-0.5 text-ink-300 lg:block"
                        aria-hidden
                      />
                    ) : null}
                  </li>
                ))}
              </ol>
            </div>
          </section>
        </>
      ) : null}

      {/* Groups + form */}
      <section className="container-page py-14 sm:py-20">
        <div className="grid gap-10 lg:grid-cols-[1.1fr_0.9fr] lg:items-start">
          <div className="flex flex-col gap-10">
            <div>
              <h2 className="text-2xl font-extrabold text-ink-900 sm:text-3xl">{ui.groupsTitle}</h2>
              {localized.programs.length > 0 ? (
                <div className="mt-6 grid gap-4">
                  {localized.programs.map((program) => (
                    <ProgramCard
                      key={program.id}
                      program={program}
                      locale={locale}
                      dict={dict}
                      courseTitle={localized.title}
                      courseSlug={localized.slug}
                    />
                  ))}
                </div>
              ) : (
                <p className="mt-6 rounded-2xl border border-dashed border-ink-300 bg-ink-50 px-5 py-8 text-sm text-ink-500">
                  {dict.programs.emptyText}
                </p>
              )}
            </div>

            <div>
              <h2 className="text-2xl font-extrabold text-ink-900 sm:text-3xl">{ui.startTitle}</h2>
              <ol className="mt-6 grid gap-3">
                {ui.startSteps.map((step, index) => (
                  <li key={step.title} className="flex gap-4 rounded-2xl border border-ink-200 bg-card p-4">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-600 text-sm font-extrabold text-white">
                      {index + 1}
                    </span>
                    <div>
                      <p className="font-bold text-ink-900">{step.title}</p>
                      <p className="mt-0.5 text-sm text-ink-500">{step.text}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>

            {detail && detail.faq.length > 0 ? (
              <div>
                <h2 className="text-2xl font-extrabold text-ink-900 sm:text-3xl">{ui.faqTitle}</h2>
                <div className="mt-6">
                  <FaqAccordion
                    items={detail.faq.map((item, index) => ({
                      id: `${course.slug}-faq-${index}`,
                      question: item.question,
                      answer: item.answer,
                    })) as FaqItem[]}
                  />
                </div>
              </div>
            ) : null}
          </div>

          <div id="lead" className="scroll-mt-24 lg:sticky lg:top-24">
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

      {/* Other directions */}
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
            {otherCourses.map((item) => {
              const other = getDirectionDetail(item.slug, locale);
              return (
                <Link
                  key={item.id}
                  href={`/${locale}/directions/${item.slug}`}
                  className="group rounded-2xl border border-ink-200 bg-card p-5 shadow-sm transition hover:-translate-y-0.5 hover:border-brand-200 hover:shadow-soft"
                >
                  <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-50 text-brand-700 transition group-hover:bg-brand-600 group-hover:text-white">
                    <CourseIcon name={item.icon} className="h-5 w-5" />
                  </span>
                  <h3 className="mt-4 text-base font-extrabold text-ink-900">{item.title}</h3>
                  <p className="mt-1 line-clamp-2 text-sm leading-relaxed text-ink-500">
                    {other?.hook ?? item.shortDescription}
                  </p>
                </Link>
              );
            })}
          </div>
        </section>
      ) : null}
    </>
  );
}
