import { formatBranchAddress, localizeBranch, localizeCourse, localizeFaq } from './content-i18n';
import { getDirectionDetail } from './direction-details';
import { DEFAULT_LOCALE, isLocale, type Locale } from './i18n';
import { getSiteContent } from './site';
import { PUBLIC_SITE_URL } from './site-url';
import { supportsOquVoucher, tuitionNote } from './tuition';
import type { SiteContent } from './types';

/**
 * Markdown versions of the public pages, served to AI agents that ask for `Accept: text/markdown`
 * (and as /llms.txt). Built from the same content as the HTML pages, so the two never disagree.
 */

const T = {
  ru: {
    directions: 'Направления',
    branches: 'Филиалы',
    contacts: 'Контакты',
    faq: 'Частые вопросы',
    age: 'Возраст',
    years: 'лет',
    price: 'Стоимость',
    outcomes: 'Что получит ребёнок',
    lesson: 'Как проходит занятие',
    groups: 'Группы',
    goodFor: 'Подойдёт, если',
    signUp: 'Записаться',
    signUpText: 'Оставьте заявку на странице направления или в разделе «Контакты» — менеджер перезвонит и подберёт группу.',
    voucher: 'Ваучер OQU принимается только на английский язык и программирование.',
    hours: 'Часы работы',
    phone: 'Телефон',
    more: 'Подробнее',
  },
  kk: {
    directions: 'Бағыттар',
    branches: 'Филиалдар',
    contacts: 'Байланыс',
    faq: 'Жиі қойылатын сұрақтар',
    age: 'Жасы',
    years: 'жас',
    price: 'Бағасы',
    outcomes: 'Бала не алады',
    lesson: 'Сабақ қалай өтеді',
    groups: 'Топтар',
    goodFor: 'Сізге сай, егер',
    signUp: 'Жазылу',
    signUpText: 'Бағыт бетінде немесе «Байланыс» бөлімінде өтінім қалдырыңыз — менеджер хабарласып, топ таңдайды.',
    voucher: 'OQU ваучері тек ағылшын тілі мен бағдарламалауға қабылданады.',
    hours: 'Жұмыс уақыты',
    phone: 'Телефон',
    more: 'Толығырақ',
  },
  en: {
    directions: 'Directions',
    branches: 'Branches',
    contacts: 'Contacts',
    faq: 'FAQ',
    age: 'Age',
    years: 'years',
    price: 'Price',
    outcomes: 'What your child gains',
    lesson: 'How a lesson goes',
    groups: 'Groups',
    goodFor: 'A good fit if',
    signUp: 'Sign up',
    signUpText: 'Leave a request on a direction page or in Contacts — the manager will call back and pick a group.',
    voucher: 'The OQU voucher is accepted only for English and programming.',
    hours: 'Hours',
    phone: 'Phone',
    more: 'More',
  },
} as const;

const url = (path: string) => `${PUBLIC_SITE_URL}${path}`;

function ageText(from: number | null, to: number | null, locale: Locale) {
  if (from && to) return `${from}–${to} ${T[locale].years}`;
  if (from) return `${from}+ ${T[locale].years}`;
  return '—';
}

function header(content: SiteContent, locale: Locale) {
  const s = content.settings;
  const lines = [`# ${s?.orgName || 'KADAMEDU'}`, ''];
  if (s?.description || s?.tagline) lines.push(`> ${s.description || s.tagline}`, '');
  return lines;
}

function directionsList(content: SiteContent, locale: Locale) {
  const t = T[locale];
  const lines = [`## ${t.directions}`, ''];
  for (const course of content.courses) {
    const c = localizeCourse(course, locale);
    const detail = getDirectionDetail(course.slug, locale);
    lines.push(
      `- [${c.title}](${url(`/${locale}/directions/${course.slug}`)}): ${detail?.hook ?? c.shortDescription} ` +
        `${t.age}: ${ageText(c.ageFrom, c.ageTo, locale)}. ${tuitionNote(locale, course.slug)}`,
    );
  }
  lines.push('', t.voucher, '');
  return lines;
}

function branchesList(content: SiteContent, locale: Locale) {
  const t = T[locale];
  const lines = [`## ${t.branches}`, ''];
  for (const branch of content.branches) {
    const b = localizeBranch(branch, locale);
    const parts = [formatBranchAddress(b as typeof branch, locale)];
    if (branch.phone) parts.push(`${t.phone}: ${branch.phone}`);
    if (b.workHours) parts.push(`${t.hours}: ${b.workHours}`);
    lines.push(`- **${b.name}** — ${parts.join('; ')}`);
  }
  lines.push('');
  return lines;
}

