import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { PageHero } from '@/components/page-hero';
import { getDictionary, isLocale, localeAlternates, type Locale } from '@/lib/i18n';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const dict = getDictionary(locale);
  return {
    title: dict.meta.privacy.title,
    description: dict.meta.privacy.description,
    alternates: {
      canonical: `/${locale}/privacy`,
      languages: localeAlternates('/privacy'),
    },
  };
}

export default async function PrivacyPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale: rawLocale } = await params;
  const locale = (isLocale(rawLocale) ? rawLocale : 'ru') as Locale;
  const dict = getDictionary(locale);

  return (
    <>
      <PageHero eyebrow={dict.common.privacy} title={dict.privacy.title} subtitle={dict.privacy.intro} />

      <section className="container-page py-14 sm:py-20">
        <div className="mx-auto max-w-3xl">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-ink-400">
            {dict.privacy.updated}: {new Date().toLocaleDateString(locale === 'kk' ? 'kk-KZ' : locale === 'en' ? 'en' : 'ru-KZ')}
          </p>

          <div className="mt-8 grid gap-8">
            {dict.privacy.sections.map((section, index) => (
              <section key={section.title}>
                <h2 className="text-lg font-extrabold text-ink-900">
                  {index + 1}. {section.title}
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-ink-600">{section.text}</p>
              </section>
            ))}
          </div>

          <div className="mt-12 rounded-2xl border border-ink-200 bg-ink-50 p-6">
            <p className="text-sm leading-relaxed text-ink-600">{dict.contacts.contactsPending}</p>
            <Link
              href={`/${locale}/contacts`}
              className="group mt-4 inline-flex items-center gap-2 text-sm font-bold text-brand-700"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden />
              {dict.common.contactUs}
            </Link>
          </div>
        </div>
      </section>
    </>
  );
}
