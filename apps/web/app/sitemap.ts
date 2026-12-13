import type { MetadataRoute } from 'next';
import { LOCALES } from '@/lib/i18n';
import { getSiteContent } from '@/lib/site';
import { PUBLIC_SITE_URL } from '@/lib/site-url';

const SITE = PUBLIC_SITE_URL;

const STATIC_PATHS = [
  '',
  '/about',
  '/directions',
  '/programs',
  '/parents',
  '/quiz',
  '/projects',
  '/events',
  '/blog',
  '/branches',
  '/teachers',
  '/reviews',
  '/faq',
  '/contacts',
  '/privacy',
] as const;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const content = await getSiteContent();
  const courseSlugs = content.courses.map((course) => course.slug).filter(Boolean);

  const entries: MetadataRoute.Sitemap = [];

  for (const locale of LOCALES) {
    for (const path of STATIC_PATHS) {
      entries.push({
        url: `${SITE}/${locale}${path}`,
        lastModified: new Date(),
        changeFrequency: path === '' ? 'daily' : 'weekly',
        priority: path === '' ? 1 : path === '/contacts' || path === '/directions' ? 0.9 : 0.7,
      });
    }

    for (const slug of courseSlugs) {
      entries.push({
        url: `${SITE}/${locale}/directions/${slug}`,
        lastModified: new Date(),
        changeFrequency: 'weekly',
        priority: 0.8,
      });
    }
  }

  return entries;
}
