import type { Metadata } from 'next';
import Image from 'next/image';
import { Mail, MapPin, MessageCircle, Navigation, Phone } from 'lucide-react';
import { BranchMapEmbed } from '@/components/branch-map-embed';
import { BranchOpenStatus } from '@/components/branch-open-status';
import { EmptyState } from '@/components/empty-state';
import { PageHero } from '@/components/page-hero';
import { localizeBranch } from '@/lib/content-i18n';
import { PUBLIC_BRANCHES } from '@/lib/groups-catalog';
import { getDictionary, isLocale, pageAlternates, type Locale } from '@/lib/i18n';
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
    alternates: pageAlternates(locale, '/branches'),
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

      <section className="container-page py-16 sm:py-24">
        {content.branches.length > 0 ? (
          <div className="grid gap-10 xl:grid-cols-2 xl:gap-12">
            {content.branches.map((raw) => {
              const branch = localizeBranch(raw, locale);
              const name = branch.name;
              const address = [branch.city, branch.address].filter(Boolean).join(', ');
              const known = PUBLIC_BRANCHES.find((item) => item.slug === branch.slug);
              const mapUrl =
                known?.mapSearchUrl ||
                branch.mapEmbedUrl ||
                (branch.lat != null && branch.lng != null
                  ? `https://www.google.com/maps?q=${branch.lat},${branch.lng}`
                  : '');
              const routeUrl =
                known?.routeUrl ||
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
                        <div key={`${photo}-${index}`} className="relative h-48 w-full">
                          <Image
                            src={photo}
                            alt={name}
                            fill
                            sizes="(max-width: 768px) 50vw, 400px"
                            className="object-cover"
                            loading="lazy"
                          />
                        </div>
                      ))}
                    </div>
                  ) : null}

                  <div className="p-7 sm:p-9">
                    <h2 className="text-2xl font-extrabold text-ink-900 sm:text-3xl">{name}</h2>

                    <dl className="mt-7 grid gap-6 text-sm">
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
                      <div>
                        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-400">
                          {dict.common.workHours}
                        </p>
                        <BranchOpenStatus dict={dict} />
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

                    <div className="mt-8 flex flex-wrap gap-3">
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

        <section className="mt-20">
          <h2 className="text-2xl font-extrabold text-ink-900">{dict.groups.mapTitle}</h2>
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-ink-500">{dict.groups.mapNote}</p>
          <div className="mt-8 grid gap-8 xl:grid-cols-2">
            {PUBLIC_BRANCHES.map((branch) => (
              <BranchMapEmbed
                key={branch.slug}
                title={branch.shortName}
                brandLabel={branch.brandLabel}
                address={`${branch.city}, ${branch.address}`}
                lat={branch.lat}
                lng={branch.lng}
                zoom={branch.mapZoom}
                firmUrl={branch.mapSearchUrl}
                openLabel={dict.branches.map}
              />
            ))}
          </div>
        </section>
      </section>
    </>
  );
}
