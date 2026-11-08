import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowRight, Clock, Mail, MapPin, MessageCircle, Navigation, Phone } from 'lucide-react';
import { EmptyState } from '@/components/empty-state';
import { PageHero } from '@/components/page-hero';
import { localizeBranchName } from '@/lib/content-i18n';
import { getDictionary, isLocale, localeAlternates, type Locale } from '@/lib/i18n';
import { formatPhoneForHref, getSiteContent, whatsappHref } from '@/lib/site';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const dict = getDictionary(locale);
  return {
    title: dict.meta.branches.title,
    description: dict.meta.branches.description,
    alternates: {
      canonical: `/${locale}/branches`,
      languages: localeAlternates('/branches'),
    },
  };
}

export default async function BranchesPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale: rawLocale } = await params;
  const locale = (isLocale(rawLocale) ? rawLocale : 'ru') as Locale;
  const dict = getDictionary(locale);
  const content = await getSiteContent();

  return (
    <>
      <PageHero
        eyebrow={dict.branches.badge}
        title={dict.branches.title}
        subtitle={dict.branches.subtitle}
      />

      <section className="container-page py-14 sm:py-20">
        {content.branches.length > 0 ? (
          <div className="grid gap-6 lg:grid-cols-2">
            {content.branches.map((branch) => {
              const name = localizeBranchName(branch.name, locale);
              const address = [branch.city, branch.address].filter(Boolean).join(', ');
              const mapUrl =
                branch.mapEmbedUrl ||
                (branch.lat != null && branch.lng != null
                  ? `https://www.google.com/maps?q=${branch.lat},${branch.lng}`
                  : '');
              const routeUrl =
                branch.routeUrl ||
                (branch.lat != null && branch.lng != null
                  ? `https://www.google.com/maps/dir/?api=1&destination=${branch.lat},${branch.lng}`
                  : '');
              const wa = branch.whatsapp ? whatsappHref(branch.whatsapp) : '';

              return (
                <article
                  key={branch.id}
                  className="overflow-hidden rounded-[2rem] border border-ink-200 bg-card shadow-sm"
                >
                  {branch.photos.length > 0 ? (
                    <div className="grid grid-cols-2 gap-1">
                      {branch.photos.slice(0, 2).map((photo, index) => (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          key={`${photo}-${index}`}
                          src={photo}
                          alt={name}
                          className="h-48 w-full object-cover"
                          loading="lazy"
                        />
                      ))}
                    </div>
                  ) : (
                    <div className="flex h-36 items-center justify-center bg-gradient-to-br from-brand-50 to-ink-100">
                      <span className="flex items-center gap-2 rounded-full bg-card px-4 py-2 text-sm font-bold text-brand-700 shadow-sm">
                        <MapPin className="h-4 w-4" aria-hidden />
                        {name}
                      </span>
                    </div>
                  )}

                  <div className="p-6 sm:p-8">
                    <h2 className="text-2xl font-extrabold text-ink-900">{name}</h2>

                    <dl className="mt-5 grid gap-3 text-sm">
                      <div className="flex items-start gap-3">
                        <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" aria-hidden />
                        <div>
                          <dt className="text-xs font-semibold uppercase tracking-wide text-ink-400">
                            {dict.common.address}
                          </dt>
                          <dd className="mt-0.5 font-semibold text-ink-800">
                            {address || dict.branches.addressPending}
                          </dd>
                        </div>
                      </div>
                      <div className="flex items-start gap-3">
                        <Clock className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" aria-hidden />
                        <div>
                          <dt className="text-xs font-semibold uppercase tracking-wide text-ink-400">
                            {dict.common.workHours}
                          </dt>
                          <dd className="mt-0.5 font-semibold text-ink-800">
                            {branch.workHours || dict.branches.hoursPending}
                          </dd>
                        </div>
                      </div>
                      <div className="flex items-start gap-3">
                        <Phone className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" aria-hidden />
                        <div>
                          <dt className="text-xs font-semibold uppercase tracking-wide text-ink-400">
                            {dict.common.phone}
                          </dt>
                          <dd className="mt-0.5 font-semibold text-ink-800">
                            {branch.phone ? (
                              <a href={formatPhoneForHref(branch.phone)} className="hover:text-brand-700">
                                {branch.phone}
                              </a>
                            ) : (
                              dict.branches.contactsPending
                            )}
                          </dd>
                        </div>
                      </div>
                      {branch.email ? (
                        <div className="flex items-start gap-3">
                          <Mail className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" aria-hidden />
                          <div>
                            <dt className="text-xs font-semibold uppercase tracking-wide text-ink-400">
                              {dict.common.email}
                            </dt>
                            <dd className="mt-0.5 font-semibold text-ink-800">
                              <a href={`mailto:${branch.email}`} className="hover:text-brand-700">
                                {branch.email}
                              </a>
                            </dd>
                          </div>
                        </div>
                      ) : null}
                    </dl>

                    <div className="mt-6 flex flex-wrap gap-2">
                      {mapUrl ? (
                        <a
                          href={mapUrl}
                          target="_blank"
                          rel="noreferrer noopener"
                          className="inline-flex items-center gap-2 rounded-full border border-ink-200 px-4 py-2 text-xs font-bold text-ink-700 transition hover:border-brand-200 hover:bg-brand-50 hover:text-brand-700"
                        >
                          <MapPin className="h-3.5 w-3.5" aria-hidden />
                          {dict.branches.map}
                        </a>
                      ) : null}
                      {routeUrl ? (
                        <a
                          href={routeUrl}
                          target="_blank"
                          rel="noreferrer noopener"
                          className="inline-flex items-center gap-2 rounded-full border border-ink-200 px-4 py-2 text-xs font-bold text-ink-700 transition hover:border-brand-200 hover:bg-brand-50 hover:text-brand-700"
                        >
                          <Navigation className="h-3.5 w-3.5" aria-hidden />
                          {dict.branches.route}
                        </a>
                      ) : null}
                      {wa ? (
                        <a
                          href={wa}
                          target="_blank"
                          rel="noreferrer noopener"
                          className="inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-4 py-2 text-xs font-bold text-emerald-800 transition hover:bg-emerald-100"
                        >
                          <MessageCircle className="h-3.5 w-3.5" aria-hidden />
                          WhatsApp
                        </a>
                      ) : null}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <EmptyState
            icon={<MapPin className="h-6 w-6" aria-hidden />}
            title={dict.branches.emptyTitle}
            text={dict.branches.emptyText}
            actionHref={`/${locale}/contacts#lead`}
            actionLabel={dict.common.bookTrial}
          />
        )}

        <div className="mt-10 flex flex-col items-start gap-4 rounded-3xl border border-amber-200 bg-amber-50 p-6 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm leading-relaxed text-amber-900">{dict.branches.note}</p>
          <Link
            href={`/${locale}/contacts#lead`}
            className="group inline-flex shrink-0 items-center gap-2 rounded-full bg-amber-900 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-amber-950"
          >
            {dict.common.details}
            <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" aria-hidden />
          </Link>
        </div>
      </section>
    </>
  );
}
