import type { Permission, Role } from '@kadamedu/shared';

/** CRM principal attached after Auth Bridge (cuid identity). */
export type AuthUser = {
  id: string;
  email: string;
  name: string;
  role: Role;
  branchId: string | null;
  avatarUrl: string | null;
  phone?: string | null;
  isActive?: boolean;
  lastLoginAt?: Date | string | null;
  branch?: { id: string; name: string } | null;
  permissions: Permission[];
};

export type SupabaseAccessClaims = {
  sub: string;
  iss: string;
  aud: string | string[];
  exp: number;
  role?: string;
  email?: string;
  is_anonymous?: boolean;
  session_id?: string;
};
