import { Prisma } from '@prisma/client';
import { canViewAllRecords } from '@kadamedu/shared';
import type { AuthUser } from '../auth/auth-user.interface';

/** ADMIN/SUPERVISOR see everything; MANAGER sees own records and unassigned ones. */
export function leadScope(user: AuthUser): Prisma.LeadWhereInput {
  if (canViewAllRecords(user.role)) return {};
  return { OR: [{ managerId: user.id }, { managerId: null }] };
}

export function clientScope(user: AuthUser): Prisma.ClientWhereInput {
  if (canViewAllRecords(user.role)) return {};
  return { OR: [{ managerId: user.id }, { managerId: null }] };
}

export function conversationScope(user: AuthUser): Prisma.ConversationWhereInput {
  if (canViewAllRecords(user.role)) return {};
  return { OR: [{ assignedUserId: user.id }, { assignedUserId: null }] };
}

export function canAccessManagerScoped(
  user: AuthUser,
  record: { managerId: string | null },
): boolean {
  return canViewAllRecords(user.role) || record.managerId === null || record.managerId === user.id;
}
