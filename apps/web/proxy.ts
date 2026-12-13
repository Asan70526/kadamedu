import { NextResponse, type NextRequest } from 'next/server';
import { DEFAULT_LOCALE, isLocale } from '@/lib/i18n';

const PUBLIC_FILE = /\.(?:png|jpg|jpeg|gif|webp|svg|ico|txt|xml|webmanifest|woff2?)$/i;

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  if (
    pathname.startsWith('/_next') ||
    pathname.startsWith('/api') ||
    pathname.startsWith('/uploads') ||
    PUBLIC_FILE.test(pathname)
  ) {
    return NextResponse.next();
  }

  if (pathname === '/') {
    return NextResponse.redirect(new URL(`/${DEFAULT_LOCALE}${search}`, request.url));
  }

  // AI agents asking for Markdown get the page's Markdown version from the same content.
  if (/\btext\/markdown\b/i.test(request.headers.get('accept') ?? '')) {
    const headers = new Headers(request.headers);
    headers.set('x-markdown-path', pathname);
    return NextResponse.rewrite(new URL('/api/markdown', request.url), { request: { headers } });
  }

  const segments = pathname.split('/').filter(Boolean);
  const first = segments[0] ?? DEFAULT_LOCALE;
  const locale = isLocale(first) ? first : DEFAULT_LOCALE;

  const headers = new Headers(request.headers);
  headers.set('x-kadamedu-locale', locale);

  const response = NextResponse.next({ request: { headers } });
  // The same URL answers HTML or Markdown depending on Accept, so caches must key on it.
  response.headers.append('Vary', 'Accept');
  return response;
}

export const config = {
  matcher: '/((?!_next/static|_next/image|favicon.ico).*)',
};
