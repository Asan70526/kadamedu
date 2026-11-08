import { notFound } from 'next/navigation';
import { SiteHeader } from '@/components/site-header';
import { SiteFooter } from '@/components/site-footer';
import { LOCALES, getDictionary, isLocale } from '@/lib/i18n';
import { getSiteContent } from '@/lib/site';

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
    <div className="flex min-h-screen flex-col">
      <SiteHeader
        locale={locale}
        dict={dict}
        orgName={content.settings.orgName}
        phone={content.settings.phone}
      />
      <main className="flex-1">{children}</main>
      <SiteFooter locale={locale} dict={dict} settings={content.settings} />
    </div>
  );
}
