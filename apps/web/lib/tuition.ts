import type { Locale } from './i18n';

/** OQU voucher is available only for these directions. */
export const VOUCHER_DIRECTION_SLUGS = new Set(['angliyskiy-yazyk', 'programmirovanie']);

export function supportsOquVoucher(slug: string | null | undefined): boolean {
  return Boolean(slug && VOUCHER_DIRECTION_SLUGS.has(slug));
}

export function tuitionNote(locale: Locale, slug: string | null | undefined): string {
  const voucher = supportsOquVoucher(slug);
  if (locale === 'kk') {
    return voucher
      ? 'Айына 20 000 ₸. OQU ваучері болса — тегін.'
      : 'Айына 20 000 ₸. Тек ақылы оқу.';
  }
  if (locale === 'en') {
    return voucher
      ? '20,000 ₸ / month. Free with an OQU voucher.'
      : '20,000 ₸ / month. Paid tuition only.';
  }
  return voucher
    ? '20 000 ₸ / месяц. При наличии ваучера OQU — бесплатно.'
    : '20 000 ₸ / месяц. Только платное обучение.';
}
