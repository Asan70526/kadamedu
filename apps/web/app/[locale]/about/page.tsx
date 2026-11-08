import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowRight, Check, ShieldCheck, Sparkles } from 'lucide-react';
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
    title: dict.meta.about.title,
    description: dict.meta.about.description,
    alternates: { canonical: `/${locale}/about`, languages: localeAlternates('/about') },
  };
}

export default async function AboutPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale: rawLocale } = await params;
  const locale = (isLocale(rawLocale) ? rawLocale : 'ru') as Locale;
  const dict = getDictionary(locale);

  return (
    <>
      <PageHero eyebrow={dict.about.badge} title={dict.about.title} subtitle={dict.about.lead} />

      <section className="container-page py-16 sm:py-20">
        <div className="grid gap-8 lg:grid-cols-[1.05fr_0.95fr] lg:items-stretch">
          <div className="rounded-[2rem] border border-ink-200 bg-card p-8 shadow-soft sm:p-10">
            <span className="eyebrow">{dict.about.missionTitle}</span>
            <p className="mt-6 text-lg leading-relaxed text-ink-700">{dict.about.missionText}</p>
            <p className="mt-4 text-sm leading-relaxed text-ink-500">
              {dict.about.honestyText}
            </p>
          </div>

          <div className="rounded-[2rem] bg-gradient-to-br from-brand-600 to-brand-800 p-8 text-white shadow-lift sm:p-10">
            <span className="text-[0.68rem] font-bold uppercase tracking-[0.16em] text-brand-200">
              {dict.about.honestyTitle}
            </span>
            <div className="mt-6 flex items-start gap-4 rounded-2xl border border-white/15 bg-card/10 p-5">
              <ShieldCheck className="mt-0.5 h-6 w-6 shrink-0 text-brand-200" aria-hidden />
              <p className="text-sm leading-relaxed text-white/90">{dict.about.honestyText}</p>
            </div>
            <div className="mt-6 flex items-start gap-4 rounded-2xl border border-white/15 bg-card/10 p-5">
              <Sparkles className="mt-0.5 h-6 w-6 shrink-0 text-brand-200" aria-hidden />
              <p className="text-sm leading-relaxed text-white/90">{dict.teachers.privacyText}</p>
            </div>
          </div>
        </div>
      </section>

      <section className="container-page pb-16 sm:pb-20">
        <div className="flex flex-col gap-3">
          <span className="eyebrow">{dict.about.principlesTitle}</span>
          <h2 className="max-w-2xl text-3xl font-extrabold text-ink-900 sm:text-4xl">
            {dict.home.aboutTitle}
          </h2>
        </div>
        <div className="mt-10 grid gap-4 sm:grid-cols-3">
          {dict.about.principles.map((principle, index) => (
            <div key={principle.title} className="rounded-3xl border border-ink-200 bg-card p-6 shadow-sm">
              <span className="flex h-10 w-10 items-center justify-center rounded-full bg-brand-50 text-sm font-extrabold text-brand-700">
                {String(index + 1).padStart(2, '0')}
              </span>
              <h3 className="mt-5 text-base font-extrabold text-ink-900">{principle.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-ink-500">{principle.text}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="container-page pb-16 sm:pb-20">
        <div className="panel-soft rounded-[2.5rem] border border-ink-200 p-7 sm:p-10 lg:p-14">
          <div className="grid gap-10 lg:grid-cols-[0.8fr_1.2fr]">
            <div>
              <span className="eyebrow">{dict.home.processTitle}</span>
              <h2 className="mt-5 text-3xl font-extrabold text-ink-900">{dict.about.processTitle}</h2>
              <p className="mt-3 text-sm leading-relaxed text-ink-500">{dict.home.processSubtitle}</p>
            </div>
            <ol className="grid gap-3">
              {dict.about.steps.map((step, index) => (
                <li key={step.title} className="flex gap-4 rounded-2xl border border-ink-100 bg-card p-5 shadow-sm">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-600 text-sm font-extrabold text-white">
                    {index + 1}
                  </span>
                  <div>
                    <h3 className="text-sm font-extrabold text-ink-900">{step.title}</h3>
                    <p className="mt-1 text-sm leading-relaxed text-ink-500">{step.text}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </section>

      <section className="container-page pb-16 sm:pb-20">
        <div className="surface-inverse grid gap-6 rounded-[2rem] p-8 text-white sm:p-10 lg:grid-cols-[1fr_auto] lg:items-center">
          <div>
            <h2 className="text-2xl font-extrabold sm:text-3xl">{dict.about.ctaTitle}</h2>
            <p className="mt-2 text-sm leading-relaxed text-ink-300">{dict.about.ctaText}</p>
            <ul className="mt-5 grid gap-2">
              {dict.home.aboutPoints.map((point) => (
                <li key={point} className="flex items-center gap-2 text-sm text-ink-200">
                  <Check className="h-4 w-4 text-brand-300" aria-hidden />
                  {point}
                </li>
              ))}
            </ul>
          </div>
          <Link
            href={`/${locale}/contacts#lead`}
            className="group inline-flex items-center justify-center gap-2 rounded-full bg-card px-6 py-3.5 text-sm font-bold text-ink-900 transition hover:bg-brand-50"
          >
            {dict.common.bookTrial}
            <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" aria-hidden />
          </Link>
        </div>
      </section>
    </>
  );
}
