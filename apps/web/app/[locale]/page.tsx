import type { Metadata } from 'next';
import Link from 'next/link';
import Image from 'next/image';
import {
  ArrowRight,
  Check,
  MapPin,
  Sparkles,
} from 'lucide-react';
import { BranchOpenStatus } from '@/components/branch-open-status';
import { CourseIcon } from '@/components/course-icon';
import { HomeGroupFinder } from '@/components/home-group-finder';
import { homeDesignCopy } from '@/lib/home-design-copy';
import { DirectionQuiz } from '@/components/direction-quiz';
import { FaqAccordion } from '@/components/faq-accordion';
import { LeadForm } from '@/components/lead-form';
import { ProgramCard } from '@/components/program-card';
import { SectionHeading } from '@/components/section-heading';
import { SocialLinks } from '@/components/social-links';
import { formatBranchAddress, localizeBranch, localizeCourse, localizeFaq } from '@/lib/content-i18n';
import { getDictionary, isLocale, pageAlternates, type Locale } from '@/lib/i18n';
import { API_URL, getSiteContent } from '@/lib/site';
import { fetchLiveOrDemoGroupsOverview } from '@/lib/groups-catalog';
import { supportsOquVoucher } from '@/lib/tuition';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const dict = getDictionary(locale);
  return {
    title: dict.meta.home.title,
    description: dict.meta.home.description,
    alternates: pageAlternates(locale),
  };
}

