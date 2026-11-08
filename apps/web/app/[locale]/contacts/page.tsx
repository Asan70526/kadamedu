import type { Metadata } from 'next';
import Link from 'next/link';
import {
  ArrowRight,
  Camera,
  Clock,
  Mail,
  MapPin,
  MessageCircle,
  Phone,
  Send,
} from 'lucide-react';
import { LeadForm } from '@/components/lead-form';
import { PageHero } from '@/components/page-hero';
import { localizeBranchName, localizeCourse } from '@/lib/content-i18n';
import { getDictionary, isLocale, localeAlternates, type Locale } from '@/lib/i18n';
import {
  formatPhoneForHref,
  getSiteContent,
  instagramHref,
  telegramHref,
  whatsappHref,
} from '@/lib/site';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const dict = getDictionary(locale);
  return {
    title: dict.meta.contacts.title,
    description: dict.meta.contacts.description,
    alternates: {
      canonical: `/${locale}/contacts`,
      languages: localeAlternates('/contacts'),
    },
  };
}

export default async function ContactsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale: rawLocale } = await params;
  const locale = (isLocale(rawLocale) ? rawLocale : 'ru') as Locale;
  const dict = getDictionary(locale);
  const content = await getSiteContent();
  const settings = content.settings;

  const formCourses = content.courses.map((course) => {
    const localized = localizeCourse(course, locale);
    return { id: course.id, title: localized.title };
  });
  const formBranches = content.branches.map((branch) => ({
    id: branch.id,
    title: localizeBranchName(branch.name, locale),
  }));

  const wa = whatsappHref(settings.whatsapp);
  const tg = telegramHref(settings.telegram);
  const ig = instagramHref(settings.instagram);

  const hasAnyContact = Boolean(
    settings.phone ||
      settings.email ||
      settings.whatsapp ||
      settings.telegram ||
      settings.instagram ||
      settings.workHours ||
      settings.legalAddress,
  );

  return (
    <>
      <PageHero
        eyebrow={dict.contacts.badge}
        title={dict.contacts.title}
        subtitle={dict.contacts.subtitle}
      >
        <a
          href="#lead"
          className="group inline-flex items-center gap-2 rounded-full bg-brand-600 px-5 py-3 text-sm font-bold text-white transition hover:bg-brand-700"
        >
          {dict.common.bookTrial}
          <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" aria-hidden />
        </a>
      </PageHero>

      <section className="container-page py-14 sm:py-20">
        <div className="grid gap-10 lg:grid-cols-[0.9fr_1.1fr] lg:items-start">
          <div className="grid gap-5">
            <div className="rounded-[2rem] border border-ink-200 bg-card p-7 shadow-soft sm:p-8">
              <h2 className="text-xl font-extrabold text-ink-900">{dict.contacts.contactsTitle}</h2>

              {hasAnyContact ? (
                <ul className="mt-5 grid gap-3 text-sm">
                  {settings.phone ? (
                    <li>
                      <a
                        href={formatPhoneForHref(settings.phone)}
                        className="flex items-center justify-between gap-3 rounded-xl border border-ink-100 bg-ink-50/60 px-4 py-3 transition hover:border-brand-200 hover:bg-brand-50"
                      >
                        <span className="flex items-center gap-2 text-ink-500">
                          <Phone className="h-4 w-4 text-brand-600" aria-hidden />
                          {dict.common.phone}
                        </span>
                        <span className="font-bold text-ink-900">{settings.phone}</span>
                      </a>
                    </li>
                  ) : null}
                  {settings.email ? (
                    <li>
                      <a
                        href={`mailto:${settings.email}`}
                        className="flex items-center justify-between gap-3 rounded-xl border border-ink-100 bg-ink-50/60 px-4 py-3 transition hover:border-brand-200 hover:bg-brand-50"
                      >
                        <span className="flex items-center gap-2 text-ink-500">
                          <Mail className="h-4 w-4 text-brand-600" aria-hidden />
                          {dict.common.email}
                        </span>
                        <span className="font-bold text-ink-900">{settings.email}</span>
                      </a>
                    </li>
                  ) : null}
                  {settings.workHours ? (
                    <li className="flex items-center justify-between gap-3 rounded-xl border border-ink-100 bg-ink-50/60 px-4 py-3">
                      <span className="flex items-center gap-2 text-ink-500">
                        <Clock className="h-4 w-4 text-brand-600" aria-hidden />
                        {dict.common.workHours}
                      </span>
                      <span className="text-right font-bold text-ink-900">{settings.workHours}</span>
                    </li>
                  ) : null}
                  {settings.legalAddress ? (
                    <li className="flex items-center justify-between gap-3 rounded-xl border border-ink-100 bg-ink-50/60 px-4 py-3">
                      <span className="flex items-center gap-2 text-ink-500">
                        <MapPin className="h-4 w-4 text-brand-600" aria-hidden />
                        {dict.common.address}
                      </span>
                      <span className="text-right font-bold text-ink-900">{settings.legalAddress}</span>
                    </li>
                  ) : null}
                </ul>
              ) : (
                <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                  {dict.contacts.contactsPending}
                </p>
              )}

              <div className="mt-5 flex flex-wrap gap-2">
                {wa ? (
                  <a
                    href={wa}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-4 py-2 text-xs font-bold text-emerald-800 transition hover:bg-emerald-100"
                  >
                    <MessageCircle className="h-4 w-4" aria-hidden />
                    WhatsApp
                  </a>
                ) : null}
                {tg ? (
                  <a
                    href={tg}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="inline-flex items-center gap-2 rounded-full border border-sky-200 bg-sky-50 px-4 py-2 text-xs font-bold text-sky-800 transition hover:bg-sky-100"
                  >
                    <Send className="h-4 w-4" aria-hidden />
                    Telegram
                  </a>
                ) : null}
                {ig ? (
                  <a
                    href={ig}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="inline-flex items-center gap-2 rounded-full border border-pink-200 bg-pink-50 px-4 py-2 text-xs font-bold text-pink-800 transition hover:bg-pink-100"
                  >
                    <Camera className="h-4 w-4" aria-hidden />
                    Instagram
                  </a>
                ) : null}
              </div>
            </div>

            <div className="rounded-[2rem] border border-ink-200 bg-card p-7 shadow-sm sm:p-8">
              <h2 className="text-xl font-extrabold text-ink-900">{dict.contacts.branchesTitle}</h2>
              {content.branches.length > 0 ? (
                <ul className="mt-4 grid gap-3">
                  {content.branches.map((branch) => (
                    <li key={branch.id}>
                      <Link
                        href={`/${locale}/branches`}
                        className="group flex items-center justify-between gap-3 rounded-xl border border-ink-100 bg-ink-50/60 px-4 py-3 transition hover:border-brand-200 hover:bg-brand-50"
                      >
                        <div>
                          <p className="text-sm font-bold text-ink-900">
                            {localizeBranchName(branch.name, locale)}
                          </p>
                          <p className="mt-0.5 text-xs text-ink-500">
                            {[branch.city, branch.address].filter(Boolean).join(', ') ||
                              dict.branches.addressPending}
                          </p>
                        </div>
                        <ArrowRight
                          className="h-4 w-4 shrink-0 text-ink-300 transition group-hover:translate-x-0.5 group-hover:text-brand-600"
                          aria-hidden
                        />
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-4 text-sm text-ink-500">{dict.branches.emptyText}</p>
              )}
            </div>

            <div className="rounded-[2rem] border border-ink-200 bg-card p-7 shadow-sm sm:p-8">
              <h2 className="text-xl font-extrabold text-ink-900">{dict.contacts.legalTitle}</h2>
              <div className="mt-4 grid gap-2 text-sm text-ink-500">
                {settings.bin ? (
                  <p>
                    <span className="font-semibold text-ink-700">БИН:</span> {settings.bin}
                  </p>
                ) : null}
                {settings.legalAddress ? (
                  <p>
                    <span className="font-semibold text-ink-700">{dict.common.address}:</span>{' '}
                    {settings.legalAddress}
                  </p>
                ) : null}
                {!settings.bin && !settings.legalAddress ? (
                  <p className="rounded-xl border border-ink-100 bg-ink-50 px-4 py-3">
                    {dict.contacts.legalPending}
                  </p>
                ) : null}
              </div>
            </div>
          </div>

          <div id="lead" className="scroll-mt-24">
            <LeadForm
              locale={locale}
              dict={dict}
              courses={formCourses}
              branches={formBranches}
              title={dict.contacts.formTitle}
              subtitle={dict.contacts.formSubtitle}
            />
          </div>
        </div>
      </section>
    </>
  );
}
