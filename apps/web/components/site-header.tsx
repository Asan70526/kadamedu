'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ArrowRight } from 'lucide-react';
import { LOCALES, LOCALE_LABELS, LOCALE_NAMES, type Locale } from '@/lib/i18n';
import type { Dictionary } from '@/lib/i18n';
import { BrandLogo } from '@/components/brand-logo';
import { ThemeToggle } from '@/components/theme-toggle';

interface SiteHeaderProps {
  locale: Locale;
  dict: Dictionary;
  orgName: string;
}

export function SiteHeader({ locale, dict, orgName }: SiteHeaderProps) {
  const pathname = usePathname();

  const hrefFor = (path: string) => `/${locale}${path}`;
  const navItems = [
    { label: dict.nav.home, path: '' },
    { label: dict.nav.directions, path: '/directions' },
    { label: dict.nav.programs, path: '/programs' },
    { label: dict.nav.branches, path: '/branches' },
    { label: dict.nav.parents, path: '/parents' },
    { label: dict.nav.faq, path: '/faq' },
    { label: dict.nav.contacts, path: '/contacts' },
  ];

  const isActive = (path: string) =>
    path === ''
      ? pathname === hrefFor('') || pathname === `/${locale}`
      : pathname.startsWith(hrefFor(path));

  const rest = pathname.split('/').slice(2).join('/');
  const hrefForLocale = (code: Locale) => `/${code}${rest ? `/${rest}` : ''}`;
  const hideBookCta = pathname.includes('/programs');

  return (
    <header className="sticky top-0 z-50 border-b border-ink-100/90 bg-card/90 backdrop-blur-xl">
      <div className="container-page flex h-14 items-center justify-between gap-3 sm:h-16 xl:h-20 xl:gap-4 xl:[max-width:1280px]">
        <Link href={hrefFor('')} className="group flex min-w-0 shrink-0 items-center gap-2.5 sm:gap-3" aria-label={orgName}>
          <BrandLogo size={36} priority className="shadow-sm transition group-hover:opacity-90" />
          <span className="min-w-0 leading-tight">
            <span className="block truncate text-[0.95rem] font-extrabold tracking-tight text-ink-900 sm:text-[1.05rem]">
              {orgName}
            </span>
            <span className="hidden text-[0.68rem] font-semibold uppercase tracking-[0.14em] text-ink-400 sm:block">
              {dict.common.brandTagline}
            </span>
          </span>
        </Link>

        <nav className="hidden shrink-0 items-center gap-0.5 xl:flex" aria-label={dict.common.menu}>
          {navItems.map((item) => (
            <Link
              key={item.path || 'home'}
              href={hrefFor(item.path)}
              className={`shrink-0 whitespace-nowrap rounded-full px-2.5 py-2 text-[0.83rem] 2xl:px-3 font-semibold transition ${
                isActive(item.path)
                  ? 'bg-brand-50 text-brand-700'
                  : 'text-ink-600 hover:bg-ink-50 hover:text-ink-900'
              }`}
            >
              {item.label}
            </Link>
          ))}
        </nav>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <div
            className="hidden items-center rounded-full border border-ink-200 p-0.5 text-[0.7rem] font-bold md:flex"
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

          {!hideBookCta ? (
            <Link
              href={hrefFor('/contacts#lead')}
              className="group hidden items-center gap-2 rounded-full bg-brand-600 px-5 py-2.5 text-sm font-bold text-white shadow-sm shadow-brand-600/20 transition hover:bg-brand-700 xl:inline-flex whitespace-nowrap"
            >
              {dict.common.book}
              <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" aria-hidden />
            </Link>
          ) : null}
        </div>
      </div>
    </header>
  );
}
