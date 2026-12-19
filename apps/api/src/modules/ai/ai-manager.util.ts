import {
  AI_ALLOWED_STATUS_TRANSITIONS,
  type LeadStatus,
} from '@kadamedu/shared';

/** Pure helpers for AI funnel unit tests. */
export function canAiTransition(from: LeadStatus, to: LeadStatus): boolean {
  if (to === 'ENROLLED') return false;
  return (AI_ALLOWED_STATUS_TRANSITIONS[from] ?? []).includes(to);
}

export function inferPaymentPathFromStatus(
  status: LeadStatus | null | undefined,
): 'PAID' | 'VOUCHER' | undefined {
  if (status === 'AWAITING_PAYMENT') return 'PAID';
  if (status === 'AWAITING_VOUCHER') return 'VOUCHER';
  return undefined;
}

export function shouldResetFollowUpOnParentReply(params: {
  doNotContact: boolean;
  closed: boolean;
}): boolean {
  return !params.doNotContact && !params.closed;
}

export function isNoResponseLostDue(params: {
  lastParentMessageAt: Date | null;
  now?: Date;
  hours?: number;
}): boolean {
  if (!params.lastParentMessageAt) return false;
  const hours = params.hours ?? 72;
  const now = params.now ?? new Date();
  return now.getTime() - params.lastParentMessageAt.getTime() >= hours * 60 * 60 * 1000;
}
