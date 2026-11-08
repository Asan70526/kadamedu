import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import { hash } from '@node-rs/argon2';
import type { z } from 'zod';
import type { createUserSchema, updateUserSchema } from '@kadamedu/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { paginationParams, toPaginated } from '../../common/utils/pagination';
import type { AuthUser, RequestMeta } from '../../common/auth/auth-user.interface';

type CreateUserInput = z.infer<typeof createUserSchema>;
type UpdateUserInput = z.infer<typeof updateUserSchema>;

const SAFE_SELECT = {
  id: true,
  email: true,
  name: true,
  phone: true,
  role: true,
  branchId: true,
  avatarUrl: true,
  isActive: true,
  lastLoginAt: true,
  createdAt: true,
  branch: { select: { id: true, name: true } },
} satisfies Prisma.UserSelect;

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(query: { page: number; pageSize: number; search?: string; role?: Role; isActive?: boolean }) {
    const where: Prisma.UserWhereInput = {
      ...(query.role ? { role: query.role } : {}),
      ...(query.isActive === undefined ? {} : { isActive: query.isActive }),
      ...(query.search
        ? {
            OR: [
              { name: { contains: query.search, mode: 'insensitive' } },
              { email: { contains: query.search, mode: 'insensitive' } },
              { phone: { contains: query.search } },
            ],
          }
        : {}),
    };

    const [items, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        select: SAFE_SELECT,
        orderBy: [{ role: 'asc' }, { name: 'asc' }],
        ...paginationParams(query.page, query.pageSize),
      }),
      this.prisma.user.count({ where }),
    ]);

    return toPaginated(items, total, query.page, query.pageSize);
  }

  async managers() {
    return this.prisma.user.findMany({
      where: { role: Role.MANAGER, isActive: true },
      select: { id: true, name: true, email: true, branchId: true, avatarUrl: true },
      orderBy: { name: 'asc' },
    });
  }

  async create(input: CreateUserInput, actor: AuthUser, meta: RequestMeta) {
    const existing = await this.prisma.user.findUnique({ where: { email: input.email } });
    if (existing) throw new BadRequestException('Пользователь с таким email уже существует');

    const passwordHash = await hash(input.password);
    const user = await this.prisma.user.create({
      data: {
        email: input.email,
        name: input.name,
        passwordHash,
        role: input.role,
        phone: input.phone,
        branchId: input.branchId ?? null,
      },
      select: SAFE_SELECT,
    });

    await this.audit.log({
      type: 'USER_CREATED',
      entity: 'User',
      entityId: user.id,
      actorId: actor.id,
      message: `Создан сотрудник ${user.name} (${user.role})`,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });

    return user;
  }

  async update(id: string, input: UpdateUserInput, actor: AuthUser, meta: RequestMeta) {
    const current = await this.prisma.user.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('Пользователь не найден');

    if (id === actor.id && input.isActive === false) {
      throw new BadRequestException('Нельзя заблокировать собственную учётную запись');
    }

    const losesAdmin =
      current.role === Role.ADMIN &&
      ((input.role !== undefined && input.role !== Role.ADMIN) || input.isActive === false);

    if (losesAdmin) {
      const activeAdmins = await this.prisma.user.count({
        where: { role: Role.ADMIN, isActive: true, id: { not: id } },
      });
      if (activeAdmins === 0) {
        throw new BadRequestException('В системе должен остаться хотя бы один активный администратор');
      }
    }

    const user = await this.prisma.user.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.phone !== undefined ? { phone: input.phone } : {}),
        ...(input.role !== undefined ? { role: input.role } : {}),
        ...(input.branchId !== undefined ? { branchId: input.branchId } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      },
      select: SAFE_SELECT,
    });

    if (input.isActive === false) {
      await this.prisma.refreshToken.updateMany({
        where: { userId: id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }

    await this.audit.log({
      type: 'USER_UPDATED',
      entity: 'User',
      entityId: id,
      actorId: actor.id,
      message: `Обновлён сотрудник ${user.name}`,
      meta: input as Prisma.InputJsonValue,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });

    return user;
  }

  async resetPassword(id: string, newPassword: string, actor: AuthUser, meta: RequestMeta) {
    const user = await this.prisma.user.findUnique({ where: { id } });
    if (!user) throw new NotFoundException('Пользователь не найден');

    const passwordHash = await hash(newPassword);
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id }, data: { passwordHash } }),
      this.prisma.refreshToken.updateMany({
        where: { userId: id, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);

    await this.audit.log({
      type: 'USER_PASSWORD_RESET',
      entity: 'User',
      entityId: id,
      actorId: actor.id,
      message: `Сброшен пароль сотрудника ${user.name}`,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });

    return { ok: true };
  }
}
