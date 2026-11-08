'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Menu, X, Phone, ArrowRight } from 'lucide-react';
import { LOCALES, LOCALE_LABELS, LOCALE_NAMES, type Locale } from '@/lib/i18n';
import type { Dictionary } from '@/lib/i18n';
import { BrandLogo } from '@/components/brand-logo';
import { ThemeToggle } from '@/components/theme-toggle';

interface SiteHeaderProps {
  locale: Locale;
  dict: Dictionary;
  orgName: string;
  phone: string;
}

export function SiteHeader({ locale, dict, orgName, phone }: SiteHeaderProps) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  useEffect(() => {
    document.body.style.overflow = open ? 'hidden' : '';
    return () => {
      document.body.style.overflow = '';
    };
  }, [open]);

  const hrefFor = (path: string) => `/${locale}${path}`;
  const navItems = [
    { label: dict.nav.about, path: '/about' },
    { label: dict.nav.directions, path: '/directions' },
    { label: dict.nav.programs, path: '/programs' },
    { label: dict.nav.branches, path: '/branches' },
    { label: dict.nav.faq, path: '/faq' },
    { label: dict.nav.contacts, path: '/contacts' },
  ];

  const isActive = (path: string) =>
    path === '' ? pathname === hrefFor('') : pathname.startsWith(hrefFor(path));

  const rest = pathname.split('/').slice(2).join('/');
  const hrefForLocale = (code: Locale) => `/${code}${rest ? `/${rest}` : ''}`;

  return (
    <header className="sticky top-0 z-50 border-b border-ink-100/90 bg-card/90 backdrop-blur-xl">
      <div className="container-page flex h-20 items-center justify-between gap-4">
        <Link href={hrefFor('')} className="group flex shrink-0 items-center gap-3" aria-label={orgName}>
          <BrandLogo size={40} priority className="shadow-sm transition group-hover:opacity-90" />
          <span className="leading-tight">
            <span className="block text-[1.05rem] font-extrabold tracking-tight text-ink-900">
              {orgName}
            </span>
            <span className="hidden text-[0.68rem] font-semibold uppercase tracking-[0.14em] text-ink-400 sm:block">
              {dict.common.brandTagline}
            </span>
          </span>
        </Link>

        <nav className="hidden items-center gap-0.5 lg:flex" aria-label={dict.common.menu}>
          {navItems.map((item) => (
            <Link
              key={item.path}
              href={hrefFor(item.path)}
              className={`rounded-full px-3 py-2 text-[0.83rem] font-semibold transition ${
                isActive(item.path)
                  ? 'bg-brand-50 text-brand-700'
                  : 'text-ink-600 hover:bg-ink-50 hover:text-ink-900'
              }`}
            >
              {item.label}
            </Link>
          ))}
        </nav>

        <div className="flex items-center gap-2">
          <div
            className="hidden items-center rounded-full border border-ink-200 p-0.5 text-[0.7rem] font-bold sm:flex"
            role="group"
            aria-label={dict.common.language}
          >
            {LOCALES.map((code) => {
              const active = locale === code;
              const className = `rounded-full px-1.5 py-1 transition ${
                active ? 'bg-ink-950 text-white dark:bg-white dark:text-black' : 'text-ink-500 hover:text-ink-900'
              }`;
              const label = LOCALE_NAMES[code];

              if (active) {
                return (
                  <span key={code} className={className} aria-current="true">
                    {LOCALE_LABELS[code]}
                  </span>
                );
              }

              return (
                <Link key={code} href={hrefForLocale(code)} className={className} aria-label={label}>
                  {LOCALE_LABELS[code]}
                </Link>
              );
            })}
          </div>

          <ThemeToggle dict={dict} compact />

          {phone ? (
            <a
              href={`tel:${phone.replace(/[^\d+]/g, '')}`}
              className="hidden items-center gap-1.5 rounded-full px-3 py-2 text-sm font-bold text-ink-700 transition hover:text-brand-700 xl:flex"
            >
              <Phone className="h-4 w-4 text-brand-600" aria-hidden />
              {phone}
            </a>
          ) : null}

          <Link
            href={hrefFor('/contacts#lead')}
            className="group hidden items-center gap-2 rounded-full bg-brand-600 px-5 py-2.5 text-sm font-bold text-white shadow-sm shadow-brand-600/20 transition hover:bg-brand-700 sm:inline-flex"
          >
            {dict.common.book}
            <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" aria-hidden />
          </Link>

          <button
            type="button"
            onClick={() => setOpen((value) => !value)}
            className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-ink-200 text-ink-700 transition hover:bg-ink-50 lg:hidden"
            aria-expanded={open}
            aria-controls="mobile-menu"
            aria-label={open ? dict.common.close : dict.common.openMenu}
          >
            {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {open ? (
        <div id="mobile-menu" className="border-t border-ink-100 bg-card lg:hidden">
          <nav className="container-page grid gap-1 py-4" aria-label={dict.common.menu}>
            <Link
              href={hrefFor('')}
              className={`rounded-xl px-4 py-3 text-sm font-semibold ${
                isActive('') ? 'bg-brand-50 text-brand-700' : 'text-ink-700 hover:bg-ink-50'
              }`}
            >
              {dict.nav.home}
            </Link>
            {[
              ...navItems,
              { label: dict.nav.teachers, path: '/teachers' },
              { label: dict.nav.reviews, path: '/reviews' },
            ].map((item) => (
              <Link
                key={item.path}
                href={hrefFor(item.path)}
                className={`rounded-xl px-4 py-3 text-sm font-semibold ${
                  isActive(item.path) ? 'bg-brand-50 text-brand-700' : 'text-ink-700 hover:bg-ink-50'
                }`}
              >
                {item.label}
              </Link>
            ))}
            <div className="mt-3 flex items-center gap-2">
              {LOCALES.map((code) => (
                <Link
                  key={code}
                  href={hrefForLocale(code)}
                  className={`inline-flex flex-1 items-center justify-center rounded-full border px-3 py-3 text-sm font-bold ${
                    locale === code
                      ? 'border-ink-950 bg-ink-950 text-white dark:border-white dark:bg-white dark:text-black'
                      : 'border-ink-200 text-ink-700'
                  }`}
                >
                  {LOCALE_LABELS[code]}
                </Link>
              ))}
              <ThemeToggle dict={dict} compact />
            </div>
            <Link
              href={hrefFor('/contacts#lead')}
              className="mt-2 inline-flex items-center justify-center gap-2 rounded-full bg-brand-600 px-4 py-3 text-sm font-bold text-white"
            >
              {dict.common.bookTrial}
              <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>
          </nav>
        </div>
      ) : null}
    </header>
  );
}
