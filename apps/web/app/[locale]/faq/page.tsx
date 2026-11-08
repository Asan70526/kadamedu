import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowRight, HelpCircle } from 'lucide-react';
import { EmptyState } from '@/components/empty-state';
import { FaqAccordion } from '@/components/faq-accordion';
import { PageHero } from '@/components/page-hero';
import { localizeFaq } from '@/lib/content-i18n';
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
    title: dict.meta.faq.title,
    description: dict.meta.faq.description,
    alternates: {
      canonical: `/${locale}/faq`,
      languages: localeAlternates('/faq'),
    },
  };
}

export default async function FaqPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale: rawLocale } = await params;
  const locale = (isLocale(rawLocale) ? rawLocale : 'ru') as Locale;
  const dict = getDictionary(locale);
  const content = await getSiteContent();
  const faq = content.faq.map((item) => localizeFaq(item, locale));

  const categories = Array.from(new Set(faq.map((item) => item.category).filter(Boolean)));

  return (
    <>
      <PageHero eyebrow={dict.faq.badge} title={dict.faq.title} subtitle={dict.faq.subtitle} />

      <section className="container-page py-14 sm:py-20">
        <div className="grid gap-8 lg:grid-cols-[1.2fr_0.8fr] lg:items-start">
          <div>
            {faq.length > 0 ? (
              <div className="grid gap-8">
                {(categories.length > 0 ? categories : ['']).map((category) => {
                  const items = category ? faq.filter((item) => item.category === category) : faq;
                  if (items.length === 0) return null;
                  return (
                    <div key={category || 'all'}>
                      {category ? (
                        <h2 className="mb-3 text-xs font-bold uppercase tracking-[0.16em] text-ink-400">
                          {category}
                        </h2>
                      ) : null}
                      <FaqAccordion items={items} />
                    </div>
                  );
                })}
              </div>
            ) : (
              <EmptyState
                icon={<HelpCircle className="h-6 w-6" aria-hidden />}
                title={dict.faq.emptyTitle}
                text={dict.faq.emptyText}
                actionHref={`/${locale}/contacts#lead`}
                actionLabel={dict.common.contactUs}
              />
            )}
          </div>

          <div className="surface-inverse rounded-[2rem] p-7 text-white shadow-soft sm:p-8">
            <h2 className="text-2xl font-extrabold">{dict.faq.ctaTitle}</h2>
            <p className="mt-2 text-sm leading-relaxed text-ink-300">{dict.faq.ctaText}</p>
            <Link
              href={`/${locale}/contacts#lead`}
              className="group mt-6 inline-flex items-center gap-2 rounded-full bg-card px-5 py-3 text-sm font-bold text-ink-900 transition hover:bg-brand-50"
            >
              {dict.common.bookTrial}
              <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" aria-hidden />
            </Link>
          </div>
        </div>
      </section>
    </>
  );
}
