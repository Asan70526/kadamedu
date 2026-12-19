import type { Metadata } from 'next';
import { FolderKanban } from 'lucide-react';
import { EmptyState } from '@/components/empty-state';
import { PageHero } from '@/components/page-hero';
import { getDictionary, isLocale, pageAlternates, type Locale } from '@/lib/i18n';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const dict = getDictionary(locale);
  return {
    title: `${dict.projects.title} — KADAMEDU`,
    description: dict.projects.subtitle,
    alternates: pageAlternates(locale, '/projects'),
  };
}

export default async function ProjectsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale: rawLocale } = await params;
  const locale = (isLocale(rawLocale) ? rawLocale : 'ru') as Locale;
  const dict = getDictionary(locale);

  return (
    <>
      <PageHero
        eyebrow={dict.projects.badge}
        title={dict.projects.title}
        subtitle={dict.projects.subtitle}
      />
      <section className="container-page py-14 sm:py-20">
        <EmptyState
          icon={<FolderKanban className="h-6 w-6" aria-hidden />}
          title={dict.projects.emptyTitle}
          text={dict.projects.emptyText}
          actionHref={`/${locale}/contacts#lead`}
          actionLabel={dict.common.bookTrial}
        />
      </section>
    </>
  );
}
