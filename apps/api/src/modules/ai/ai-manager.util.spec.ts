import {
  canAiTransition,
  inferPaymentPathFromStatus,
  isNoResponseLostDue,
  shouldResetFollowUpOnParentReply,
} from './ai-manager.util';

describe('AI manager funnel helpers', () => {
  it('allows paid and voucher paths from consultation', () => {
    expect(canAiTransition('CONSULTATION', 'AWAITING_PAYMENT')).toBe(true);
    expect(canAiTransition('CONSULTATION', 'AWAITING_VOUCHER')).toBe(true);
    expect(canAiTransition('CONSULTATION', 'REJECTED')).toBe(true);
  });

  it('blocks AI from marking ENROLLED (WON)', () => {
    expect(canAiTransition('AWAITING_PAYMENT', 'ENROLLED')).toBe(false);
    expect(canAiTransition('AWAITING_VOUCHER', 'ENROLLED')).toBe(false);
  });

  it('infers payment path from status', () => {
    expect(inferPaymentPathFromStatus('AWAITING_PAYMENT')).toBe('PAID');
    expect(inferPaymentPathFromStatus('AWAITING_VOUCHER')).toBe('VOUCHER');
    expect(inferPaymentPathFromStatus('CONSULTATION')).toBeUndefined();
  });

  it('keeps voucher branch off the paid column', () => {
    expect(canAiTransition('AWAITING_VOUCHER', 'AWAITING_PAYMENT')).toBe(true);
    expect(inferPaymentPathFromStatus('AWAITING_VOUCHER')).not.toBe('PAID');
    expect(canAiTransition('NEW', 'AWAITING_VOUCHER')).toBe(true);
  });

  it('resets follow-up only for open contactable leads', () => {
    expect(shouldResetFollowUpOnParentReply({ doNotContact: false, closed: false })).toBe(true);
    expect(shouldResetFollowUpOnParentReply({ doNotContact: true, closed: false })).toBe(false);
    expect(shouldResetFollowUpOnParentReply({ doNotContact: false, closed: true })).toBe(false);
  });

  it('detects 72h no-response window', () => {
    const now = new Date('2026-11-09T12:00:00+05:00');
    const old = new Date('2026-11-06T11:00:00+05:00');
    const recent = new Date('2026-11-08T12:00:00+05:00');
    expect(isNoResponseLostDue({ lastParentMessageAt: old, now })).toBe(true);
    expect(isNoResponseLostDue({ lastParentMessageAt: recent, now })).toBe(false);
    expect(isNoResponseLostDue({ lastParentMessageAt: null, now })).toBe(false);
  });
});
