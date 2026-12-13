import type { Metadata } from 'next';
import { CalendarDays } from 'lucide-react';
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
    title: `${dict.events.title} — KADAMEDU`,
    description: dict.events.subtitle,
    alternates: pageAlternates(locale, '/events'),
  };
}

export default async function EventsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale: rawLocale } = await params;
  const locale = (isLocale(rawLocale) ? rawLocale : 'ru') as Locale;
  const dict = getDictionary(locale);

  return (
    <>
      <PageHero
        eyebrow={dict.events.badge}
        title={dict.events.title}
        subtitle={dict.events.subtitle}
      />
      <section className="container-page py-14 sm:py-20">
        <EmptyState
          icon={<CalendarDays className="h-6 w-6" aria-hidden />}
          title={dict.events.emptyTitle}
          text={dict.events.emptyText}
          actionHref={`/${locale}/contacts#lead`}
          actionLabel={dict.common.bookTrial}
        />
      </section>
    </>
  );
}
