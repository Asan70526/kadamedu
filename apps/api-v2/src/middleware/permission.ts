import { can, type Permission } from '@kadamedu/shared';
import { createMiddleware } from 'hono/factory';
import type { AppEnv } from '../env';
import { forbidden, unauthorized } from '../lib/errors';

export function requirePermission(permission: Permission) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const user = c.get('authUser');
    if (!user) throw unauthorized();
    if (!can(user.role, permission)) {
      throw forbidden('Недостаточно прав для этого действия');
    }
    await next();
  });
}
