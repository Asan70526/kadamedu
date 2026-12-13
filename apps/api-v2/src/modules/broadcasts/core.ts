/**
 * «Рассылки»: pure helpers — phone numbers, pasted lists, templates, Asia/Almaty time,
 * and the reply detectors (paid / signed / stop). No database here, so it is easy to test.
 */

export const TIME_ZONE = 'Asia/Almaty';

export type CampaignKind = 'BROADCAST' | 'PAYMENT' | 'OQU';
export type ScheduleKind = 'NOW' | 'ONCE' | 'MONTHLY' | 'WEEKLY';

// --- phones -----------------------------------------------------------------------------------

/** Kazakhstan / Russia number → +7XXXXXXXXXX, or null when it is not a valid +7 number. */
export function normalizePhone(raw: string): string | null {
  let digits = raw.replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('8')) digits = `7${digits.slice(1)}`;
  if (digits.length === 10 && digits.startsWith('7')) digits = `7${digits}`;
  if (digits.length === 11 && digits.startsWith('7')) return `+${digits}`;
  return null;
}

export type ParsedRecipient = {
  phone: string;
  parentName: string | null;
  childName: string | null;
  amount: number | null;
};

export type ParseResult = {
  valid: ParsedRecipient[];
  invalid: Array<{ line: string; reason: string }>;
  duplicates: number;
};

const PHONE_IN_LINE = /\+?\d[\d\s()\-.]{7,}\d/;
const AMOUNT_PART = /^\d[\d\s]*(?:[.,]\d+)?\s*(?:₸|тг|тенге|kzt)?$/i;

/**
 * One recipient per line: «+7 701 123 45 67, Айгуль, Ерлан Сериков, 20000».
 * Separators: comma, semicolon, tab, «|» or « - ». A number field is the amount.
 */
export function parseRecipientLines(text: string): ParseResult {
  const seen = new Set<string>();
  const result: ParseResult = { valid: [], invalid: [], duplicates: 0 };
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = line.match(PHONE_IN_LINE);
    const phone = match ? normalizePhone(match[0]) : null;
    if (!match || !phone) {
      result.invalid.push({ line, reason: match ? 'неверный номер' : 'нет номера' });
      continue;
    }
    if (seen.has(phone)) {
      result.duplicates += 1;
      continue;
    }
    seen.add(phone);
    const rest = line.replace(match[0], ' ');
    const parts = rest
      .split(/[;,\t|]|\s[—–-]\s/)
      .map((part) => part.trim().replace(/^[—–\-:]+|[—–\-:]+$/g, '').trim())
      .filter(Boolean);
    let amount: number | null = null;
    const names: string[] = [];
    for (const part of parts) {
      if (AMOUNT_PART.test(part)) {
        const value = Number(part.replace(/[^\d.,]/g, '').replace(',', '.'));
        if (Number.isFinite(value) && value >= 100) {
          amount = Math.round(value);
          continue;
        }
      }
      names.push(part);
    }
    result.valid.push({
      phone,
      parentName: names[0]?.slice(0, 120) || null,
      childName: names.slice(1).join(' ').slice(0, 200) || null,
      amount,
    });
  }
  return result;
}

// --- templates --------------------------------------------------------------------------------

export type TemplateValues = {
  name?: string | null;
  child?: string | null;
  amount?: number | string | null;
  date?: string | null;
  month?: string | null;
  link?: string | null;
};

export function formatAmount(value: number | string | null | undefined): string {
  if (value === null || value === undefined || value === '') return '';
  const number = typeof value === 'number' ? value : Number(String(value).replace(/[^\d.]/g, ''));
  if (!Number.isFinite(number) || number <= 0) return String(value);
  return `${Math.round(number).toLocaleString('ru-RU').replace(/ /g, ' ')} ₸`;
}

/** «2026-12-25» → «25.12.2026»; anything else is shown as typed. */
export function formatDate(value: string | null | undefined): string {
  if (!value) return '';
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  return match ? `${match[3]}.${match[2]}.${match[1]}` : value;
}

