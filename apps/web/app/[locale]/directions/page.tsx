import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowRight, Compass } from 'lucide-react';
import { CourseCard } from '@/components/course-card';
import { EmptyState } from '@/components/empty-state';
import { PageHero } from '@/components/page-hero';
import { localizeCourse } from '@/lib/content-i18n';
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
    title: dict.meta.directions.title,
    description: dict.meta.directions.description,
    alternates: {
      canonical: `/${locale}/directions`,
      languages: localeAlternates('/directions'),
    },
  };
}

export default async function DirectionsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale: rawLocale } = await params;
  const locale = (isLocale(rawLocale) ? rawLocale : 'ru') as Locale;
  const dict = getDictionary(locale);
  const content = await getSiteContent();
  const courses = content.courses.map((course) => localizeCourse(course, locale));

  return (
    <>
      <PageHero
        eyebrow={dict.directions.badge}
        title={dict.directions.title}
        subtitle={dict.directions.subtitle}
      >
        <Link
          href={`/${locale}/contacts#lead`}
          className="group inline-flex items-center gap-2 rounded-full bg-brand-600 px-5 py-3 text-sm font-bold text-white transition hover:bg-brand-700"
        >
          {dict.common.bookTrial}
          <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" aria-hidden />
        </Link>
      </PageHero>

      <section className="container-page py-14 sm:py-20">
        {courses.length > 0 ? (
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {courses.map((course) => (
              <CourseCard key={course.id} course={course} locale={locale} dict={dict} />
            ))}
          </div>
        ) : (
          <EmptyState
            icon={<Compass className="h-6 w-6" aria-hidden />}
            title={dict.directions.emptyTitle}
            text={dict.directions.emptyText}
            actionHref={`/${locale}/contacts#lead`}
            actionLabel={dict.common.bookTrial}
          />
        )}
      </section>
    </>
  );
}
