import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowRight, ShieldCheck, UserRound } from 'lucide-react';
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
    title: dict.meta.teachers.title,
    description: dict.meta.teachers.description,
    alternates: {
      canonical: `/${locale}/teachers`,
      languages: localeAlternates('/teachers'),
    },
  };
}

export default async function TeachersPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale: rawLocale } = await params;
  const locale = (isLocale(rawLocale) ? rawLocale : 'ru') as Locale;
  const dict = getDictionary(locale);
  const content = await getSiteContent();

  return (
    <>
      <PageHero
        eyebrow={dict.teachers.badge}
        title={dict.teachers.title}
        subtitle={dict.teachers.subtitle}
      />

      <section className="container-page py-14 sm:py-20">
        {content.teachers.length > 0 ? (
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {content.teachers.map((teacher) => (
              <article
                key={teacher.id}
                className="overflow-hidden rounded-3xl border border-ink-200 bg-card shadow-sm"
              >
                <div className="relative aspect-[4/3] bg-gradient-to-br from-brand-50 to-ink-100">
                  {teacher.photo ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={teacher.photo}
                      alt={teacher.name}
                      className="h-full w-full object-cover"
                      loading="lazy"
                    />
                  ) : (
                    <div className="flex h-full items-center justify-center">
                      <span className="flex h-20 w-20 items-center justify-center rounded-full bg-card text-brand-600 shadow-sm">
                        <UserRound className="h-9 w-9" aria-hidden />
                      </span>
                    </div>
                  )}
                </div>
                <div className="p-6">
                  <h2 className="text-lg font-extrabold text-ink-900">{teacher.name}</h2>
                  {teacher.specialization ? (
                    <p className="mt-1 text-xs font-bold uppercase tracking-[0.12em] text-brand-600">
                      {teacher.specialization}
                    </p>
                  ) : null}
                  {teacher.experienceYears ? (
                    <p className="mt-3 text-sm text-ink-500">
                      {dict.teachers.experience}: {teacher.experienceYears} {dict.teachers.years}
                    </p>
                  ) : null}
                  {teacher.bio ? (
                    <p className="mt-3 text-sm leading-relaxed text-ink-500">{teacher.bio}</p>
                  ) : null}
                  {teacher.courses && teacher.courses.length > 0 ? (
                    <div className="mt-4 flex flex-wrap gap-1.5">
                      {teacher.courses.map((course) => (
                        <span
                          key={course.id}
                          className="rounded-full bg-ink-50 px-2.5 py-1 text-[0.7rem] font-semibold text-ink-600"
                        >
                          {course.title}
                        </span>
                      ))}
                    </div>
                  ) : null}
                </div>
              </article>
            ))}
          </div>
        ) : (
          <div className="grid gap-6">
            <EmptyState
              icon={<UserRound className="h-6 w-6" aria-hidden />}
              title={dict.teachers.emptyTitle}
              text={dict.teachers.emptyText}
              actionHref={`/${locale}/contacts#lead`}
              actionLabel={dict.common.contactUs}
            />
            <div className="flex items-start gap-4 rounded-3xl border border-brand-100 bg-brand-50/60 p-6">
              <ShieldCheck className="mt-0.5 h-6 w-6 shrink-0 text-brand-700" aria-hidden />
              <div>
                <h2 className="text-base font-extrabold text-ink-900">{dict.teachers.privacyTitle}</h2>
                <p className="mt-1 text-sm leading-relaxed text-ink-500">{dict.teachers.privacyText}</p>
              </div>
            </div>
          </div>
        )}

        <div className="surface-inverse mt-12 flex flex-col items-start gap-4 rounded-3xl p-8 text-white sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-xl font-extrabold">{dict.about.ctaTitle}</h2>
            <p className="mt-1 text-sm text-ink-300">{dict.about.ctaText}</p>
          </div>
          <Link
            href={`/${locale}/contacts#lead`}
            className="group inline-flex shrink-0 items-center gap-2 rounded-full bg-card px-5 py-3 text-sm font-bold text-ink-900 transition hover:bg-brand-50"
          >
            {dict.common.bookTrial}
            <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" aria-hidden />
          </Link>
        </div>
      </section>
    </>
  );
}
