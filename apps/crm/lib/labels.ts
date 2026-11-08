import { LEAD_SOURCE_LABELS, LEAD_STATUS_META, ROLE_LABELS, type LeadStatus } from '@kadamedu/shared';

export const STATUS_META = LEAD_STATUS_META;
export const SOURCE_LABELS = LEAD_SOURCE_LABELS;
export const ROLES = ROLE_LABELS;

export function statusLabel(status: string) {
  return STATUS_META[status as LeadStatus]?.shortLabel ?? status;
}

export function statusColor(status: string) {
  return STATUS_META[status as LeadStatus]?.color ?? '#94a3b8';
}

export function sourceLabel(source: string) {
  return SOURCE_LABELS[source as keyof typeof SOURCE_LABELS] ?? source;
}

export function roleLabel(role: string) {
  return ROLES[role as keyof typeof ROLES] ?? role;
}
