'use client';

import { useEffect } from 'react';

/** Sets <html lang> without forcing root layout into dynamic SSR via headers(). */
export function HtmlLang({ locale }: { locale: string }) {
  useEffect(() => {
    if (locale) document.documentElement.lang = locale;
  }, [locale]);
  return null;
}
