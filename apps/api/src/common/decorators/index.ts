import { SetMetadata, createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { Role, Permission } from '@kadamedu/shared';
import type { AuthUser } from '../auth/auth-user.interface';

export const IS_PUBLIC_KEY = 'kadamedu:isPublic';
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

export const ROLES_KEY = 'kadamedu:roles';
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);

export const PERMISSIONS_KEY = 'kadamedu:permissions';
export const RequirePermissions = (...permissions: Permission[]) =>
  SetMetadata(PERMISSIONS_KEY, permissions);

export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AuthUser => {
    const request = context.switchToHttp().getRequest<{ user: AuthUser }>();
    return request.user;
  },
);
