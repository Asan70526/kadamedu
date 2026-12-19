import { ROLE_PERMISSIONS, type Role } from '@kadamedu/shared';
import type { Sql } from '../db/client';
import { unauthorized } from '../lib/errors';
import type { AuthUser } from './types';

const ROLES = new Set<Role>(['ADMIN', 'MANAGER', 'SUPERVISOR']);

type UserRow = {
  id: string;
  email: string;
  name: string;
  role: string;
  branchId: string | null;
  avatarUrl: string | null;
  phone: string | null;
  isActive: boolean;
  lastLoginAt: Date | null;
  branchIdJoined: string | null;
  branchName: string | null;
};

export async function resolveCrmUserByAuthSub(sql: Sql, authSub: string): Promise<AuthUser> {
  const rows = await sql<UserRow[]>`
    SELECT
      u.id,
      u.email,
      u.name,
      u.role::text AS role,
      u."branchId",
      u."avatarUrl",
      u.phone,
      u."isActive",
      u."lastLoginAt",
      b.id AS "branchIdJoined",
      b.name AS "branchName"
    FROM users u
    LEFT JOIN branches b ON b.id = u."branchId"
    WHERE u.supabase_auth_id = ${authSub}::uuid
    LIMIT 1
  `;

  const row = rows[0];
  if (!row) {
    throw unauthorized('Пользователь не привязан к CRM');
  }
  if (!row.isActive) {
    throw unauthorized('Пользователь заблокирован');
  }
  if (!ROLES.has(row.role as Role)) {
    throw unauthorized('Некорректная роль пользователя');
  }

  const role = row.role as Role;
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role,
    branchId: row.branchId,
    avatarUrl: row.avatarUrl,
    phone: row.phone,
    isActive: row.isActive,
    lastLoginAt: row.lastLoginAt,
    branch: row.branchIdJoined
      ? { id: row.branchIdJoined, name: row.branchName ?? '' }
      : null,
    permissions: [...ROLE_PERMISSIONS[role]],
  };
}
