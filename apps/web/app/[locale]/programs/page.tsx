import { Suspense } from 'react';
import type { Metadata } from 'next';
import { GroupsCatalogPage } from '@/components/groups-catalog-page';
import { localizeCourse } from '@/lib/content-i18n';
import { fetchLiveOrDemoGroupsOverview } from '@/lib/groups-catalog';
import { getDictionary, isLocale, pageAlternates, type Locale } from '@/lib/i18n';
import { API_URL, getSiteContent } from '@/lib/site';

export const dynamic = 'force-dynamic';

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
    alternates: pageAlternates(locale, '/programs'),
  };
}

export default async function ProgramsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale: rawLocale } = await params;
  const locale = (isLocale(rawLocale) ? rawLocale : 'ru') as Locale;
  const dict = getDictionary(locale);
  const [content, overview] = await Promise.all([
    getSiteContent(),
    fetchLiveOrDemoGroupsOverview(API_URL),
  ]);
  const courses = content.courses.map((course) => localizeCourse(course, locale));

  return (
    <Suspense
      fallback={
        <div className="container-page py-14">
          <div className="h-10 w-72 animate-pulse rounded-2xl bg-ink-100" />
          <div className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 4 }).map((_, index) => (
              <div key={index} className="h-28 animate-pulse rounded-3xl bg-ink-100" />
            ))}
          </div>
          <div className="mt-8 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {Array.from({ length: 6 }).map((_, index) => (
              <div key={index} className="h-56 animate-pulse rounded-3xl bg-ink-100" />
            ))}
          </div>
        </div>
      }
    >
      <GroupsCatalogPage
        locale={locale}
        dict={dict}
        courses={courses}
        overview={overview}
      />
    </Suspense>
  );
}
