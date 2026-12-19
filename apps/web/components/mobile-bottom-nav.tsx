'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useId, useState } from 'react';
import {
  BookOpen,
  Compass,
  HelpCircle,
  Home,
  MapPin,
  MessageCircle,
  MoreHorizontal,
  Users,
  X,
} from 'lucide-react';
import { LOCALES, LOCALE_LABELS, LOCALE_NAMES, type Dictionary, type Locale } from '@/lib/i18n';
import { SocialLinks } from '@/components/social-links';
import { ThemeToggle } from '@/components/theme-toggle';

interface MobileBottomNavProps {
  locale: Locale;
  dict: Dictionary;
  whatsapp?: string;
  telegram?: string;
  instagram?: string;
}

export function MobileBottomNav({
  locale,
  dict,
  whatsapp = '',
  telegram = '',
  instagram = '',
}: MobileBottomNavProps) {
  const pathname = usePathname();
  const [moreOpen, setMoreOpen] = useState(false);
  const panelId = useId();

  useEffect(() => {
    setMoreOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!moreOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMoreOpen(false);
    };
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = '';
      window.removeEventListener('keydown', onKey);
    };
  }, [moreOpen]);

  const hrefFor = (path: string) => `/${locale}${path}`;
  const rest = pathname.split('/').slice(2).join('/');
  const hrefForLocale = (code: Locale) => `/${code}${rest ? `/${rest}` : ''}`;

  const isActive = (path: string) => {
    if (path === '') return pathname === hrefFor('') || pathname === `/${locale}`;
    return pathname.startsWith(hrefFor(path));
  };

  const primary = [
    { label: dict.nav.home, path: '', icon: Home },
    { label: dict.nav.directions, path: '/directions', icon: Compass },
    { label: dict.nav.branches, path: '/branches', icon: MapPin },
    { label: dict.nav.contacts, path: '/contacts', icon: MessageCircle },
  ] as const;

  const morePaths = ['/programs', '/parents', '/quiz', '/teachers', '/reviews', '/faq', '/privacy'];
  const moreActive = morePaths.some((path) => isActive(path)) || moreOpen;

  const moreLinks = [
    { label: dict.nav.programs, path: '/programs', icon: BookOpen },
    { label: dict.nav.parents, path: '/parents', icon: Users },
    { label: dict.quiz.title, path: '/quiz', icon: HelpCircle },
    { label: dict.nav.teachers, path: '/teachers', icon: Users },
    { label: dict.nav.reviews, path: '/reviews', icon: MessageCircle },
    { label: dict.nav.faq, path: '/faq', icon: HelpCircle },
  ] as const;

  return (
    <>
      {moreOpen ? (
        <div className="fixed inset-0 z-[60] xl:hidden" role="presentation">
          <button
            type="button"
            className="absolute inset-0 bg-ink-950/45 backdrop-blur-[2px]"
            aria-label={dict.common.close}
            onClick={() => setMoreOpen(false)}
          />
          <div
            id={panelId}
            role="dialog"
            aria-modal="true"
            aria-label={dict.common.menu}
            className="absolute inset-x-0 bottom-0 max-h-[80vh] overflow-y-auto rounded-t-[1.75rem] border border-ink-200 bg-card pb-[calc(5.5rem+env(safe-area-inset-bottom))] shadow-soft animate-rise"
          >
            <div className="sticky top-0 flex items-center justify-between border-b border-ink-100 bg-card/95 px-5 py-4 backdrop-blur">
              <p className="text-sm font-extrabold text-ink-900">{dict.common.menu}</p>
              <button
                type="button"
                onClick={() => setMoreOpen(false)}
                className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-ink-200 text-ink-700"
                aria-label={dict.common.close}
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            </div>

            <nav className="grid gap-1 px-3 py-3" aria-label={dict.common.menu}>
              {moreLinks.map((item) => {
                const Icon = item.icon;
                const active = isActive(item.path);
                return (
                  <Link
                    key={item.path}
                    href={hrefFor(item.path)}
                    className={`flex items-center gap-3 rounded-2xl px-4 py-3.5 text-sm font-semibold transition ${
                      active ? 'bg-brand-50 text-brand-700' : 'text-ink-700 active:bg-ink-50'
                    }`}
                  >
                    <Icon className="h-5 w-5 shrink-0 opacity-80" aria-hidden />
                    {item.label}
                  </Link>
                );
              })}
            </nav>

            <div className="border-t border-ink-100 px-5 py-4">
              <p className="text-[0.68rem] font-bold uppercase tracking-[0.14em] text-ink-400">
                {dict.common.language}
              </p>
              <div className="mt-3 flex gap-2" role="group" aria-label={dict.common.language}>
                {LOCALES.map((code) => (
                  <Link
                    key={code}
                    href={hrefForLocale(code)}
                    aria-label={LOCALE_NAMES[code]}
                    className={`inline-flex flex-1 items-center justify-center rounded-full border px-3 py-3 text-sm font-bold ${
                      locale === code
                        ? 'border-ink-950 bg-ink-950 text-white dark:border-white dark:bg-white dark:text-black'
                        : 'border-ink-200 text-ink-700'
                    }`}
                  >
                    {LOCALE_LABELS[code]}
                  </Link>
                ))}
              </div>
              <div className="mt-4 flex items-center justify-between gap-3">
                <ThemeToggle dict={dict} compact />
                <SocialLinks
                  whatsapp={whatsapp}
                  telegram={telegram}
                  instagram={instagram}
                  variant="light"
                />
              </div>
              <Link
                href={hrefFor('/contacts#lead')}
                className="mt-4 flex items-center justify-center rounded-full bg-brand-600 px-4 py-3.5 text-sm font-bold text-white"
              >
                {dict.common.bookTrial}
              </Link>
            </div>
          </div>
        </div>
      ) : null}

      <nav
        className="fixed inset-x-0 bottom-0 z-50 border-t border-ink-200/90 bg-card/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl xl:hidden"
        aria-label={dict.common.menu}
      >
        <ul className="mx-auto grid max-w-lg grid-cols-5 px-1 pt-1">
          {primary.map((item) => {
            const Icon = item.icon;
            const active = isActive(item.path);
            return (
              <li key={item.path || 'home'}>
                <Link
                  href={hrefFor(item.path)}
                  className={`flex min-h-[3.5rem] flex-col items-center justify-center gap-0.5 rounded-2xl px-1 py-1.5 transition ${
                    active ? 'text-brand-700' : 'text-ink-400 active:text-ink-700'
                  }`}
                  aria-current={active ? 'page' : undefined}
                >
                  <span
                    className={`inline-flex h-8 w-8 items-center justify-center rounded-xl ${
                      active ? 'bg-brand-50' : ''
                    }`}
                  >
                    <Icon className="h-[1.15rem] w-[1.15rem]" strokeWidth={active ? 2.4 : 2} aria-hidden />
                  </span>
                  <span className="max-w-full truncate text-[0.62rem] font-bold leading-tight">
                    {item.label}
                  </span>
                </Link>
              </li>
            );
          })}
          <li>
            <button
              type="button"
              onClick={() => setMoreOpen((value) => !value)}
              className={`flex min-h-[3.5rem] w-full flex-col items-center justify-center gap-0.5 rounded-2xl px-1 py-1.5 transition ${
                moreActive ? 'text-brand-700' : 'text-ink-400 active:text-ink-700'
              }`}
              aria-expanded={moreOpen}
              aria-controls={panelId}
            >
              <span
                className={`inline-flex h-8 w-8 items-center justify-center rounded-xl ${
                  moreActive ? 'bg-brand-50' : ''
                }`}
              >
                <MoreHorizontal className="h-[1.15rem] w-[1.15rem]" strokeWidth={moreActive ? 2.4 : 2} aria-hidden />
              </span>
              <span className="text-[0.62rem] font-bold leading-tight">{dict.common.more}</span>
            </button>
          </li>
        </ul>
      </nav>
    </>
  );
}
