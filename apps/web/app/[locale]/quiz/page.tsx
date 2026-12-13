import type { Metadata } from 'next';
import { DirectionQuiz } from '@/components/direction-quiz';
import { PageHero } from '@/components/page-hero';
import { localizeCourse } from '@/lib/content-i18n';
import { getDictionary, isLocale, pageAlternates, type Locale } from '@/lib/i18n';
import { getSiteContent } from '@/lib/site';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const dict = getDictionary(locale);
  return {
    title: `${dict.quiz.title} — KADAMEDU`,
    description: dict.quiz.subtitle,
    alternates: pageAlternates(locale, '/quiz'),
  };
}

export default async function QuizPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale: rawLocale } = await params;
  const locale = (isLocale(rawLocale) ? rawLocale : 'ru') as Locale;
  const dict = getDictionary(locale);
  const content = await getSiteContent();
  const courses = content.courses.map((course) => localizeCourse(course, locale));

  return (
    <>
      <PageHero eyebrow={dict.quiz.badge} title={dict.quiz.title} subtitle={dict.quiz.subtitle} />
      <section className="container-page py-10 sm:py-14">
        <DirectionQuiz locale={locale} dict={dict} courses={courses} />
      </section>
    </>
  );
}
