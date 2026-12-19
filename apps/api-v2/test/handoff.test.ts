import { describe, expect, it, vi } from 'vitest';
import { buildHandoffSummary, detectHandoff, handleStaffTelegramMessage, runHandoffReminders } from '../src/modules/handoff/service';
import type { Sql } from '../src/db/client';

describe('detectHandoff', () => {
  it.each([
    ['Позовите менеджера, пожалуйста', 'client_request'],
    ['хочу поговорить с человеком', 'client_request'],
    ['вы бот?', 'client_request'],
    ['Менеджерге қосыңызшы', 'client_request'],
    ['Can I talk to a real person?', 'client_request'],
    ['Верните деньги, я недовольна', 'complaint'],
    ['ақшамды қайтарыңыз', 'complaint'],
    ['I want a refund', 'complaint'],
    ['А можно скидку на двоих детей?', 'payment'],
    ['пришлите договор', 'payment'],
  ])('%s → %s', (text, expected) => {
    expect(detectHandoff(text)).toBe(expected);
  });

  it.each([
    'Сколько стоит робототехника?',
    'Хорошо, договорились на вторник',
    'Сколько человек в группе?',
    'Моему сыну 8 лет',
  ])('keeps the AI on for «%s»', (text) => {
    expect(detectHandoff(text)).toBeNull();
  });

  it('honours custom keywords from AI settings', () => {
    expect(detectHandoff('нужен директор', ['директор'])).toBe('client_request');
  });
});

describe('buildHandoffSummary', () => {
  it('says who the client is, what they want and why', () => {
    const summary = buildHandoffSummary({
      id: 'c1', clientId: 'cl1', leadId: 'l1', channelId: 'ch1', assignedUserId: null,
      channelType: 'WHATSAPP', clientName: 'Айгерим', phone: '+77001112233',
      childAge: 8, childName: null, programInterest: 'Робототехника', courseTitle: null,
      branchName: 'Карбышева', paymentPath: 'VOUCHER',
    }, 'payment', 'Хочет скидку на двоих детей');
    expect(summary).toContain('вопрос об оплате');
    expect(summary).toContain('Айгерим, +77001112233 · WhatsApp');
    expect(summary).toContain('Хочет скидку на двоих детей');
    expect(summary).toContain('8 лет');
    expect(summary).toContain('ваучер');
  });
});

function fakeSql(handler: (query: string, values: unknown[]) => unknown[]) {
  const calls: string[] = [];
  const fn = ((strings: TemplateStringsArray, ...values: unknown[]) => {
    const query = strings.join('?');
    calls.push(query);
    const result = Promise.resolve(handler(query, values));
    return Object.assign(result, { catch: result.catch.bind(result) });
  }) as unknown as Sql & { calls: string[] };
  (fn as unknown as { unsafe: (q: string) => Promise<unknown[]> }).unsafe = async (q: string) => {
    calls.push(q);
    return handler(q, []);
  };
  (fn as unknown as { calls: string[] }).calls = calls;
  return fn;
}

describe('runHandoffReminders', () => {
  it('reminds after 10 minutes and alerts admins after 30, once per waiting episode', async () => {
    const now = new Date('2026-12-13T10:00:00Z');
    const fetcher = vi.fn().mockResolvedValue(new Response('{}'));
    vi.stubGlobal('fetch', fetcher);
    const sql = fakeSql((query) => {
      if (query.includes('FROM ai_settings')) return [{ r: 10, e: 30, o: 24 }];
      if (query.includes('waitingSince')) {
        return [
          { id: 'cA', assignedUserId: null, clientName: 'A', channelType: 'TELEGRAM', handoffSummary: null,
            waitingSince: new Date('2026-12-13T09:45:00Z'), managerRemindedAt: null, adminNotifiedAt: null },
          { id: 'cB', assignedUserId: null, clientName: 'B', channelType: 'WHATSAPP', handoffSummary: null,
            waitingSince: new Date('2026-12-13T09:25:00Z'), managerRemindedAt: new Date('2026-12-13T09:36:00Z'), adminNotifiedAt: null },
          { id: 'cC', assignedUserId: null, clientName: 'C', channelType: 'WHATSAPP', handoffSummary: null,
            waitingSince: new Date('2026-12-13T09:55:00Z'), managerRemindedAt: null, adminNotifiedAt: null },
        ];
      }
      if (query.includes('telegramChatId')) return [{ telegramChatId: '42' }];
      return [];
    });
    const env = { TELEGRAM_BOT_TOKEN: 't' } as unknown as Env;
    const result = await runHandoffReminders(env, sql, now);
    expect(result).toEqual({ reminded: 1, escalated: 1 });
    vi.unstubAllGlobals();
  });
});

describe('handleStaffTelegramMessage', () => {
  it('links a staff Telegram chat from the one-time code and skips client ingest', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}')));
    const sql = fakeSql((query) => {
      if (query.includes('"telegramLinkCode" =')) return [{ id: 'u1', name: 'Асан' }];
      return [];
    });
    const env = { TELEGRAM_BOT_TOKEN: 't' } as unknown as Env;
    expect(await handleStaffTelegramMessage(env, sql, '555', '/start link_abcdefgh1234')).toBe(true);
    expect((sql as unknown as { calls: string[] }).calls.some((q) => q.includes('"telegramChatId" ='))).toBe(true);
    vi.unstubAllGlobals();
  });

  it('lets ordinary client messages through', async () => {
    const sql = fakeSql(() => []);
    expect(await handleStaffTelegramMessage({} as Env, sql, '777', 'Здравствуйте')).toBe(false);
  });
});
