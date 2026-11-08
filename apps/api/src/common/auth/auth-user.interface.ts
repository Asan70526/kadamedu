import type { Role } from '@kadamedu/shared';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  branchId: string | null;
  avatarUrl: string | null;
}

export interface RequestMeta {
  ip?: string;
  userAgent?: string;
}
