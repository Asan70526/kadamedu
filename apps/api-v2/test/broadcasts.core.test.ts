import { describe, expect, it } from 'vitest';
import {
  almatyToUtc,
  fallbackReminder,
  formatMonth,
  isInSendingWindow,
  looksKazakh,
  nextMonthKey,
  nextRecurringRun,
  nextWindowStart,
  normalizePhone,
  onceAt,
  parseRecipientLines,
  renderTemplate,
  saysPaid,
  saysSigned,
  saysStop,
} from '../src/modules/broadcasts/core';
import { detectHandoff } from '../src/modules/handoff/service';

describe('normalizePhone', () => {
  it.each([
    ['+7 701 123 45 67', '+77011234567'],
    ['87011234567', '+77011234567'],
    ['8 (701) 123-45-67', '+77011234567'],
    ['7011234567', '+77011234567'],
    ['77011234567', '+77011234567'],
  ])('%s → %s', (raw, expected) => {
    expect(normalizePhone(raw)).toBe(expected);
  });

  it.each(['12345', '+380 50 123 4567', '+7 701 123 45'])('rejects %s', (raw) => {
    expect(normalizePhone(raw)).toBeNull();
  });
});

describe('parseRecipientLines', () => {
  it('reads phone, parent, child and amount; drops duplicates; shows wrong lines', () => {
    const result = parseRecipientLines([
      '+7 701 123 45 67, Айгуль, Ерлан Сериков, 20000',
      '87011234567 — дубль',
      '8 702 000 11 22; Данияр',
      'просто текст',
      '+7 70 12',
      '',
    ].join('\n'));
    expect(result.valid).toEqual([
      { phone: '+77011234567', parentName: 'Айгуль', childName: 'Ерлан Сериков', amount: 20000 },
      { phone: '+77020001122', parentName: 'Данияр', childName: null, amount: null },
    ]);
    expect(result.duplicates).toBe(1);
    expect(result.invalid.map((item) => item.reason)).toEqual(['нет номера', 'нет номера']);
  });

  it('accepts «20 000 ₸» as an amount', () => {
    expect(parseRecipientLines('+77011234567\tАсем\tАлихан\t20 000 ₸').valid[0]?.amount).toBe(20000);
  });
});

describe('renderTemplate', () => {
  it('fills {имя} {ребёнок} {сумма} {дата} {месяц} {ссылка}', () => {
    expect(renderTemplate(
      'Здравствуйте, {имя}! Оплата за {ребёнок}: {сумма} до {дата} ({месяц}). {ссылка}',
      { name: 'Айгуль', child: 'Ерлан', amount: 20000, date: '2026-12-25', month: '2026-12', link: 'https://k.kz' },
    )).toBe('Здравствуйте, Айгуль! Оплата за Ерлан: 20 000 ₸ до 25.12.2026 (декабрь 2026). https://k.kz');
  });

  it('tidies a missing name', () => {
    expect(renderTemplate('Здравствуйте, {имя}! Завтра занятия.', {})).toBe('Здравствуйте! Завтра занятия.');
  });

  it('keeps unknown placeholders', () => {
    expect(renderTemplate('Код {код}', {})).toBe('Код {код}');
  });
});