export default async function HomePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale: rawLocale } = await params;
  const locale = (isLocale(rawLocale) ? rawLocale : 'ru') as Locale;
  const dict = getDictionary(locale);
  const [content, groupsOverview] = await Promise.all([
    getSiteContent(),
    fetchLiveOrDemoGroupsOverview(API_URL),
  ]);
  const home = homeDesignCopy[locale];
  const heroTitleBreak = locale === 'ru' ? home.title.indexOf(', ') : -1;
  const heroTitleLastBreak = heroTitleBreak < 0 ? -1 : home.title.lastIndexOf(' ');
  const finderBranches = content.branches.map((branch) => ({ slug: branch.slug, label: localizeBranch(branch, locale).name }));
  // A fallback snapshot must not be presented as current availability.
  const finderGroups = groupsOverview.syncedAt ? groupsOverview.groups
    .filter((group) => !group.demo && group.status === 'ACTIVE')
    .map(({ id, name, branchSlug, directionSlug }) => ({ id, name, branchSlug, directionSlug })) : [];

  const courses = content.courses.map((course) => localizeCourse(course, locale));
  const priority = ['angliyskiy-yazyk', 'programmirovanie', 'shahmaty', 'podgotovka-k-shkole', 'informatika', 'mentalnaya-arifmetika'];
  const rank = (slug: string) => priority.includes(slug) ? priority.indexOf(slug) : priority.length;
  const homeCourses = [...courses].sort((a, b) => rank(a.slug) - rank(b.slug));
  const faq = content.faq.map((item) => localizeFaq(item, locale)).slice(0, 4);
  const formCourses = courses.map((course) => ({ id: course.id, title: course.title, slug: course.slug }));
  const formBranches = content.branches.map((branch) => {
    const localized = localizeBranch(branch, locale);
    return { id: branch.id, title: localized.name };
  });

  const programs = courses.flatMap((course) =>
    course.programs.map((program) => ({ program, course })),
  );
  const previewPrograms = programs.slice(0, 3);

  return (
    <div className="home-night-sky">
      <section className="relative isolate overflow-hidden bg-transparent text-ink-900">
        <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 -z-10 w-2/3 opacity-85 max-lg:top-1/3 max-lg:w-full dark:hidden"
          style={{ background: 'radial-gradient(ellipse at 80% 42%, var(--color-brand-200) 0%, transparent 62%), radial-gradient(ellipse at 68% 94%, color-mix(in srgb, #a78bfa 27%, transparent) 0%, transparent 53%)', maskImage: 'linear-gradient(#000 0%, #000 62%, transparent 100%)' }} />
        <div className="container-page grid items-start gap-6 py-9 sm:py-12 lg:grid-cols-[minmax(0,1.04fr)_minmax(0,0.96fr)] lg:items-center lg:gap-7 lg:py-14">
          <div className="min-w-0">
            <p className="text-xs font-bold uppercase tracking-[.11em] text-brand-700 sm:text-sm">{home.eyebrow}</p>
            <h1 className="mt-4 text-[clamp(1.875rem,7.8vw,2.25rem)] leading-[1.04] font-extrabold tracking-[-.043em] sm:text-[clamp(2.125rem,3.1vw,2.625rem)]">
              {heroTitleBreak < 0 ? home.title : <>
                <span className="whitespace-nowrap">{home.title.slice(0, heroTitleBreak + 1)}</span><br className="hidden lg:block" />
                {home.title.slice(heroTitleBreak + 1, heroTitleLastBreak)}<br className="hidden lg:block" />
                {home.title.slice(heroTitleLastBreak)}
              </>}
            </h1>
            <p className="mt-4 text-base text-ink-600 sm:text-xl">{home.subtitle}</p>
            <div className="mt-6 flex flex-wrap gap-3">
              <Link href="#find-group" className="rounded-xl bg-[#214bee] px-5 py-3.5 text-sm font-bold text-white hover:bg-[#315afa] focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-brand-500">
                {home.pick}
              </Link>
              <Link href="#home-oqu" className="rounded-xl border border-ink-300 bg-card px-5 py-3.5 text-sm font-bold text-ink-900 hover:border-brand-500 hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-brand-500">
                {home.voucher}
              </Link>
            </div>
          </div>
          <figure className="relative m-0 mt-2 min-w-0 sm:mt-0">
            <span aria-hidden="true" className="home-photo-stars pointer-events-none absolute inset-0 text-[#557db8] dark:text-sky-200">
              <span className="absolute -left-2 -top-4 text-[0.9rem] opacity-75 sm:-left-5">✦</span>
              <span className="absolute left-[24%] -top-5 text-[0.5rem] opacity-65">✦</span>
              <span className="absolute right-[13%] -top-5 text-xs text-[#7564b6] dark:text-violet-200 opacity-75">✦</span>
              <span className="absolute -right-2 top-[39%] text-[0.7rem] opacity-70 sm:-right-4">✦</span>
              <span className="absolute bottom-0 left-[10%] text-[0.65rem] text-[#7564b6] dark:text-violet-200 opacity-60">✦</span>
            </span>
            <Image src="/home-classroom.webp" alt="" width={1536} height={1024} priority
              sizes="(min-width: 1180px) 530px, (min-width: 1024px) 47vw, 100vw"
              className="relative block h-auto w-full rounded-3xl border border-ink-200 object-contain shadow-soft sm:rounded-[2rem]" unoptimized />
            <figcaption className="relative mt-2 text-right text-sm font-medium text-ink-600">{home.photo}</figcaption>
          </figure>
        </div>
      </section>

      <HomeGroupFinder
        locale={locale}
        courses={homeCourses.map(({ slug, title, ageFrom, ageTo }) => ({ slug, title, ageFrom, ageTo }))}
        branches={finderBranches}
        groups={finderGroups}
      />

      <section className="container-page py-10 sm:py-12" aria-labelledby="home-directions-title">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 id="home-directions-title" className="text-3xl font-extrabold tracking-tight text-ink-900 sm:text-4xl">
            {courses.length === 6 ? home.directions : dict.home.directionsTitle}
          </h2>
          <Link href={`/${locale}/directions`} className="font-bold text-brand-700">{dict.common.allDirections}</Link>
        </div>
        {homeCourses.length ? (
          <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {homeCourses.map((course) => (
              <Link key={course.id} href={`/${locale}/directions/${course.slug}`}
                className="group relative flex min-h-28 min-w-0 items-center justify-between gap-3 rounded-2xl border border-ink-200 bg-card p-4 hover:border-brand-400 focus-visible:outline-2 focus-visible:outline-brand-600 sm:min-h-32 sm:p-5">
                <div className="min-w-0">
                  {supportsOquVoucher(course.slug) ? <span className="mb-2 inline-block rounded-full bg-[#1d46df] px-2.5 py-1 text-xs font-bold text-white">OQU</span> : null}
                  <h3 className="text-lg leading-tight font-extrabold text-ink-900 group-hover:text-brand-700 sm:text-xl">{course.title}</h3>
                </div>
                <span className="shrink-0 rounded-xl bg-brand-50 p-3 text-brand-700">
                  <CourseIcon name={course.icon} className="size-7 sm:size-9" />
                </span>
              </Link>
            ))}
          </div>
        ) : <p className="mt-5 text-ink-600">{dict.directions.emptyText}</p>}
      </section>

      <section id="home-oqu" className="container-page scroll-mt-24 py-12 sm:py-16">
        <div className="overflow-hidden rounded-[2.5rem] border border-brand-200/80 bg-gradient-to-br from-brand-50/70 via-card to-sky-50/50 p-7 shadow-soft sm:p-10 lg:p-14 dark:border-ink-200 dark:from-ink-100/40 dark:via-card dark:to-ink-100/20">
          <div className="grid gap-10 lg:grid-cols-[1.08fr_0.92fr] lg:items-center">
            <div>
              <span className="eyebrow">
                <Sparkles className="h-3.5 w-3.5" aria-hidden />
                {locale === 'kk'
                  ? 'Мемлекеттік ваучер · oqu-qosymsha.edu.kz'
                  : locale === 'en'
                    ? 'State Voucher · oqu-qosymsha.edu.kz'
                    : 'Государственный ваучер · oqu-qosymsha.edu.kz'}
              </span>
              <h2 className="mt-5 text-3xl font-extrabold leading-tight text-ink-900 sm:text-4xl">
                {locale === 'kk'
                  ? 'OQU ваучерімен ағылшын тілі мен бағдарламалау — тегін (0 ₸)'
                  : locale === 'en'
                    ? 'Free English & Coding with the OQU State Voucher (0 ₸)'
                    : 'Бесплатное обучение по ваучеру OQU (0 ₸/мес)'}
              </h2>
              <p className="mt-4 text-base leading-relaxed text-ink-600">
                {locale === 'kk'
                  ? 'Қарағанды қаласының ата-аналары oqu-qosymsha.edu.kz порталы арқылы ЖК КАДАМ (KADAMEDU) орталығына мемлекеттік ваучер рәсімдей алады. AI-көмекшіміз әр қадамды түсіндіреді.'
                  : locale === 'en'
                    ? 'Parents in Karaganda can apply for a state voucher at oqu-qosymsha.edu.kz for IP KADAM (KADAMEDU). Our AI assistant will guide you through every step.'
                    : 'Родители в Караганде могут оформить государственный ваучер на портале oqu-qosymsha.edu.kz в наш центр ИП КАДАМ (KADAMEDU). Наш онлайн-помощник поможет пройти все шаги.'}
              </p>

              <div className="mt-6 grid gap-3 sm:grid-cols-2">
                {[
                  {
                    n: '01',
                    title:
                      locale === 'kk'
                        ? 'ЭЦҚ және портал'
                        : locale === 'en'
                          ? 'Digital ID & Portal'
                          : 'ЭЦП и портал OQU',
                    text:
                      locale === 'kk'
                        ? 'oqu-qosymsha.edu.kz сайтына кіріп, Қарағанды қаласын таңдаңыз.'
                        : locale === 'en'
                          ? 'Sign in at oqu-qosymsha.edu.kz and select Karaganda.'
                          : 'Войдите на oqu-qosymsha.edu.kz (г. Караганда) с ЭЦП родителя.',
                  },
                  {
                    n: '02',
                    title:
                      locale === 'kk'
                        ? 'ЖК КАДАМ таңдау'
                        : locale === 'en'
                          ? 'Select IP KADAM'
                          : 'Выберите ИП КАДАМ',
                    text:
                      locale === 'kk'
                        ? 'Филиал: Степной-4, 20 немесе Карбышев к-сі, 15.'
                        : locale === 'en'
                          ? 'Branch: Stepnoy-4, 20 or Karbysheva, 15.'
                          : 'Укажите наш филиал: мкр. Степной-4, 20 или ул. Карбышева, 15.',
                  },
                  {
                    n: '03',
                    title:
                      locale === 'kk'
                        ? 'Бағытты белгілеу'
                        : locale === 'en'
                          ? 'Choose Direction'
                          : 'Английский или Кодинг',
                    text:
                      locale === 'kk'
                        ? 'Ваучер Ағылшын тілі және Бағдарламалау бағыттарына беріледі.'
                        : locale === 'en'
                          ? 'Vouchers cover English Language and Programming.'
                          : 'Ваучер действует на Английский язык и Программирование (5–18 лет).',
                  },
                  {
                    n: '04',
                    title:
                      locale === 'kk'
                        ? 'Топқа қабылдау'
                        : locale === 'en'
                          ? 'Join Your Group'
                          : 'Зачисление в группу',
                    text:
                      locale === 'kk'
                        ? 'Шартқа қол қойған соң балаңыз бірден топта оқуды бастайды.'
                        : locale === 'en'
                          ? 'Once the voucher contract is signed, your child starts right away.'
                          : 'Подпишите договор присоединения в ЛК OQU и начинайте занятия.',
                  },
                ].map((item) => (
                  <div
                    key={item.n}
                    className="rounded-2xl border border-ink-200/80 bg-card p-4 shadow-2xs"
                  >
                    <span className="text-xs font-extrabold text-brand-600">{item.n}</span>
                    <h3 className="mt-1 text-sm font-extrabold text-ink-900">{item.title}</h3>
                    <p className="mt-1 text-xs leading-relaxed text-ink-500">{item.text}</p>
                  </div>
                ))}
              </div>
            </div>

            <div className="grid gap-4">
              <div className="rounded-3xl border border-brand-500/30 bg-card p-6 shadow-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="rounded-full bg-brand-50 px-3 py-1 text-xs font-extrabold text-brand-700">
                    {locale === 'kk' ? 'Ваучер OQU' : locale === 'en' ? 'OQU Voucher' : 'По ваучеру OQU'}
                  </span>
                  <span className="text-2xl font-extrabold text-emerald-600">0 ₸ / мес</span>
                </div>
                <p className="mt-3 text-sm font-bold text-ink-900">
                  {locale === 'kk'
                    ? 'Ағылшын тілі · Бағдарламалау'
                    : locale === 'en'
                      ? 'English Language · Programming'
                      : 'Английский язык · Программирование'}
                </p>
                <p className="mt-1 text-xs leading-relaxed text-ink-500">
                  {locale === 'kk'
                    ? 'Мемлекеттік білім беру тапсырысы бойынша толықтай тегін.'
                    : locale === 'en'
                      ? '100% covered by the state educational voucher in Karaganda.'
                      : 'Полностью оплачивается государственным образовательным заказом.'}
                </p>
                <div className="mt-4 flex flex-wrap gap-2">
                  <Link
                    href={`/${locale}/programs?payment=voucher`}
                    className="inline-flex items-center gap-1.5 rounded-full bg-brand-600 px-4 py-2 text-xs font-bold text-white transition hover:bg-brand-700"
                  >
                    {locale === 'kk'
                      ? 'Ваучер топтарын көру'
                      : locale === 'en'
                        ? 'View Voucher Groups'
                        : 'Смотреть группы по ваучеру'}
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden />
                  </Link>
                  <Link
                    href="#lead"
                    className="inline-flex items-center gap-1.5 rounded-full border border-ink-200 bg-card px-4 py-2 text-xs font-bold text-ink-800 transition hover:border-brand-400"
                  >
                    {locale === 'kk'
                      ? 'Ваучер рәсімдеуге көмек'
                      : locale === 'en'
                        ? 'Get Help with Voucher'
                        : 'Помочь оформить ваучер'}
                  </Link>
                </div>
              </div>

              <div className="rounded-3xl border border-ink-200 bg-card p-6 shadow-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-extrabold text-emerald-700">
                    {locale === 'kk'
                      ? 'Ақылы оқу (кезексіз)'
                      : locale === 'en'
                        ? 'Paid Tuition (No Queue)'
                        : 'Платное обучение (без очереди)'}
                  </span>
                  <span className="text-2xl font-extrabold text-ink-900">20 000 ₸ / мес</span>
                </div>
                <p className="mt-3 text-sm font-bold text-ink-900">
                  {locale === 'kk'
                    ? 'Барлық 6 бағыт бойынша'
                    : locale === 'en'
                      ? 'All 6 Educational Directions'
                      : 'Все 6 направлений центра'}
                </p>
                <p className="mt-1 text-xs leading-relaxed text-ink-500">
                  {locale === 'kk'
                    ? 'Ментальды арифметика, информатика, ағылшын, мектепке дайындық, бағдарламалау, шахмат.'
                    : locale === 'en'
                      ? 'Mental Math, Computer Science, English, School Prep, Coding, and Chess.'
                      : 'Ментальная арифметика, информатика, английский, подготовка к школе, программирование и шахматы.'}
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="container-page py-8">
        <div className="rounded-3xl border border-ink-200 bg-card p-5 sm:p-7">
          <DirectionQuiz locale={locale} dict={dict} courses={courses} variant="hero" orgName={content.settings.orgName} />
        </div>
      </section>

      <section className="container-page py-14 sm:py-20">
        <div className="panel-soft overflow-hidden rounded-[2.5rem] border border-ink-200">
          <div className="grid gap-10 p-7 sm:p-10 lg:grid-cols-2 lg:p-14">
            <div>
              <span className="eyebrow">{dict.nav.about}</span>
              <h2 className="mt-5 text-3xl font-extrabold leading-tight text-ink-900 sm:text-4xl">
                {dict.home.aboutTitle}
              </h2>
              <p className="mt-5 text-base leading-relaxed text-ink-500">{dict.home.aboutText}</p>
              <ul className="mt-6 grid gap-3">
                {dict.home.aboutPoints.map((point) => (
                  <li key={point} className="flex items-start gap-3 text-sm font-semibold text-ink-700">
                    <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-500">
                      <Check className="h-3 w-3" aria-hidden />
                    </span>
                    {point}
                  </li>
                ))}
              </ul>
              <Link
                href={`/${locale}/about`}
                className="group mt-8 inline-flex items-center gap-2 text-sm font-bold text-brand-700"
              >
                {dict.common.learnMore}
                <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" aria-hidden />
              </Link>
            </div>

            <div className="grid content-start gap-3">
              {dict.home.steps.map((step, index) => (
                <div
                  key={step.title}
                  className="flex gap-4 rounded-2xl border border-ink-100 bg-card p-5 shadow-sm"
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-600 text-sm font-extrabold text-white">
                    {index + 1}
                  </span>
                  <div>
                    <h3 className="text-sm font-extrabold text-ink-900">{step.title}</h3>
                    <p className="mt-1 text-sm leading-relaxed text-ink-500">{step.text}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section className="container-page py-10 sm:py-16">
        <SectionHeading
          eyebrow={dict.nav.programs}
          title={dict.home.programsTitle}
          subtitle={dict.home.programsSubtitle}
          href={`/${locale}/programs`}
          linkLabel={dict.common.allPrograms}
        />
        {previewPrograms.length > 0 ? (
          <div className="mt-10 grid gap-5 md:grid-cols-2 lg:grid-cols-3">
            {previewPrograms.map(({ program, course }) => (
              <ProgramCard
                key={program.id}
                program={program}
                locale={locale}
                dict={dict}
                courseTitle={course.title}
                courseSlug={course.slug}
              />
            ))}
          </div>
        ) : (
          <div className="mt-10 rounded-3xl border border-dashed border-ink-300 bg-ink-50 px-6 py-12 text-center text-sm text-ink-500">
            {dict.programs.emptyText}
          </div>
        )}
      </section>

      <section className="container-page py-14 sm:py-20">
        <div className="grid gap-10 lg:grid-cols-[0.85fr_1.15fr] lg:items-start">
          <SectionHeading
            eyebrow={dict.nav.faq}
            title={dict.home.faqTitle}
            subtitle={dict.home.faqSubtitle}
          />
          <div>
            {faq.length > 0 ? (
              <FaqAccordion items={faq} />
            ) : (
              <p className="rounded-2xl border border-dashed border-ink-300 bg-ink-50 px-5 py-8 text-sm text-ink-500">
                {dict.faq.emptyText}
              </p>
            )}
            <Link
              href={`/${locale}/faq`}
              className="group mt-5 inline-flex items-center gap-2 text-sm font-bold text-brand-700"
            >
              {dict.nav.faq}
              <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" aria-hidden />
            </Link>
          </div>
        </div>
      </section>

      <section id="lead" className="container-page scroll-mt-24 py-14 sm:py-20">
        <div className="grid gap-8 lg:grid-cols-[1.05fr_0.95fr] lg:items-start">
          <LeadForm
            locale={locale}
            dict={dict}
            courses={formCourses}
            branches={formBranches}
            title={dict.home.leadTitle}
            subtitle={dict.home.leadSubtitle}
          />

          <div className="grid gap-4">
            <div className="surface-inverse rounded-[2rem] p-7 shadow-soft sm:p-8">
              <span className="text-[0.68rem] font-bold uppercase tracking-[0.16em] text-brand-300">
                {dict.nav.contacts}
              </span>
              <h2 className="mt-3 text-2xl font-extrabold text-white">{dict.contacts.title}</h2>
              <p className="mt-2 text-sm leading-relaxed text-white/65">{dict.contacts.subtitle}</p>

              <div className="mt-6 grid gap-3 text-sm">
                {content.settings.phone ? (
                  <a
                    href={`tel:${content.settings.phone.replace(/[^\d+]/g, '')}`}
                    className="flex items-center justify-between rounded-xl border border-white/10 bg-white/5 px-4 py-3 transition hover:bg-white/10"
                  >
                    <span className="text-white/60">{dict.common.phone}</span>
                    <span className="font-bold text-white">{content.settings.phone}</span>
                  </a>
                ) : null}
                <div>
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-white/50">
                    {dict.common.workHours}
                  </p>
                  <BranchOpenStatus dict={dict} tone="inverse" />
                </div>
              </div>

              <SocialLinks
                whatsapp={content.settings.whatsapp}
                telegram={content.settings.telegram}
                instagram={content.settings.instagram}
                variant="dark"
                className="mt-6"
              />
            </div>

            <div className="rounded-[2rem] border border-ink-200 bg-card p-7 shadow-sm sm:p-8">
              <div className="flex items-center gap-2.5">
                <MapPin className="h-4 w-4 text-brand-600" aria-hidden />
                <h2 className="text-base font-extrabold text-ink-900">{dict.nav.branches}</h2>
              </div>
              {content.branches.length > 0 ? (
                <ul className="mt-4 grid gap-3">
                  {content.branches.slice(0, 3).map((raw) => {
                    const branch = localizeBranch(raw, locale);
                    return (
                    <li key={branch.id} className="rounded-xl border border-ink-100 bg-ink-50/60 px-4 py-3">
                      <p className="text-sm font-bold text-ink-900">{branch.name}</p>
                      <p className="mt-1 text-xs text-ink-500">
                        {formatBranchAddress(branch, locale) || dict.branches.addressPending}
                      </p>
                    </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="mt-4 text-sm text-ink-500">{dict.branches.emptyText}</p>
              )}
              <Link
                href={`/${locale}/branches`}
                className="group mt-5 inline-flex items-center gap-2 text-sm font-bold text-brand-700"
              >
                {dict.nav.branches}
                <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" aria-hidden />
              </Link>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
