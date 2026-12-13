import Link from 'next/link';
import { Clock, Mail, MapPin, Phone } from 'lucide-react';
import { BrandLogo } from '@/components/brand-logo';
import { SocialLinks } from '@/components/social-links';
import type { Dictionary, Locale } from '@/lib/i18n';
import type { SiteSettings } from '@/lib/types';
import { formatPhoneForHref } from '@/lib/site';

interface SiteFooterProps {
  locale: Locale;
  dict: Dictionary;
  settings: SiteSettings;
}

export function SiteFooter({ locale, dict, settings }: SiteFooterProps) {
  const year = new Date().getFullYear();

  const nav = [
    { label: dict.nav.home, path: '' },
    { label: dict.nav.directions, path: '/directions' },
    { label: dict.nav.programs, path: '/programs' },
    { label: dict.nav.parents, path: '/parents' },
    { label: dict.quiz.title, path: '/quiz' },
    { label: dict.nav.teachers, path: '/teachers' },
    { label: dict.nav.branches, path: '/branches' },
    { label: dict.nav.reviews, path: '/reviews' },
    { label: dict.nav.faq, path: '/faq' },
    { label: dict.nav.contacts, path: '/contacts' },
  ];

  const hasContacts = Boolean(
    settings.phone ||
      settings.email ||
      settings.workHours ||
      settings.whatsapp ||
      settings.telegram ||
      settings.instagram,
  );

  return (
    <footer className="surface-inverse mt-24 text-white/70">
      <div className="container-page grid gap-12 py-16 md:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1fr]">
        <div>
          <Link href={`/${locale}`} className="flex items-center gap-3" aria-label={settings.orgName}>
            <BrandLogo size={40} />
            <span className="text-lg font-extrabold tracking-tight text-white">{settings.orgName}</span>
          </Link>
          <p className="mt-5 max-w-xs text-sm leading-relaxed text-white/55">{dict.footer.about}</p>
        </div>

        <div>
          <h2 className="text-xs font-bold uppercase tracking-[0.16em] text-white/45">
            {dict.footer.navigation}
          </h2>
          <ul className="mt-5 grid gap-2.5 text-sm">
            {nav.map((item) => (
              <li key={item.path}>
                <Link
                  href={`/${locale}${item.path}`}
                  className="transition hover:text-white"
                >
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </div>

        <div>
          <h2 className="text-xs font-bold uppercase tracking-[0.16em] text-white/45">
            {dict.footer.contacts}
          </h2>
          {hasContacts ? (
            <ul className="mt-5 grid gap-3 text-sm">
              {settings.phone ? (
                <li>
                  <a
                    href={formatPhoneForHref(settings.phone)}
                    className="flex items-start gap-2.5 transition hover:text-white"
                  >
                    <Phone className="mt-0.5 h-4 w-4 shrink-0 text-brand-400" aria-hidden />
                    {settings.phone}
                  </a>
                </li>
              ) : null}
              {settings.email ? (
                <li>
                  <a
                    href={`mailto:${settings.email}`}
                    className="flex items-start gap-2.5 transition hover:text-white"
                  >
                    <Mail className="mt-0.5 h-4 w-4 shrink-0 text-brand-400" aria-hidden />
                    {settings.email}
                  </a>
                </li>
              ) : null}
              <li className="flex items-start gap-2.5">
                <Clock className="mt-0.5 h-4 w-4 shrink-0 text-brand-400" aria-hidden />
                <span>
                  {dict.branches.scheduleWeekdays} 09:00–18:00
                  <br />
                  {dict.branches.scheduleWeekend}: {dict.branches.dayOff}
                </span>
              </li>
              {settings.legalAddress ? (
                <li className="flex items-start gap-2.5">
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-brand-400" aria-hidden />
                  {settings.legalAddress}
                </li>
              ) : null}
            </ul>
          ) : (
            <p className="mt-5 text-sm leading-relaxed text-white/45">{dict.footer.contactsPending}</p>
          )}

          <SocialLinks
            whatsapp={settings.whatsapp}
            telegram={settings.telegram}
            instagram={settings.instagram}
            variant="dark"
            className="mt-5"
          />
        </div>

        <div>
          <h2 className="text-xs font-bold uppercase tracking-[0.16em] text-white/45">
            {dict.footer.legal}
          </h2>
          <ul className="mt-5 grid gap-2.5 text-sm">
            <li>
              <Link href={`/${locale}/privacy`} className="transition hover:text-white">
                {dict.footer.privacy}
              </Link>
            </li>
            {settings.bin ? <li className="text-white/45">БИН {settings.bin}</li> : null}
            {settings.legalAddress ? (
              <li className="text-white/45">{settings.legalAddress}</li>
            ) : null}
          </ul>
        </div>
      </div>

      <div className="border-t border-white/10">
        <div className="container-page flex flex-col items-start justify-between gap-3 py-6 text-xs text-white/45 sm:flex-row sm:items-center">
          <p>
            © {year} {settings.orgName}. {dict.footer.rights}
          </p>
          <p>{dict.form.privacyNote}</p>
        </div>
      </div>
    </footer>
  );
}