const MONTHS_RU = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];
const MONTHS_RU_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const MONTHS_KK = ['қаңтар', 'ақпан', 'наурыз', 'сәуір', 'мамыр', 'маусым', 'шілде', 'тамыз', 'қыркүйек', 'қазан', 'қараша', 'желтоқсан'];

/** «2026-12» → «декабрь 2026» (ru) / «желтоқсан 2026» (kk); free text is returned as is. */
export function formatMonth(value: string | null | undefined, language: 'RU' | 'KK' = 'RU'): string {
  if (!value) return '';
  const match = /^(\d{4})-(\d{2})$/.exec(value.trim());
  if (!match) return value;
  const index = Number(match[2]) - 1;
  const names = language === 'KK' ? MONTHS_KK : MONTHS_RU;
  return names[index] ? `${names[index]} ${match[1]}` : value;
}

/** «2026-12-25» → «25 декабря». */
export function formatDayMonth(value: string | null | undefined): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value?.trim() ?? '');
  if (!match) return value ?? '';
  return `${Number(match[3])} ${MONTHS_RU_GEN[Number(match[2]) - 1] ?? ''}`.trim();
}

/** Next calendar month: «2026-12» → «2027-01». */
export function nextMonthKey(value: string | null | undefined): string | null {
  const match = /^(\d{4})-(\d{2})$/.exec(value?.trim() ?? '');
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  return month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, '0')}`;
}

const TEMPLATE_KEYS: Record<string, keyof TemplateValues> = {
  имя: 'name',
  name: 'name',
  ребенок: 'child',
  ребёнок: 'child',
  child: 'child',
  сумма: 'amount',
  amount: 'amount',
  дата: 'date',
  date: 'date',
  месяц: 'month',
  month: 'month',
  ссылка: 'link',
  link: 'link',
};

/** {имя} {ребёнок} {сумма} {дата} {месяц} {ссылка}; unknown placeholders stay untouched. */
export function renderTemplate(template: string, values: TemplateValues): string {
  const rendered = template.replace(/\{\s*([^{}\s]+)\s*\}/g, (whole, rawKey: string) => {
    const key = TEMPLATE_KEYS[rawKey.toLowerCase()];
    if (!key) return whole;
    if (key === 'amount') return formatAmount(values.amount);
    if (key === 'date') return formatDate(values.date);
    if (key === 'month') return formatMonth(values.month);
    return String(values[key] ?? '').trim();
  });
  // A missing name leaves «Здравствуйте, !» — tidy the punctuation.
  return rendered.replace(/\s+([,!.?])/g, '$1').replace(/,\s*([!.?])/g, '$1').replace(/[ \t]{2,}/g, ' ').trim();
}

// --- time (Asia/Almaty) -----------------------------------------------------------------------

type ZonedParts = { year: number; month: number; day: number; hour: number; minute: number; weekday: number };

const WEEKDAYS: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

export function zonedParts(date: Date): ZonedParts {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: TIME_ZONE,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short',
    }).formatToParts(date).map((part) => [part.type, part.value]),
  );
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour) % 24,
    minute: Number(parts.minute),
    weekday: WEEKDAYS[parts.weekday as string] ?? 1,
  };
}

/** Local Almaty wall time → UTC instant. */
export function almatyToUtc(year: number, month: number, day: number, hour = 0, minute = 0): Date {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const local = zonedParts(new Date(guess));
  const offset = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute) - guess;
  return new Date(guess - offset);
}

export function almatyDayStart(now: Date): Date {
  const local = zonedParts(now);
  return almatyToUtc(local.year, local.month, local.day, 0, 0);
}

export function isInSendingWindow(now: Date, startHour: number, endHour: number): boolean {
  const { hour } = zonedParts(now);
  return hour >= startHour && hour < endHour;
}

/** The next moment the sending window opens (today if it has not opened yet, else tomorrow). */
export function nextWindowStart(now: Date, startHour: number): Date {
  const local = zonedParts(now);
  const today = almatyToUtc(local.year, local.month, local.day, startHour, 0);
  if (today.getTime() > now.getTime()) return today;
  const tomorrow = new Date(Date.UTC(local.year, local.month - 1, local.day + 1));
  return almatyToUtc(tomorrow.getUTCFullYear(), tomorrow.getUTCMonth() + 1, tomorrow.getUTCDate(), startHour, 0);
}

function parseTime(value: string | null | undefined): [number, number] {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value?.trim() ?? '');
  if (!match) return [10, 0];
  return [Math.min(Number(match[1]), 23), Math.min(Number(match[2]), 59)];
}

/** ONCE «2026-12-20» + «10:00» → UTC. */
export function onceAt(date: string, time: string | null | undefined): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date.trim());
  if (!match) return null;
  const [hour, minute] = parseTime(time);
  return almatyToUtc(Number(match[1]), Number(match[2]), Number(match[3]), hour, minute);
}

/**
 * Next run strictly after `after`: MONTHLY on day 1..31 (the last day in shorter months),
 * WEEKLY on weekday 1 (Mon) .. 7 (Sun).
 */
export function nextRecurringRun(schedule: 'MONTHLY' | 'WEEKLY', day: number, time: string | null | undefined, after: Date): Date {
  const [hour, minute] = parseTime(time);
  const local = zonedParts(after);
  if (schedule === 'WEEKLY') {
    const weekday = Math.min(Math.max(day, 1), 7);
    for (let offset = 0; offset <= 7; offset += 1) {
      const date = new Date(Date.UTC(local.year, local.month - 1, local.day + offset));
      const candidate = almatyToUtc(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate(), hour, minute);
      const candidateWeekday = ((local.weekday - 1 + offset) % 7) + 1;
      if (candidateWeekday === weekday && candidate.getTime() > after.getTime()) return candidate;
    }
  }
  const monthDay = Math.min(Math.max(day, 1), 31);
  for (let offset = 0; offset <= 2; offset += 1) {
    const first = new Date(Date.UTC(local.year, local.month - 1 + offset, 1));
    const year = first.getUTCFullYear();
    const month = first.getUTCMonth() + 1;
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const candidate = almatyToUtc(year, month, Math.min(monthDay, lastDay), hour, minute);
    if (candidate.getTime() > after.getTime()) return candidate;
  }
  return new Date(after.getTime() + 30 * 24 * 3_600_000);
}

// --- reply detectors --------------------------------------------------------------------------

const KAZAKH_LETTERS = /[әғқңөұүһі]/giu;
const KAZAKH_WORDS = /(?<![\p{L}])(сәлеметсіз|сәлем|рахмет|иә|жоқ|балам|қалай|қайда|кешіріңіз|білмеймін)(?![\p{L}])/iu;

/** The parent writes in Kazakh (special letters or common words). */
export function looksKazakh(text: string): boolean {
  return (text.match(KAZAKH_LETTERS)?.length ?? 0) >= 2 || KAZAKH_WORDS.test(text);
}

const NEGATION = /(?<![\p{L}])(не|ещё\s+не|еще\s+не|пока\s+не)\s+(оплат|перев|скину|скинул|подпис|подтверд|сделал|получа|могу|вижу|нашл|наход|смог)|(төлеген\s+жоқ|төлемедім|аудармадым|қол\s+қоймадым|қоя\s+алмадым|алмадым|болмады|таппадым|көрмей)/iu;

const PAID = /(?<![\p{L}])(оплатил[аи]?|оплачено|оплатили|перев[её]л[аи]?|перевели|скинул[аи]?|отправил[аи]?\s+(деньги|оплату|перевод|сумму)|внес(ла|ли)?|внёс|төледім|төледік|төленді|төлеп\s+қойдым|аудардым|аударып\s+жібердім|paid|transferred)(?![\p{L}])/iu;

const SIGNED = /(?<![\p{L}])(подписал[аи]?|подписано|подтвердил[аи]?|подтверждено|готово|сделал[аи]?|отметил[аи]?|қол\s+қойдым|қол\s+қойдық|қойдым|растадым|растадық|дайын|жасадым|signed|done)(?![\p{L}])/iu;

/** «Оплатил», «перевела», «төледім» — and not «ещё не оплатила». */
export function saysPaid(text: string): boolean {
  return PAID.test(text) && !NEGATION.test(text);
}

/** «Подписала», «готово», «қол қойдым» — and not «не могу подписать». */
export function saysSigned(text: string): boolean {
  return SIGNED.test(text) && !NEGATION.test(text);
}

/** A photo / document sent by the parent (stored as «📷 Фото» / «📄 Документ»). */
export function looksLikeReceipt(text: string): boolean {
  return /^(📷 Фото|📄 Документ)/u.test(text.trim());
}

const STOP_WORDS = /(?<![\p{L}])(стоп|stop|отписаться|отпишите|отписка|отпишись|тоқта|тоқтатыңыз|токта|unsubscribe)(?![\p{L}])/iu;
const STOP_PHRASES = /(больше\s+не\s+(пишите|присылайте|отправляйте)|не\s+(пишите|присылайте)\s+(мне\s+)?(больше|рассылк)|хабарлама\s+жібермеңіз|жазбаңыз)/iu;

/** «стоп», «отписаться», «тоқта» — a short message asking to stop broadcasts. */
export function saysStop(text: string): boolean {
  const value = text.trim();
  if (!value || value.length > 60) return false;
  return STOP_WORDS.test(value) || STOP_PHRASES.test(value);
}

export function stopConfirmation(language: 'RU' | 'KK'): string {
  return language === 'KK'
    ? 'Жақсы, енді сізге хабарлама таратылымдарын жібермейміз. Сұрақтарыңыз болса, осында жазыңыз.'
    : 'Хорошо, больше не будем присылать вам рассылки и напоминания. Если появятся вопросы — пишите сюда.';
}

// --- reminder texts ---------------------------------------------------------------------------

export type ReminderInput = {
  kind: 'PAYMENT' | 'OQU';
  language: 'RU' | 'KK';
  attempt: number;
  parentName: string | null;
  childName: string | null;
  amount: number | null;
  dueDate: string | null;
  month: string | null;
};

export const OQU_URL = 'https://oqu-qosymsha.edu.kz/kz/krg';

/** Facts the AI must keep exactly, in the parent's language. */
export function reminderFacts(input: ReminderInput): string {
  if (input.kind === 'PAYMENT') {
    return [
      `Сумма: ${formatAmount(input.amount) || 'не указана'}`,
      `Срок оплаты: до ${formatDate(input.dueDate) || 'не указан'}`,
      input.childName ? `Ребёнок: ${input.childName}` : '',
    ].filter(Boolean).join('\n');
  }
  return [
    `Месяц табеля: ${formatMonth(input.month, input.language) || 'не указан'}`,
    input.childName ? `Ребёнок: ${input.childName}` : '',
    `Сайт: ${OQU_URL}`,
  ].filter(Boolean).join('\n');
}

/** Fallback texts (AI off or failed). Several wordings, chosen at random. */
export function fallbackReminder(input: ReminderInput, random = Math.random): string {
  const name = input.parentName && !/^\+?\d/.test(input.parentName) ? input.parentName.split(/\s+/)[0] : '';
  const child = input.childName ? input.childName : '';
  const pick = <T,>(items: T[]) => items[Math.floor(random() * items.length) % items.length] as T;
  const amount = formatAmount(input.amount);
  const date = formatDate(input.dueDate);
  const repeat = input.attempt > 1;

  if (input.language === 'KK') {
    const hello = name ? `Сәлеметсіз бе, ${name}!` : 'Сәлеметсіз бе!';
    if (input.kind === 'PAYMENT') {
      return pick(repeat
        ? [
            `${hello} Kadamedu-дан жұмсақ еске салу: ${child ? `${child} үшін ` : ''}оқу ақысы ${amount}${date ? `, мерзімі ${date} дейін` : ''}. Төлеп қойсаңыз, түбіртегін осында жіберіңізші 🙏`,
            `${hello} Оқу ақысы туралы тағы бір еске салайын: ${amount}${date ? ` (${date} дейін)` : ''}. Төленген болса, рахмет — түбіртекті жіберсеңіз жеткілікті.`,
          ]
        : [
            `${hello} Kadamedu оқу орталығынан жазып отырмыз. ${child ? `${child} үшін ` : ''}оқу ақысын ${amount}${date ? ` ${date} дейін` : ''} төлеуді еске саламыз. Төлеген соң түбіртегін осында жіберіңізші. Рахмет!`,
            `${hello} Kadamedu-дан еске салу: ${child ? `${child} ` : ''}оқу ақысы — ${amount}${date ? `, төлем мерзімі ${date} дейін` : ''}. Сұрақтарыңыз болса, жазыңыз 😊`,
          ]);
    }
    const month = formatMonth(input.month, 'KK');
    return pick(repeat
      ? [
          `${hello} ${month} айының қатысу табелін OQU Qosymsha сайтында растауды тағы бір рет еске саламыз${child ? ` (${child})` : ''}: ${OQU_URL}. Растамаса, ваучер бойынша төлем жүрмейді. Рахмет!`,
          `${hello} Кешіріңіз, тағы жазып отырмын: ${month} табелін ${OQU_URL} сайтында растап жібересіз бе${child ? ` (${child})` : ''}? Бұл ваучер төлемі үшін қажет.`,
        ]
      : [
          `${hello} Kadamedu-дан жазып отырмыз. ${child ? `${child} үшін ` : ''}${month} айының қатысу табелін OQU Qosymsha сайтында растауыңызды сұраймыз: ${OQU_URL}. Растаусыз ваучер бойынша төлем жүргізілмейді. Рахмет!`,
          `${hello} ${month} айының табелін OQU Qosymsha-да (${OQU_URL}) растап беріңізші${child ? `, ${child}` : ''}. Онсыз ваучер төлемі өтпейді. Қиындық болса, жазыңыз 😊`,
        ]);
  }

  const hello = name ? `Здравствуйте, ${name}!` : 'Здравствуйте!';
  if (input.kind === 'PAYMENT') {
    return pick(repeat
      ? [
          `${hello} Мягко напоминаем об оплате обучения в Kadamedu${child ? ` за ${child}` : ''}: ${amount}${date ? `, срок — до ${date}` : ''}. Если уже оплатили — спасибо, пришлите, пожалуйста, чек сюда 🙏`,
          `${hello} Ещё раз напомню про оплату обучения: ${amount}${date ? ` до ${date}` : ''}. Если оплата уже прошла, просто пришлите чек — этого достаточно. Спасибо!`,
        ]
      : [
          `${hello} Это Kadamedu. Напоминаем об оплате обучения${child ? ` (${child})` : ''}: ${amount}${date ? `, срок — до ${date}` : ''}. После оплаты пришлите, пожалуйста, чек в этот чат. Спасибо!`,
          `${hello} Пишем из Kadamedu: подходит срок оплаты обучения${child ? ` за ${child}` : ''} — ${amount}${date ? ` до ${date}` : ''}. Если будут вопросы, напишите нам 😊`,
        ]);
  }
  const month = formatMonth(input.month, 'RU');
  return pick(repeat
    ? [
        `${hello} Ещё раз напоминаем: пожалуйста, подтвердите табель посещения за ${month}${child ? ` (${child})` : ''} на сайте OQU Qosymsha: ${OQU_URL}. Без подтверждения оплата по ваучеру не проходит. Спасибо!`,
        `${hello} Извините за повторное сообщение — табель за ${month} на OQU Qosymsha (${OQU_URL}) ещё ждёт вашего подтверждения${child ? ` (${child})` : ''}. Если что-то не получается, напишите нам.`,
      ]
    : [
        `${hello} Это Kadamedu. Пожалуйста, подтвердите табель посещения за ${month}${child ? ` для ${child}` : ''} на сайте OQU Qosymsha: ${OQU_URL}. Без подтверждения оплата по ваучеру не производится. Спасибо!`,
        `${hello} Пишем из Kadamedu: нужно подтвердить табель посещения за ${month}${child ? ` (${child})` : ''} на OQU Qosymsha — ${OQU_URL}. Без этого оплата по ваучеру не пройдёт. Если будут вопросы, пишите 😊`,
      ]);
}
