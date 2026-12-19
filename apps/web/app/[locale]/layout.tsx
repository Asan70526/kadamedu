import { notFound } from 'next/navigation';
import { HtmlLang } from '@/components/html-lang';
import { MobileBottomNav } from '@/components/mobile-bottom-nav';
import { SiteHeader } from '@/components/site-header';
import { SiteFooter } from '@/components/site-footer';
import { LOCALES, getDictionary, isLocale } from '@/lib/i18n';
import { getSiteContent } from '@/lib/site';

/** Render with live locale routing while the public API response uses a 60-second data cache. */
export const dynamic = 'force-dynamic';

export function generateStaticParams() {
  return LOCALES.map((locale) => ({ locale }));
}

export default async function LocaleLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale: rawLocale } = await params;
  if (!isLocale(rawLocale)) notFound();

  const locale = rawLocale;
  const dict = getDictionary(locale);
  const content = await getSiteContent();

  return (
    <div lang={locale} data-site-locale={locale} className="flex min-h-screen flex-col pb-[calc(4.25rem+env(safe-area-inset-bottom))] xl:pb-0">
      <HtmlLang locale={locale} />
      <SiteHeader locale={locale} dict={dict} orgName={content.settings.orgName} />
      <main className="site-starfield flex-1">{children}</main>
      <SiteFooter locale={locale} dict={dict} settings={content.settings} />
      <MobileBottomNav
        locale={locale}
        dict={dict}
        whatsapp={content.settings.whatsapp}
        telegram={content.settings.telegram}
        instagram={content.settings.instagram}
      />
    </div>
  );
}
