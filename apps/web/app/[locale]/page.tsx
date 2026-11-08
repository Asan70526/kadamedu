import type { Metadata } from 'next';
import Link from 'next/link';
import {
  ArrowRight,
  BookOpenCheck,
  Check,
  Compass,
  MapPin,
  MessagesSquare,
  Sparkles,
} from 'lucide-react';
import { BrandLogo } from '@/components/brand-logo';
import { CourseCard } from '@/components/course-card';
import { FaqAccordion } from '@/components/faq-accordion';
import { LeadForm } from '@/components/lead-form';
import { ProgramCard } from '@/components/program-card';
import { SectionHeading } from '@/components/section-heading';
import { localizeBranchName, localizeCourse, localizeFaq } from '@/lib/content-i18n';
import { LOCALE_LABELS, getDictionary, isLocale, localeAlternates, type Locale } from '@/lib/i18n';
import { getSiteContent } from '@/lib/site';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const dict = getDictionary(locale);
  return {
    title: dict.meta.home.title,
    description: dict.meta.home.description,
    alternates: {
      canonical: `/${locale}`,
      languages: localeAlternates(),
    },
  };
}

export default async function HomePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale: rawLocale } = await params;
  const locale = (isLocale(rawLocale) ? rawLocale : 'ru') as Locale;
  const dict = getDictionary(locale);
  const content = await getSiteContent();

  const courses = content.courses.map((course) => localizeCourse(course, locale));
  const faq = content.faq.map((item) => localizeFaq(item, locale)).slice(0, 4);
  const formCourses = courses.map((course) => ({ id: course.id, title: course.title }));
  const formBranches = content.branches.map((branch) => ({
    id: branch.id,
    title: localizeBranchName(branch.name, locale),
  }));

  const programs = courses.flatMap((course) =>
    course.programs.map((program) => ({ program, course })),
  );
  const previewPrograms = programs.slice(0, 3);

  const ages = content.courses
    .flatMap((course) => [course.ageFrom, course.ageTo])
    .filter((value): value is number => typeof value === 'number');
  const ageMin = ages.length > 0 ? Math.min(...ages) : null;
  const ageMax = ages.length > 0 ? Math.max(...ages) : null;

  const values = [
    { icon: Compass, ...dict.home.values[0] },
    { icon: BookOpenCheck, ...dict.home.values[1] },
    { icon: MessagesSquare, ...dict.home.values[2] },
  ];

  return (
    <>
      <section className="relative overflow-hidden">
        <div className="grid-fade pointer-events-none absolute inset-0" aria-hidden />
        <div
          className="pointer-events-none absolute -right-32 -top-40 h-[28rem] w-[28rem] rounded-full bg-brand-500/15 blur-3xl"
          aria-hidden
        />
        <div
          className="pointer-events-none absolute -left-32 top-56 h-80 w-80 rounded-full bg-brand-400/10 blur-3xl"
          aria-hidden
        />

        <div className="container-page relative grid items-center gap-14 py-16 lg:grid-cols-[1.08fr_0.92fr] lg:py-24">
          <div className="animate-rise">
            <span className="eyebrow">
              <Sparkles className="h-3.5 w-3.5" aria-hidden />
              {dict.home.badge}
            </span>
            <h1 className="mt-6 text-[2.65rem] font-extrabold leading-[1.04] tracking-[-0.035em] text-ink-900 sm:text-6xl">
              {dict.home.title.split(',')[0]},
              <span className="text-gradient block">
                {dict.home.title.split(',').slice(1).join(',').trim()}
              </span>
            </h1>
            <p className="mt-6 max-w-xl text-base leading-relaxed text-ink-500 sm:text-lg">
              {dict.home.subtitle}
            </p>

            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <Link
                href="#lead"
                className="group inline-flex items-center justify-center gap-2 rounded-full bg-brand-600 px-6 py-3.5 text-sm font-bold text-white shadow-lg shadow-brand-600/20 transition hover:bg-brand-700"
              >
                {dict.home.primaryCta}
                <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" aria-hidden />
              </Link>
              <Link
                href={`/${locale}/directions`}
                className="inline-flex items-center justify-center gap-2 rounded-full border border-ink-200 bg-card px-6 py-3.5 text-sm font-bold text-ink-800 transition hover:border-brand-300 hover:bg-brand-50 hover:text-brand-700 dark:border-ink-300 dark:hover:border-brand-400"
              >
                {dict.home.secondaryCta}
              </Link>
            </div>

            <p className="mt-5 flex items-center gap-2 text-xs leading-relaxed text-ink-400">
              <Check className="h-3.5 w-3.5 shrink-0 text-emerald-500" aria-hidden />
              {dict.home.heroNote}
            </p>
          </div>

          <div className="relative animate-rise-delayed">
            <div className="hero-glow absolute -inset-6 rounded-[3rem] opacity-80 blur-2xl" aria-hidden />
            <div className="relative overflow-hidden rounded-[2rem] border border-ink-200 bg-card/95 p-6 shadow-lift backdrop-blur sm:p-8 dark:border-ink-200/80">
              <div className="flex items-center justify-between gap-4">
                <div className="flex items-center gap-2.5">
                  <BrandLogo size={36} className="rounded-lg" />
                  <span className="text-sm font-extrabold tracking-tight text-ink-900">
                    {content.settings.orgName}
                  </span>
                </div>
                <span className="rounded-full border border-ink-200 bg-card px-3 py-1 text-[0.65rem] font-bold tracking-wide text-ink-500">
                  {LOCALE_LABELS.ru} · {LOCALE_LABELS.kk} · {LOCALE_LABELS.en}
                </span>
              </div>

              <div className="mt-7 rounded-2xl border border-brand-100 bg-gradient-to-br from-brand-50 to-card p-5">
                <p className="text-[0.68rem] font-bold uppercase tracking-[0.14em] text-brand-700">
                  {dict.home.badge}
                </p>
                <h2 className="mt-2 text-xl font-extrabold text-ink-900">{dict.home.leadTitle}</h2>
                <p className="mt-2 text-sm leading-relaxed text-ink-500">{dict.home.leadSubtitle}</p>
              </div>

              <dl className="mt-5 grid grid-cols-3 gap-2.5">
                <div className="rounded-xl border border-ink-100 bg-card px-3 py-3">
                  <dt className="text-[0.65rem] font-bold uppercase tracking-wide text-ink-400">
                    {dict.nav.directions}
                  </dt>
                  <dd className="mt-1 text-xl font-extrabold text-ink-900">{courses.length || '—'}</dd>
                </div>
                <div className="rounded-xl border border-ink-100 bg-card px-3 py-3">
                  <dt className="text-[0.65rem] font-bold uppercase tracking-wide text-ink-400">
                    {dict.nav.branches}
                  </dt>
                  <dd className="mt-1 text-xl font-extrabold text-ink-900">
                    {content.branches.length || '—'}
                  </dd>
                </div>
                <div className="rounded-xl border border-ink-100 bg-card px-3 py-3">
                  <dt className="text-[0.65rem] font-bold uppercase tracking-wide text-ink-400">
                    {dict.common.age}
                  </dt>
                  <dd className="mt-1 text-sm font-extrabold leading-6 text-ink-900">
                    {ageMin && ageMax ? `${ageMin}–${ageMax} ${dict.common.years}` : '—'}
                  </dd>
                </div>
              </dl>

              {courses.length > 0 ? (
                <div className="mt-5 flex flex-wrap gap-2">
                  {courses.slice(0, 4).map((course) => (
                    <span
                      key={course.id}
                      className="rounded-full border border-ink-200 bg-card px-3 py-1.5 text-[0.7rem] font-semibold text-ink-600"
                    >
                      {course.title}
                    </span>
                  ))}
                  {courses.length > 4 ? (
                    <span className="rounded-full bg-brand-50 px-3 py-1.5 text-[0.7rem] font-bold text-brand-700">
                      +{courses.length - 4}
                    </span>
                  ) : null}
                </div>
              ) : null}

              <Link
                href="#lead"
                className="mt-6 flex items-center justify-between rounded-xl bg-brand-600 px-4 py-3 text-sm font-bold text-white transition hover:bg-brand-700"
              >
                {dict.common.bookTrial}
                <ArrowRight className="h-4 w-4" aria-hidden />
              </Link>
            </div>

            <div className="animate-float absolute -bottom-5 -left-3 hidden items-center gap-2 rounded-2xl border border-ink-200 bg-card px-4 py-3 shadow-soft sm:flex">
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-500">
                <Check className="h-4 w-4" aria-hidden />
              </span>
              <div className="text-xs">
                <p className="font-extrabold text-ink-900">{dict.form.successTitle}</p>
                <p className="text-ink-400">{dict.form.privacyNote}</p>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="container-page py-14 sm:py-20">
        <div className="grid gap-4 sm:grid-cols-3">
          {values.map((value) => (
            <div
              key={value.title}
              className="rounded-3xl border border-ink-200 bg-card p-6 shadow-sm transition hover:border-brand-200 hover:shadow-soft"
            >
              <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-brand-50 text-brand-700">
                <value.icon className="h-5 w-5" aria-hidden />
              </span>
              <h2 className="mt-5 text-base font-extrabold text-ink-900">{value.title}</h2>
              <p className="mt-2 text-sm leading-relaxed text-ink-500">{value.text}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="container-page py-10 sm:py-16">
        <SectionHeading
          eyebrow={dict.nav.directions}
          title={dict.home.directionsTitle}
          subtitle={dict.home.directionsSubtitle}
          href={`/${locale}/directions`}
          linkLabel={dict.common.allDirections}
        />
        {courses.length > 0 ? (
          <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {courses.map((course) => (
              <CourseCard key={course.id} course={course} locale={locale} dict={dict} />
            ))}
          </div>
        ) : (
          <div className="mt-10 rounded-3xl border border-dashed border-ink-300 bg-ink-50 px-6 py-12 text-center text-sm text-ink-500">
            {dict.directions.emptyText}
          </div>
        )}
      </section>

      <section className="container-page py-14 sm:py-20">
        <div className="panel-soft overflow-hidden rounded-[2.5rem] border border-ink-200">
          <div className="grid gap-10 p-7 sm:p-10 lg:grid-cols-2 lg:p-14">
            <div>
              <span className="eyebrow">{dict.nav.about}</span>
              <h2 className="mt-5 text-3xl font-extrabold leading-tight text-ink-900 sm:text-4xl">
                {dict.home.aboutTitle}
              </h2>
              <p className="mt-5 text-base leading-relaxed text-ink-500">{dict.home.aboutText}</p>
              <ul className="mt-6 grid gap-3">
                {dict.home.aboutPoints.map((point) => (
                  <li key={point} className="flex items-start gap-3 text-sm font-semibold text-ink-700">
                    <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-500">
                      <Check className="h-3 w-3" aria-hidden />
                    </span>
                    {point}
                  </li>
                ))}
              </ul>
              <Link
                href={`/${locale}/about`}
                className="group mt-8 inline-flex items-center gap-2 text-sm font-bold text-brand-700"
              >
                {dict.common.learnMore}
                <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" aria-hidden />
              </Link>
            </div>

            <div className="grid content-start gap-3">
              {dict.home.steps.map((step, index) => (
                <div
                  key={step.title}
                  className="flex gap-4 rounded-2xl border border-ink-100 bg-card p-5 shadow-sm"
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-600 text-sm font-extrabold text-white">
                    {index + 1}
                  </span>
                  <div>
                    <h3 className="text-sm font-extrabold text-ink-900">{step.title}</h3>
                    <p className="mt-1 text-sm leading-relaxed text-ink-500">{step.text}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section className="container-page py-10 sm:py-16">
        <SectionHeading
          eyebrow={dict.nav.programs}
          title={dict.home.programsTitle}
          subtitle={dict.home.programsSubtitle}
          href={`/${locale}/programs`}
          linkLabel={dict.common.allPrograms}
        />
        {previewPrograms.length > 0 ? (
          <div className="mt-10 grid gap-5 md:grid-cols-2 lg:grid-cols-3">
            {previewPrograms.map(({ program, course }) => (
              <ProgramCard
                key={program.id}
                program={program}
                locale={locale}
                dict={dict}
                courseTitle={course.title}
              />
            ))}
          </div>
        ) : (
          <div className="mt-10 rounded-3xl border border-dashed border-ink-300 bg-ink-50 px-6 py-12 text-center text-sm text-ink-500">
            {dict.programs.emptyText}
          </div>
        )}
      </section>

      <section className="container-page py-14 sm:py-20">
        <div className="grid gap-10 lg:grid-cols-[0.85fr_1.15fr] lg:items-start">
          <SectionHeading
            eyebrow={dict.nav.faq}
            title={dict.home.faqTitle}
            subtitle={dict.home.faqSubtitle}
          />
          <div>
            {faq.length > 0 ? (
              <FaqAccordion items={faq} />
            ) : (
              <p className="rounded-2xl border border-dashed border-ink-300 bg-ink-50 px-5 py-8 text-sm text-ink-500">
                {dict.faq.emptyText}
              </p>
            )}
            <Link
              href={`/${locale}/faq`}
              className="group mt-5 inline-flex items-center gap-2 text-sm font-bold text-brand-700"
            >
              {dict.nav.faq}
              <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" aria-hidden />
            </Link>
          </div>
        </div>
      </section>

      <section id="lead" className="container-page scroll-mt-24 py-14 sm:py-20">
        <div className="grid gap-8 lg:grid-cols-[1.05fr_0.95fr] lg:items-start">
          <LeadForm
            locale={locale}
            dict={dict}
            courses={formCourses}
            branches={formBranches}
            title={dict.home.leadTitle}
            subtitle={dict.home.leadSubtitle}
          />

          <div className="grid gap-4">
            <div className="surface-inverse rounded-[2rem] p-7 shadow-soft sm:p-8">
              <span className="text-[0.68rem] font-bold uppercase tracking-[0.16em] text-brand-300">
                {dict.nav.contacts}
              </span>
              <h2 className="mt-3 text-2xl font-extrabold text-white">{dict.contacts.title}</h2>
              <p className="mt-2 text-sm leading-relaxed text-white/65">{dict.contacts.subtitle}</p>

              <div className="mt-6 grid gap-3 text-sm">
                {content.settings.phone ? (
                  <a
                    href={`tel:${content.settings.phone.replace(/[^\d+]/g, '')}`}
                    className="flex items-center justify-between rounded-xl border border-white/10 bg-white/5 px-4 py-3 transition hover:bg-white/10"
                  >
                    <span className="text-white/60">{dict.common.phone}</span>
                    <span className="font-bold text-white">{content.settings.phone}</span>
                  </a>
                ) : null}
                {content.settings.email ? (
                  <a
                    href={`mailto:${content.settings.email}`}
                    className="flex items-center justify-between rounded-xl border border-white/10 bg-white/5 px-4 py-3 transition hover:bg-white/10"
                  >
                    <span className="text-white/60">{dict.common.email}</span>
                    <span className="font-bold text-white">{content.settings.email}</span>
                  </a>
                ) : null}
                {!content.settings.phone && !content.settings.email ? (
                  <p className="rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-white/65">
                    {dict.contacts.contactsPending}
                  </p>
                ) : null}
              </div>

              <Link
                href={`/${locale}/contacts`}
                className="group mt-6 inline-flex items-center gap-2 text-sm font-bold text-brand-300"
              >
                {dict.common.contactUs}
                <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" aria-hidden />
              </Link>
            </div>

            <div className="rounded-[2rem] border border-ink-200 bg-card p-7 shadow-sm sm:p-8">
              <div className="flex items-center gap-2.5">
                <MapPin className="h-4 w-4 text-brand-600" aria-hidden />
                <h2 className="text-base font-extrabold text-ink-900">{dict.nav.branches}</h2>
              </div>
              {content.branches.length > 0 ? (
                <ul className="mt-4 grid gap-3">
                  {content.branches.slice(0, 3).map((branch) => (
                    <li key={branch.id} className="rounded-xl border border-ink-100 bg-ink-50/60 px-4 py-3">
                      <p className="text-sm font-bold text-ink-900">
                        {localizeBranchName(branch.name, locale)}
                      </p>
                      <p className="mt-1 text-xs text-ink-500">
                        {[branch.city, branch.address].filter(Boolean).join(', ') ||
                          dict.branches.addressPending}
                      </p>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-4 text-sm text-ink-500">{dict.branches.emptyText}</p>
              )}
              <Link
                href={`/${locale}/branches`}
                className="group mt-5 inline-flex items-center gap-2 text-sm font-bold text-brand-700"
              >
                {dict.nav.branches}
                <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" aria-hidden />
              </Link>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