function contactsBlock(content: SiteContent, locale: Locale) {
  const t = T[locale];
  const s = content.settings;
  const lines = [`## ${t.contacts}`, ''];
  if (s?.phone) lines.push(`- ${t.phone}: ${s.phone}`);
  if (s?.whatsapp) lines.push(`- WhatsApp: ${s.whatsapp}`);
  if (s?.telegram) lines.push(`- Telegram: ${s.telegram}`);
  if (s?.instagram) lines.push(`- Instagram: ${s.instagram}`);
  if (s?.email) lines.push(`- Email: ${s.email}`);
  lines.push('', `**${t.signUp}:** ${t.signUpText} ${url(`/${locale}/contacts#lead`)}`, '');
  return lines;
}

function faqBlock(content: SiteContent, locale: Locale) {
  if (!content.faq?.length) return [];
  const lines = [`## ${T[locale].faq}`, ''];
  for (const item of content.faq) {
    const f = localizeFaq(item, locale);
    lines.push(`### ${f.question}`, '', f.answer, '');
  }
  return lines;
}

function directionPage(content: SiteContent, locale: Locale, slug: string): string[] | null {
  const course = content.courses.find((item) => item.slug === slug);
  if (!course) return null;
  const t = T[locale];
  const c = localizeCourse(course, locale);
  const detail = getDirectionDetail(slug, locale);
  const lines = [`# ${c.title} — KADAMEDU`, ''];
  if (detail) lines.push(`> ${detail.hook}`, '');
  lines.push(c.description, '');
  lines.push(`- ${t.age}: ${ageText(c.ageFrom, c.ageTo, locale)}`);
  lines.push(`- ${t.price}: ${tuitionNote(locale, slug)}`);
  if (supportsOquVoucher(slug)) lines.push('- OQU');
  lines.push('');
  if (detail) {
    lines.push(`## ${t.goodFor}`, '', ...detail.goodFor.map((item) => `- ${item}`), '');
    lines.push(`## ${t.outcomes}`, '', ...detail.outcomes.map((o) => `- **${o.title}.** ${o.text}`), '');
    lines.push(`## ${t.lesson}`, '', ...detail.lesson.map((step, i) => `${i + 1}. ${step}`), '');
  }
  if (c.programs.length) {
    lines.push(`## ${t.groups}`, '');
    for (const p of c.programs) lines.push(`- **${p.title}**${p.description ? ` — ${p.description}` : ''}`);
    lines.push('');
  }
  if (detail?.faq.length) {
    lines.push(`## ${t.faq}`, '');
    for (const f of detail.faq) lines.push(`### ${f.question}`, '', f.answer, '');
  }
  lines.push(`**${t.signUp}:** ${url(`/${locale}/directions/${slug}#lead`)}`, '');
  return lines;
}

/** Markdown for a site path such as `/ru/directions/informatika`; unknown pages get the overview. */
export async function markdownForPath(pathname: string): Promise<string> {
  const segments = pathname.split('/').filter(Boolean);
  const locale: Locale = segments[0] && isLocale(segments[0]) ? segments[0] : DEFAULT_LOCALE;
  const [section, slug] = isLocale(segments[0] ?? '') ? segments.slice(1) : segments;
  const content = await getSiteContent();

  let lines: string[];
  if (section === 'directions' && slug) {
    lines = directionPage(content, locale, slug) ?? [...header(content, locale), ...directionsList(content, locale)];
  } else if (section === 'directions') {
    lines = [...header(content, locale), ...directionsList(content, locale)];
  } else if (section === 'branches') {
    lines = [...header(content, locale), ...branchesList(content, locale)];
  } else if (section === 'faq') {
    lines = [...header(content, locale), ...faqBlock(content, locale)];
  } else if (section === 'contacts') {
    lines = [...header(content, locale), ...contactsBlock(content, locale), ...branchesList(content, locale)];
  } else {
    lines = [
      ...header(content, locale),
      ...directionsList(content, locale),
      ...branchesList(content, locale),
      ...contactsBlock(content, locale),
    ];
  }
  return `${lines.join('\n').trim()}\n`;
}

/** /llms.txt: the site overview plus links to every page an agent may want. */
export async function llmsTxt(): Promise<string> {
  const overview = await markdownForPath('/ru');
  const content = await getSiteContent();
  const links = [
    '## Pages',
    '',
    `- [Направления](${url('/ru/directions')})`,
    ...content.courses.map((c) => `- [${localizeCourse(c, 'ru').title}](${url(`/ru/directions/${c.slug}`)})`),
    `- [Филиалы](${url('/ru/branches')})`,
    `- [Частые вопросы](${url('/ru/faq')})`,
    `- [Контакты и заявка](${url('/ru/contacts')})`,
    '',
    '## Other languages',
    '',
    `- [Қазақша](${url('/kk')})`,
    `- [English](${url('/en')})`,
    '',
    'Send `Accept: text/markdown` to any page URL to get its Markdown version.',
    '',
  ];
  return `${overview}\n${links.join('\n')}`;
}
