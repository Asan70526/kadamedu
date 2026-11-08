import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowRight, BookOpen } from 'lucide-react';
import { EmptyState } from '@/components/empty-state';
import { PageHero } from '@/components/page-hero';
import { ProgramCard } from '@/components/program-card';
import { localizeCourse, localizeProgram } from '@/lib/content-i18n';
import { getDictionary, isLocale, localeAlternates, type Locale } from '@/lib/i18n';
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
    title: dict.meta.programs.title,
    description: dict.meta.programs.description,
    alternates: {
      canonical: `/${locale}/programs`,
      languages: localeAlternates('/programs'),
    },
  };
}

export default async function ProgramsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale: rawLocale } = await params;
  const locale = (isLocale(rawLocale) ? rawLocale : 'ru') as Locale;
  const dict = getDictionary(locale);
  const content = await getSiteContent();

  const courses = content.courses
    .map((course) => localizeCourse(course, locale))
    .filter((course) => course.programs.length > 0);

  return (
    <>
      <PageHero
        eyebrow={dict.programs.badge}
        title={dict.programs.title}
        subtitle={dict.programs.subtitle}
      >
        <Link
          href={`/${locale}/contacts#lead`}
          className="group inline-flex items-center gap-2 rounded-full bg-brand-600 px-5 py-3 text-sm font-bold text-white transition hover:bg-brand-700"
        >
          {dict.common.details}
          <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" aria-hidden />
        </Link>
      </PageHero>

      <section className="container-page py-14 sm:py-20">
        {courses.length > 0 ? (
          <div className="grid gap-14">
            {courses.map((course) => (
              <div key={course.id}>
                <div className="flex flex-col gap-3 border-b border-ink-100 pb-5 sm:flex-row sm:items-end sm:justify-between">
                  <div>
                    <Link
                      href={`/${locale}/directions/${course.slug}`}
                      className="text-xs font-bold uppercase tracking-[0.14em] text-brand-600 transition hover:text-brand-800"
                    >
                      {dict.nav.directions}
                    </Link>
                    <h2 className="mt-2 text-2xl font-extrabold text-ink-900">{course.title}</h2>
                  </div>
                  <p className="max-w-lg text-sm text-ink-500">{course.shortDescription}</p>
                </div>
                <div className="mt-6 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                  {course.programs.map((program) => (
                    <ProgramCard
                      key={program.id}
                      program={localizeProgram(program, locale)}
                      locale={locale}
                      dict={dict}
                    />
                  ))}
                </div>
              </div>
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
      </section>
    </>
  );
}
