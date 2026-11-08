import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowRight, MessageSquareQuote, Star } from 'lucide-react';
import { EmptyState } from '@/components/empty-state';
import { PageHero } from '@/components/page-hero';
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
    title: dict.meta.reviews.title,
    description: dict.meta.reviews.description,
    alternates: {
      canonical: `/${locale}/reviews`,
      languages: localeAlternates('/reviews'),
    },
  };
}

export default async function ReviewsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale: rawLocale } = await params;
  const locale = (isLocale(rawLocale) ? rawLocale : 'ru') as Locale;
  const dict = getDictionary(locale);
  const content = await getSiteContent();

  return (
    <>
      <PageHero
        eyebrow={dict.reviews.badge}
        title={dict.reviews.title}
        subtitle={dict.reviews.subtitle}
      />

      <section className="container-page py-14 sm:py-20">
        {content.testimonials.length > 0 ? (
          <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
            {content.testimonials.map((review) => (
              <article
                key={review.id}
                className="flex h-full flex-col rounded-3xl border border-ink-200 bg-card p-6 shadow-sm"
              >
                <div className="flex items-center gap-1 text-amber-500" aria-label={`${review.rating} / 5`}>
                  {Array.from({ length: 5 }, (_, index) => (
                    <Star
                      key={index}
                      className={`h-4 w-4 ${index < review.rating ? 'fill-current' : 'text-ink-200'}`}
                      aria-hidden
                    />
                  ))}
                </div>
                <blockquote className="mt-4 flex-1 text-sm leading-relaxed text-ink-600">
                  «{review.text}»
                </blockquote>
                <div className="mt-5 border-t border-ink-100 pt-4">
                  <p className="text-sm font-extrabold text-ink-900">{review.authorName}</p>
                  {review.childName ? (
                    <p className="mt-0.5 text-xs text-ink-400">{review.childName}</p>
                  ) : null}
                  {review.branch ? (
                    <p className="mt-1 text-xs font-semibold text-brand-600">{review.branch.name}</p>
                  ) : null}
                </div>
              </article>
            ))}
          </div>
        ) : (
          <div className="grid gap-6">
            <EmptyState
              icon={<MessageSquareQuote className="h-6 w-6" aria-hidden />}
              title={dict.reviews.emptyTitle}
              text={dict.reviews.emptyText}
              actionHref={`/${locale}/contacts#lead`}
              actionLabel={dict.common.contactUs}
            />
            <div className="flex flex-col items-start gap-4 rounded-3xl border border-brand-100 bg-brand-50/60 p-6 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm leading-relaxed text-ink-600">{dict.reviews.note}</p>
              <Link
                href={`/${locale}/contacts`}
                className="group inline-flex shrink-0 items-center gap-2 rounded-full bg-brand-600 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-brand-700"
              >
                {dict.common.write}
                <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" aria-hidden />
              </Link>
            </div>
          </div>
        )}
      </section>
    </>
  );
}
