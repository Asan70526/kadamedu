import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import { canViewAllRecords, type ChildCreateInput, type ChildUpdateInput, type ClientUpdateInput } from '@kadamedu/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { clientScope } from '../../common/utils/scope';
import { paginationParams, toPaginated } from '../../common/utils/pagination';
import type { AuthUser, RequestMeta } from '../../common/auth/auth-user.interface';

export interface ClientListQuery {
  page: number;
  pageSize: number;
  search?: string;
  branchId?: string;
  managerId?: string;
}

@Injectable()
export class ClientsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(user: AuthUser, query: ClientListQuery) {
    const where: Prisma.ClientWhereInput = {
      AND: [
        clientScope(user),
        query.branchId ? { branchId: query.branchId } : {},
        query.managerId ? { managerId: query.managerId } : {},
        query.search
          ? {
              OR: [
                { parentName: { contains: query.search, mode: 'insensitive' } },
                { phone: { contains: query.search } },
                { phoneNormalized: { contains: query.search } },
                { email: { contains: query.search, mode: 'insensitive' } },
                { children: { some: { name: { contains: query.search, mode: 'insensitive' } } } },
              ],
            }
          : {},
      ],
    };

    const [items, total] = await this.prisma.$transaction([
      this.prisma.client.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        ...paginationParams(query.page, query.pageSize),
        include: {
          branch: { select: { id: true, name: true } },
          manager: { select: { id: true, name: true, avatarUrl: true } },
          children: { select: { id: true, name: true, age: true } },
          leads: {
            orderBy: { createdAt: 'desc' },
            take: 1,
            select: { id: true, number: true, status: true, createdAt: true },
          },
          _count: { select: { leads: true, students: true, conversations: true } },
        },
      }),
      this.prisma.client.count({ where }),
    ]);

    return toPaginated(items, total, query.page, query.pageSize);
  }

  async get(user: AuthUser, id: string) {
    const client = await this.prisma.client.findUnique({
      where: { id },
      include: {
        branch: { select: { id: true, name: true } },
        manager: { select: { id: true, name: true, email: true, avatarUrl: true } },
        children: {
          orderBy: { createdAt: 'asc' },
          include: {
            _count: { select: { leads: true, students: true } },
          },
        },
        leads: {
          orderBy: { createdAt: 'desc' },
          include: {
            branch: { select: { id: true, name: true } },
            course: { select: { id: true, title: true } },
            manager: { select: { id: true, name: true } },
          },
        },
        conversations: {
          orderBy: { lastMessageAt: 'desc' },
          include: {
            channel: { select: { id: true, type: true, name: true } },
            assignedUser: { select: { id: true, name: true } },
            messages: { orderBy: { createdAt: 'desc' }, take: 1 },
          },
        },
        students: {
          orderBy: { enrolledAt: 'desc' },
          include: { course: { select: { id: true, title: true } }, branch: { select: { id: true, name: true } } },
        },
        appointments: { orderBy: { startsAt: 'desc' }, take: 20 },
        activities: {
          orderBy: { createdAt: 'desc' },
          take: 50,
          include: { actor: { select: { id: true, name: true } } },
        },
      },
    });

    if (!client) throw new NotFoundException('Клиент не найден');
    if (!canViewAllRecords(user.role) && client.managerId && client.managerId !== user.id) {
      throw new ForbiddenException('Клиент закреплён за другим менеджером');
    }
    return client;
  }

  async update(user: AuthUser, id: string, input: ClientUpdateInput, meta: RequestMeta) {
    const client = await this.prisma.client.findUnique({ where: { id } });
    if (!client) throw new NotFoundException('Клиент не найден');
    if (!canViewAllRecords(user.role) && client.managerId && client.managerId !== user.id) {
      throw new ForbiddenException('Клиент закреплён за другим менеджером');
    }

    if (input.managerId) {
      const manager = await this.prisma.user.findFirst({
        where: { id: input.managerId, isActive: true, role: { in: [Role.MANAGER, Role.ADMIN] } },
      });
      if (!manager) throw new BadRequestException('Менеджер не найден');
    }

    const updated = await this.prisma.client.update({
      where: { id },
      data: {
        ...(input.parentName !== undefined ? { parentName: input.parentName } : {}),
        ...(input.email !== undefined ? { email: input.email } : {}),
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
        ...(input.tags !== undefined ? { tags: input.tags } : {}),
        ...(input.language !== undefined ? { language: input.language } : {}),
        ...(input.branchId !== undefined ? { branchId: input.branchId } : {}),
        ...(input.managerId !== undefined ? { managerId: input.managerId } : {}),
      },
    });

    await this.audit.log({
      type: 'CLIENT_UPDATED',
      entity: 'Client',
      entityId: id,
      actorId: user.id,
      clientId: id,
      message: `Обновлена карточка клиента ${updated.parentName}`,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });

    return updated;
  }

  async addChild(user: AuthUser, clientId: string, input: ChildCreateInput, meta: RequestMeta) {
    await this.assertAccess(user, clientId);
    const child = await this.prisma.child.create({
      data: {
        clientId,
        name: input.name,
        age: input.age,
        birthDate: input.birthDate ?? null,
        notes: input.notes ?? '',
      },
    });
    await this.audit.log({
      type: 'CHILD_CREATED',
      entity: 'Child',
      entityId: child.id,
      actorId: user.id,
      clientId,
      message: `Добавлен ребёнок ${child.name}`,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return child;
  }

  async updateChild(
    user: AuthUser,
    clientId: string,
    childId: string,
    input: ChildUpdateInput,
    meta: RequestMeta,
  ) {
    await this.assertAccess(user, clientId);
    const child = await this.prisma.child.findFirst({ where: { id: childId, clientId } });
    if (!child) throw new NotFoundException('Ребёнок не найден');

    const updated = await this.prisma.child.update({
      where: { id: childId },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.age !== undefined ? { age: input.age } : {}),
        ...(input.birthDate !== undefined ? { birthDate: input.birthDate } : {}),
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
      },
    });

    await this.audit.log({
      type: 'CHILD_UPDATED',
      entity: 'Child',
      entityId: childId,
      actorId: user.id,
      clientId,
      message: `Обновлены данные ребёнка ${updated.name}`,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return updated;
  }

  async removeChild(user: AuthUser, clientId: string, childId: string, meta: RequestMeta) {
    await this.assertAccess(user, clientId);
    const child = await this.prisma.child.findFirst({
      where: { id: childId, clientId },
      include: { _count: { select: { leads: true, students: true, appointments: true } } },
    });
    if (!child) throw new NotFoundException('Ребёнок не найден');
    if (child._count.leads > 0 || child._count.students > 0 || child._count.appointments > 0) {
      throw new BadRequestException('У ребёнка есть заявки, занятия или обучение. Удаление невозможно.');
    }
    await this.prisma.child.delete({ where: { id: childId } });
    await this.audit.log({
      type: 'CHILD_DELETED',
      entity: 'Child',
      entityId: childId,
      actorId: user.id,
      clientId,
      message: `Удалён ребёнок ${child.name}`,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return { ok: true };
  }

  private async assertAccess(user: AuthUser, clientId: string) {
    const client = await this.prisma.client.findUnique({
      where: { id: clientId },
      select: { managerId: true },
    });
    if (!client) throw new NotFoundException('Клиент не найден');
    if (!canViewAllRecords(user.role) && client.managerId && client.managerId !== user.id) {
      throw new ForbiddenException('Клиент закреплён за другим менеджером');
    }
  }
}
