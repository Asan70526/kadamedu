import type { Locale } from './i18n';

/** Correct plural form for program counts in Russian; Kazakh uses one form. */
export function programsLabel(count: number, locale: Locale): string {
  if (locale === 'en') return count === 1 ? 'programme' : 'programmes';
  if (locale === 'kk') return 'бағдарлама';
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return 'программа';
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'программы';
  return 'программ';
}

export function formatCount(count: number, locale: Locale, singular: [string, string, string]): string {
  if (locale === 'en') return count === 1 ? singular[0] : singular[1];
  if (locale === 'kk') return singular[0];
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return singular[0];
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return singular[1];
  return singular[2];
}
