import type { Metadata } from 'next';
import { Newspaper } from 'lucide-react';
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
    title: `${dict.blog.title} — KADAMEDU`,
    description: dict.blog.subtitle,
    alternates: pageAlternates(locale, '/blog'),
  };
}

export default async function BlogPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale: rawLocale } = await params;
  const locale = (isLocale(rawLocale) ? rawLocale : 'ru') as Locale;
  const dict = getDictionary(locale);

  return (
    <>
      <PageHero eyebrow={dict.blog.badge} title={dict.blog.title} subtitle={dict.blog.subtitle} />
      <section className="container-page py-14 sm:py-20">
        <EmptyState
          icon={<Newspaper className="h-6 w-6" aria-hidden />}
          title={dict.blog.emptyTitle}
          text={dict.blog.emptyText}
          actionHref={`/${locale}/faq`}
          actionLabel={dict.nav.faq}
        />
      </section>
    </>
  );
}
