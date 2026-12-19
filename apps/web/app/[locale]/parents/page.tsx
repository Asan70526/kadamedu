import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowRight, CalendarDays, FolderKanban, Newspaper, Compass } from 'lucide-react';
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
    title: `${dict.parents.title} — KADAMEDU`,
    description: dict.parents.subtitle,
    alternates: pageAlternates(locale, '/parents'),
  };
}

export default async function ParentsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale: rawLocale } = await params;
  const locale = (isLocale(rawLocale) ? rawLocale : 'ru') as Locale;
  const dict = getDictionary(locale);

  const cards = [
    { href: '/quiz', title: dict.quiz.title, text: dict.quiz.subtitle, icon: Compass },
    { href: '/projects', title: dict.projects.title, text: dict.projects.subtitle, icon: FolderKanban },
    { href: '/events', title: dict.events.title, text: dict.events.subtitle, icon: CalendarDays },
    { href: '/blog', title: dict.blog.title, text: dict.blog.subtitle, icon: Newspaper },
  ];

  return (
    <>
      <PageHero
        eyebrow={dict.parents.badge}
        title={dict.parents.title}
        subtitle={dict.parents.subtitle}
      />
      <section className="container-page py-14 sm:py-20">
        <div className="grid gap-4 md:grid-cols-2">
          {cards.map((card) => (
            <Link
              key={card.href}
              href={`/${locale}${card.href}`}
              className="group rounded-3xl border border-ink-200 bg-card p-6 shadow-sm transition hover:-translate-y-0.5 hover:border-brand-200 hover:shadow-soft"
            >
              <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-brand-50 text-brand-700">
                <card.icon className="h-5 w-5" aria-hidden />
              </span>
              <h2 className="mt-4 text-lg font-extrabold text-ink-900">{card.title}</h2>
              <p className="mt-2 text-sm leading-relaxed text-ink-500">{card.text}</p>
              <span className="mt-5 inline-flex items-center gap-1.5 text-sm font-bold text-brand-700">
                {dict.common.learnMore}
                <ArrowRight className="h-3.5 w-3.5 transition group-hover:translate-x-0.5" aria-hidden />
              </span>
            </Link>
          ))}
        </div>
      </section>
    </>
  );
}
