import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import { ThemeProvider } from '@/components/theme-provider';
import { isLocale, type Locale } from '@/lib/i18n';
import './globals.css';

const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000';

const THEME_BOOTSTRAP = `(function(){try{var t=localStorage.getItem('kadamedu-theme');if(t==='dark'){document.documentElement.classList.add('dark');document.documentElement.style.colorScheme='dark';document.documentElement.dataset.theme='dark';}}catch(e){}})();`;

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: 'KADAMEDU — образовательный центр',
    template: '%s | KADAMEDU',
  },
  description:
    'KADAMEDU — образовательный центр для детей и подростков: направления, программы и филиалы. Оставьте заявку на консультацию.',
  applicationName: 'KADAMEDU',
  formatDetection: { telephone: false },
  openGraph: {
    type: 'website',
    siteName: 'KADAMEDU',
    locale: 'ru_KZ',
  },
  robots: { index: true, follow: true },
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#ffffff' },
    { media: '(prefers-color-scheme: dark)', color: '#050505' },
  ],
  width: 'device-width',
  initialScale: 1,
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const requestHeaders = await headers();
  const raw = requestHeaders.get('x-kadamedu-locale') || 'ru';
  const locale: Locale = isLocale(raw) ? raw : 'ru';

  return (
    <html lang={locale} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOTSTRAP }} />
      </head>
      <body className="min-h-screen bg-page text-ink-900 antialiased">
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  );
}