describe('Asia/Almaty time', () => {
  it('converts wall time to UTC (+05:00)', () => {
    expect(almatyToUtc(2026, 12, 20, 10, 0).toISOString()).toBe('2026-12-20T05:00:00.000Z');
    expect(onceAt('2026-12-20', '10:00')?.toISOString()).toBe('2026-12-20T05:00:00.000Z');
  });

  it('sends only 09:00–21:00 and moves the rest to the morning', () => {
    expect(isInSendingWindow(new Date('2026-12-20T03:59:00Z'), 9, 21)).toBe(false); // 08:59
    expect(isInSendingWindow(new Date('2026-12-20T04:00:00Z'), 9, 21)).toBe(true); // 09:00
    expect(isInSendingWindow(new Date('2026-12-20T16:00:00Z'), 9, 21)).toBe(false); // 21:00
    expect(nextWindowStart(new Date('2026-12-20T17:00:00Z'), 9).toISOString()).toBe('2026-12-21T04:00:00.000Z');
    expect(nextWindowStart(new Date('2026-12-20T01:00:00Z'), 9).toISOString()).toBe('2026-12-20T04:00:00.000Z');
  });

  it('repeats monthly (last day in short months) and weekly', () => {
    const after = new Date('2027-02-01T00:00:00Z');
    expect(nextRecurringRun('MONTHLY', 31, '10:00', after).toISOString()).toBe('2027-02-28T05:00:00.000Z');
    // 2026-12-20 is a Sunday; next Monday 10:00 Almaty.
    expect(nextRecurringRun('WEEKLY', 1, '10:00', new Date('2026-12-20T06:00:00Z')).toISOString())
      .toBe('2026-12-21T05:00:00.000Z');
  });

  it('names months', () => {
    expect(formatMonth('2026-12')).toBe('декабрь 2026');
    expect(formatMonth('2026-12', 'KK')).toBe('желтоқсан 2026');
    expect(nextMonthKey('2026-12')).toBe('2027-01');
  });
});

describe('reply detectors', () => {
  it.each(['Оплатила', 'перевёл сейчас', 'Төледім', 'скинула на каспи', 'уже оплатили, спасибо'])('paid: %s', (text) => {
    expect(saysPaid(text)).toBe(true);
  });

  it.each(['ещё не оплатила', 'оплачу завтра', 'сколько оплатить?', 'не могу перевести'])('not paid: %s', (text) => {
    expect(saysPaid(text)).toBe(false);
  });

  it.each(['подписала', 'Готово', 'қол қойдым', 'подтвердил табель'])('signed: %s', (text) => {
    expect(saysSigned(text)).toBe(true);
  });

  it.each(['не могу подписать', 'не вижу табель', 'как войти?'])('not signed: %s', (text) => {
    expect(saysSigned(text)).toBe(false);
  });

  it.each(['стоп', 'Отписаться', 'тоқта', 'больше не пишите'])('stop: %s', (text) => {
    expect(saysStop(text)).toBe(true);
  });

  it.each(['стоп, а сколько стоит английский для ребёнка 8 лет и есть ли группы вечером?', 'Сколько стоит?'])(
    'not stop: %s',
    (text) => expect(saysStop(text)).toBe(false),
  );

  it('notices Kazakh', () => {
    expect(looksKazakh('Сәлеметсіз бе, қашан төлеу керек?')).toBe(true);
    expect(looksKazakh('Здравствуйте, когда оплатить?')).toBe(false);
  });

  it.each([
    'Можно отсрочку до следующей недели?',
    'Оплачу через неделю',
    'Почему такая сумма?',
    'Можно в рассрочку?',
  ])('deferral / dispute goes to a manager: %s', (text) => {
    expect(detectHandoff(text)).toBe('payment');
  });
});

describe('fallback reminders', () => {
  const base = {
    parentName: 'Айгуль', childName: 'Ерлан', amount: 20000, dueDate: '2026-12-25', month: '2026-12',
  } as const;

  it('payment keeps the amount and date', () => {
    const text = fallbackReminder({ ...base, kind: 'PAYMENT', language: 'RU', attempt: 1 }, () => 0);
    expect(text).toContain('20 000 ₸');
    expect(text).toContain('25.12.2026');
    expect(text).toContain('Айгуль');
  });

  it('OQU in Kazakh keeps the link and the month', () => {
    const text = fallbackReminder({ ...base, kind: 'OQU', language: 'KK', attempt: 2 }, () => 0.9);
    expect(text).toContain('https://oqu-qosymsha.edu.kz/kz/krg');
    expect(text).toContain('желтоқсан 2026');
  });

  it('wordings differ', () => {
    const first = fallbackReminder({ ...base, kind: 'PAYMENT', language: 'RU', attempt: 1 }, () => 0);
    const second = fallbackReminder({ ...base, kind: 'PAYMENT', language: 'RU', attempt: 1 }, () => 0.9);
    expect(first).not.toBe(second);
  });
});
