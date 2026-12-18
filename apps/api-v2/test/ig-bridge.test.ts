import { describe, expect, it } from 'vitest';
import { igBatchSchema } from '../src/modules/messaging/ig-bridge';

describe('ig-bridge inbound batch', () => {
  const message = {
    id: '3088',
    threadId: '340282366841710300949128',
    userId: '111',
    username: 'aigul_k',
    name: 'Айгуль',
    fromMe: false,
    text: 'Здравствуйте',
    type: 'TEXT',
    timestamp: 1797628581,
  };

  it('accepts a Direct batch from the bridge', () => {
    const parsed = igBatchSchema.safeParse({ accountId: '999', username: 'kadamedu', messages: [message] });
    expect(parsed.success).toBe(true);
  });

  it('accepts media without text (shown as «📷 Фото» / «🎤 Голосовое»)', () => {
    const parsed = igBatchSchema.safeParse({
      accountId: '999',
      messages: [{ ...message, text: '', type: 'AUDIO' }, { ...message, id: '3089', text: '', type: 'IMAGE' }],
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects messages without an Instagram id (no dedupe possible)', () => {
    const parsed = igBatchSchema.safeParse({ accountId: '999', messages: [{ ...message, id: '' }] });
    expect(parsed.success).toBe(false);
  });

  it('rejects an empty batch', () => {
    expect(igBatchSchema.safeParse({ accountId: '999', messages: [] }).success).toBe(false);
  });
});
