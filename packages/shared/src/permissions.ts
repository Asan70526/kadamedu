import type { Role } from './enums';

/**
 * Fine-grained permissions. Data scoping (own vs all) is enforced additionally
 * in API services via `canViewAllRecords`.
 */
export const PERMISSIONS = [
  'dashboard:view',
  'conversations:read',
  'conversations:write',
  'conversations:assign',
  'conversations:close',
  'messages:send',
  'messages:note',
  'leads:read',
  'leads:write',
  'leads:assign',
  'leads:delete',
  'clients:read',
  'clients:write',
  'students:read',
  'students:write',
  'schedule:read',
  'schedule:write',
  'branches:read',
  'branches:write',
  'content:read',
  'content:write',
  'managers:read',
  'managers:write',
  'ai:read',
  'ai:write',
  'automation:read',
  'automation:write',
  'analytics:view',
  'audit:read',
  'settings:read',
  'settings:write',
  'integrations:manage',
  'uploads:write',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const MANAGER_PERMISSIONS: Permission[] = [
  'dashboard:view',
  'conversations:read',
  'conversations:write',
  'conversations:assign',
  'conversations:close',
  'messages:send',
  'messages:note',
  'leads:read',
  'leads:write',
  'leads:delete',
  'clients:read',
  'clients:write',
  'students:read',
  'students:write',
  'schedule:read',
  'schedule:write',
  'branches:read',
  'content:read',
  'ai:read',
  'automation:read',
  'analytics:view',
  'uploads:write',
];

const SUPERVISOR_PERMISSIONS: Permission[] = [
  'dashboard:view',
  'conversations:read',
  'leads:read',
  'clients:read',
  'students:read',
  'schedule:read',
  'branches:read',
  'content:read',
  'managers:read',
  'ai:read',
  'automation:read',
  'analytics:view',
  'audit:read',
  'settings:read',
];

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  ADMIN: PERMISSIONS,
  MANAGER: MANAGER_PERMISSIONS,
  SUPERVISOR: SUPERVISOR_PERMISSIONS,
};

export function can(role: Role, permission: Permission): boolean {
  return (ROLE_PERMISSIONS[role] as readonly string[]).includes(permission);
}

/** ADMIN and SUPERVISOR see the whole company, MANAGER only own records. */
export function canViewAllRecords(role: Role): boolean {
  return role === 'ADMIN' || role === 'SUPERVISOR';
}
