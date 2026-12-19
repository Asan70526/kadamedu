import type { Metadata, Viewport } from 'next';
import { Manrope, Noto_Sans } from 'next/font/google';
import { ThemeProvider } from '@/components/theme-provider';
import { PUBLIC_SITE_URL } from '@/lib/site-url';
import './globals.css';

const siteUrl = PUBLIC_SITE_URL;

const manrope = Manrope({
  subsets: ['latin', 'latin-ext', 'cyrillic', 'cyrillic-ext'],
  display: 'swap',
  variable: '--font-manrope',
  preload: true,
});

// Applied only inside the Kazakh locale so whole words use a single font.
const kazakhSans = Noto_Sans({
  subsets: ['latin', 'cyrillic', 'cyrillic-ext'],
  display: 'swap',
  variable: '--font-kazakh',
  preload: false,
});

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

/** Avoid headers() here — it forced full-app dynamic SSR and hurt TTFB/LCP. */
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ru" className={`${manrope.variable} ${kazakhSans.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOTSTRAP }} />
      </head>
      <body className={`${manrope.className} min-h-screen bg-page text-ink-900 antialiased`}>
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  );
}
