import { cache } from 'react';
import type { SiteContent, SiteSettings } from './types';

const FALLBACK_SETTINGS: SiteSettings = {
  id: 'fallback',
  orgName: 'KADAMEDU',
  tagline: '',
  description: '',
  phone: '',
  email: '',
  whatsapp: '',
  instagram: '',
  telegram: '',
  legalAddress: '',
  bin: '',
  workHours: '',
  updatedAt: new Date(0).toISOString(),
};

export const API_URL = (
  process.env.API_INTERNAL_URL ||
  process.env.NEXT_PUBLIC_API_URL ||
  'http://localhost:4000/api/v1'
).replace(/\/+$/, '');

export const getSiteContent = cache(async (): Promise<SiteContent> => {
  try {
    const response = await fetch(`${API_URL}/public/site`, {
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    });

    if (!response.ok) throw new Error(`API responded with ${response.status}`);

    const data = (await response.json()) as Partial<SiteContent>;

    return {
      settings: { ...FALLBACK_SETTINGS, ...(data.settings ?? {}) },
      branches: data.branches ?? [],
      courses: data.courses ?? [],
      programs: data.programs ?? [],
      teachers: data.teachers ?? [],
      testimonials: data.testimonials ?? [],
      faq: data.faq ?? [],
      available: true,
    };
  } catch {
    // The public site must stay usable when the API is temporarily down.
    // No data is invented: sections render their honest empty states instead.
    return {
      settings: FALLBACK_SETTINGS,
      branches: [],
      courses: [],
      programs: [],
      teachers: [],
      testimonials: [],
      faq: [],
      available: false,
    };
  }
});

export function formatPhoneForHref(phone: string): string {
  return `tel:${phone.replace(/[^\d+]/g, '')}`;
}

export function whatsappHref(value: string): string {
  if (/^https?:\/\//i.test(value)) return value;
  const digits = value.replace(/\D/g, '');
  return digits ? `https://wa.me/${digits}` : '';
}

export function telegramHref(value: string): string {
  if (/^https?:\/\//i.test(value)) return value;
  const handle = value.replace(/^@/, '').trim();
  return handle ? `https://t.me/${handle}` : '';
}

export function instagramHref(value: string): string {
  if (/^https?:\/\//i.test(value)) return value;
  const handle = value.replace(/^@/, '').trim();
  return handle ? `https://instagram.com/${handle}` : '';
}
