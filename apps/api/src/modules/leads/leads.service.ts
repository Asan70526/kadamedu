import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { LeadSource, LeadStatus, Prisma, Role } from '@prisma/client';
import {
  CLOSED_LEAD_STATUSES,
  LEAD_STATUSES,
  normalizePhone,
  type Language,
} from '@kadamedu/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { canAccessManagerScoped, leadScope } from '../../common/utils/scope';
import { paginationParams, toPaginated } from '../../common/utils/pagination';
import type { AuthUser, RequestMeta } from '../../common/auth/auth-user.interface';

export interface PublicLeadPayload {
  parentName: string;
  phone: string;
  childName: string;
  childAge: number;
  courseId: string;
  branchId: string;
  comment?: string;
  locale: 'ru' | 'kk' | 'en';
  website?: string;
  formStartedAt?: number;
  turnstileToken?: string;
}

export interface LeadListQuery {
  page: number;
  pageSize: number;
  search?: string;
  status?: LeadStatus;
  source?: LeadSource;
  branchId?: string;
  managerId?: string;
  from?: Date;
  to?: Date;
}

const LEAD_INCLUDE = {
  client: { select: { id: true, parentName: true, phone: true, language: true, tags: true } },
  child: { select: { id: true, name: true, age: true, birthDate: true } },
  branch: { select: { id: true, name: true } },
  course: { select: { id: true, title: true, slug: true } },
  program: { select: { id: true, title: true } },
  manager: { select: { id: true, name: true, avatarUrl: true } },
  _count: { select: { conversations: true, appointments: true } },
} satisfies Prisma.LeadInclude;

@Injectable()
export class LeadsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly events: EventEmitter2,
  ) {}

  // -------------------------------------------------------------------------
  // Public intake
  // -------------------------------------------------------------------------

  async createPublicLead(input: PublicLeadPayload, meta: RequestMeta) {
    // Honeypot: bots fill hidden fields. Pretend success, store nothing.
    if (input.website && input.website.trim().length > 0) {
      return { ok: true, leadNumber: null };
    }

    if (input.formStartedAt && Date.now() - input.formStartedAt < 1500) {
      throw new BadRequestException('Форма отправлена слишком быстро. Попробуйте ещё раз.');
    }

    await this.verifyTurnstile(input.turnstileToken, meta.ip);

    const [course, branch] = await Promise.all([
      this.prisma.course.findFirst({ where: { id: input.courseId, isActive: true } }),
      this.prisma.branch.findFirst({ where: { id: input.branchId, isActive: true } }),
    ]);
    if (!course) throw new BadRequestException('Выбранное направление недоступно');
    if (!branch) throw new BadRequestException('Выбранный филиал недоступен');

    const phoneNormalized = normalizePhone(input.phone);
    const language: Language =
      input.locale === 'kk' ? 'KK' : input.locale === 'en' ? 'EN' : 'RU';

    const managerId = await this.pickManager(branch.id);

    // Idempotency: same parent, same direction within 2 minutes → return existing lead.
    const existingClient = await this.prisma.client.findUnique({ where: { phoneNormalized } });
    if (existingClient) {
      const recent = await this.prisma.lead.findFirst({
        where: {
          clientId: existingClient.id,
          courseId: course.id,
          branchId: branch.id,
          createdAt: { gte: new Date(Date.now() - 120_000) },
        },
        select: { number: true },
      });
      if (recent) return { ok: true, leadNumber: recent.number };
    }

    const result = await this.prisma.$transaction(async (tx) => {
      let client = existingClient;
      if (!client) {
        client = await tx.client.create({
          data: {
            parentName: input.parentName,
            phone: input.phone,
            phoneNormalized,
            language,
            source: LeadSource.SITE,
            branchId: branch.id,
            managerId,
            consentAt: new Date(),
            lastContactAt: new Date(),
          },
        });
      } else {
        client = await tx.client.update({
          where: { id: client.id },
          data: {
            lastContactAt: new Date(),
            language,
            branchId: client.branchId ?? branch.id,
            managerId: client.managerId ?? managerId,
          },
        });
      }

      let child = await tx.child.findFirst({
        where: { clientId: client.id, name: { equals: input.childName, mode: 'insensitive' } },
      });
      if (!child) {
        child = await tx.child.create({
          data: { clientId: client.id, name: input.childName, age: input.childAge },
        });
      } else if (!child.age) {
        child = await tx.child.update({ where: { id: child.id }, data: { age: input.childAge } });
      }

      const last = await tx.lead.findFirst({
        where: { status: LeadStatus.NEW },
        orderBy: { kanbanPosition: 'desc' },
        select: { kanbanPosition: true },
      });

      const lead = await tx.lead.create({
        data: {
          clientId: client.id,
          childId: child.id,
          branchId: branch.id,
          courseId: course.id,
          managerId,
          parentName: input.parentName,
          phone: input.phone,
          childName: input.childName,
          childAge: input.childAge,
          comment: input.comment ?? '',
          source: LeadSource.SITE,
          status: LeadStatus.NEW,
          kanbanPosition: (last?.kanbanPosition ?? 0) + 1000,
        },
      });

      await tx.leadStageHistory.create({
        data: {
          leadId: lead.id,
          toStatus: LeadStatus.NEW,
          note: 'Заявка с сайта',
        },
      });

      await tx.activity.create({
        data: {
          type: 'LEAD_CREATED',
          entity: 'Lead',
          entityId: lead.id,
          leadId: lead.id,
          clientId: client.id,
          message: `Новая заявка с сайта №${lead.number}`,
          meta: { source: 'SITE', course: course.title, branch: branch.name },
          ip: meta.ip,
          userAgent: meta.userAgent,
        },
      });

      return { lead, client, child };
    });

    if (managerId) {
      await this.prisma.notification.create({
        data: {
          userId: managerId,
          type: 'LEAD_NEW',
          title: `Новая заявка №${result.lead.number}`,
          body: `${input.parentName} · ${input.childName}, ${input.childAge} лет · ${course.title}`,
          entity: 'Lead',
          entityId: result.lead.id,
        },
      });
    }

    this.events.emit('lead.created', {
      leadId: result.lead.id,
      managerId,
      branchId: branch.id,
      source: 'SITE',
    });

    return { ok: true, leadNumber: result.lead.number };
  }

  private async verifyTurnstile(token: string | undefined, ip: string | undefined): Promise<void> {
    const secret = process.env.TURNSTILE_SECRET_KEY;
    if (!secret) return;
    if (!token) throw new BadRequestException('Подтвердите, что вы не робот');

    const form = new URLSearchParams();
    form.set('secret', secret);
    form.set('response', token);
    if (ip) form.set('remoteip', ip);

    let success = false;
    try {
      const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
        method: 'POST',
        body: form,
      });
      const payload = (await response.json()) as { success?: boolean };
      success = payload.success === true;
    } catch {
      success = false;
    }
    if (!success) throw new BadRequestException('Проверка «не робот» не пройдена');
  }

  private async pickManager(branchId: string): Promise<string | null> {
    const managers = await this.prisma.user.findMany({
      where: {
        role: Role.MANAGER,
        isActive: true,
        OR: [{ branchId }, { branchId: null }],
      },
      select: { id: true },
    });
    if (managers.length === 0) return null;
    if (managers.length === 1) return managers[0]?.id ?? null;

    const grouped = await this.prisma.lead.groupBy({
      by: ['managerId'],
      where: {
        managerId: { in: managers.map((m) => m.id) },
        status: { notIn: [LeadStatus.ENROLLED, LeadStatus.REJECTED] },
      },
      _count: { _all: true },
    });

    const load = new Map<string, number>();
    for (const manager of managers) load.set(manager.id, 0);
    for (const row of grouped) {
      if (row.managerId) load.set(row.managerId, row._count._all);
    }

    let bestId: string | null = null;
    let bestLoad = Number.POSITIVE_INFINITY;
    for (const [id, count] of load) {
      if (count < bestLoad) {
        bestLoad = count;
        bestId = id;
      }
    }
    return bestId;
  }

  // -------------------------------------------------------------------------
  // CRM read
  // -------------------------------------------------------------------------

  async list(user: AuthUser, query: LeadListQuery) {
    const where: Prisma.LeadWhereInput = {
      AND: [
        leadScope(user),
        query.status ? { status: query.status } : {},
        query.source ? { source: query.source } : {},
        query.branchId ? { branchId: query.branchId } : {},
        query.managerId ? { managerId: query.managerId } : {},
        query.from || query.to
          ? {
              createdAt: {
                ...(query.from ? { gte: query.from } : {}),
                ...(query.to ? { lte: query.to } : {}),
              },
            }
          : {},
        query.search
          ? {
              OR: [
                { parentName: { contains: query.search, mode: 'insensitive' } },
                { childName: { contains: query.search, mode: 'insensitive' } },
                { phone: { contains: query.search } },
                ...(Number.isFinite(Number(query.search))
                  ? [{ number: Number(query.search) }]
                  : []),
              ],
            }
          : {},
      ],
    };

    const [items, total] = await this.prisma.$transaction([
      this.prisma.lead.findMany({
        where,
        include: LEAD_INCLUDE,
        orderBy: { createdAt: 'desc' },
        ...paginationParams(query.page, query.pageSize),
      }),
      this.prisma.lead.count({ where }),
    ]);

    return toPaginated(items, total, query.page, query.pageSize);
  }

  async board(user: AuthUser) {
    const where: Prisma.LeadWhereInput = leadScope(user);

    const [leads, counts] = await Promise.all([
      this.prisma.lead.findMany({
        where,
        include: LEAD_INCLUDE,
        orderBy: [{ kanbanPosition: 'asc' }, { createdAt: 'desc' }],
        take: 1200,
      }),
      this.prisma.lead.groupBy({
        by: ['status'],
        where: leadScope(user),
        _count: { _all: true },
        _sum: { childAge: true },
      }),
    ]);

    const countMap = new Map(counts.map((row) => [row.status, row._count._all]));

    return {
      columns: LEAD_STATUSES.map((status) => ({
        status,
        count: countMap.get(status) ?? 0,
        items: leads.filter((lead) => lead.status === status),
      })),
      total: counts.reduce((sum, row) => sum + row._count._all, 0),
    };
  }

  async get(user: AuthUser, id: string) {
    const lead = await this.prisma.lead.findUnique({
      where: { id },
      include: {
        ...LEAD_INCLUDE,
        client: {
          select: {
            id: true,
            parentName: true,
            phone: true,
            email: true,
            language: true,
            source: true,
            tags: true,
            notes: true,
            createdAt: true,
            children: { select: { id: true, name: true, age: true, birthDate: true } },
          },
        },
        history: {
          orderBy: { createdAt: 'desc' },
          include: { changedBy: { select: { id: true, name: true } } },
        },
        conversations: {
          select: {
            id: true,
            status: true,
            aiEnabled: true,
            aiMode: true,
            lastMessageAt: true,
            unreadCount: true,
            channel: { select: { id: true, type: true, name: true } },
            assignedUser: { select: { id: true, name: true } },
          },
          orderBy: { lastMessageAt: 'desc' },
        },
        appointments: { orderBy: { startsAt: 'desc' }, take: 20 },
        activities: { orderBy: { createdAt: 'desc' }, take: 50, include: { actor: { select: { id: true, name: true } } } },
      },
    });

    if (!lead) throw new NotFoundException('Заявка не найдена');
    if (!canAccessManagerScoped(user, lead)) throw new ForbiddenException('Нет доступа к этой заявке');
    return lead;
  }

  // -------------------------------------------------------------------------
  // CRM write
  // -------------------------------------------------------------------------

  async createInternal(
    user: AuthUser,
    input: {
      parentName: string;
      phone: string;
      childName: string;
      childAge: number;
      courseId: string;
      branchId: string;
      comment?: string;
      source: LeadSource;
      managerId?: string;
    },
    meta: RequestMeta,
  ) {
    const phoneNormalized = normalizePhone(input.phone);
    const managerId = input.managerId ?? (user.role === Role.MANAGER ? user.id : await this.pickManager(input.branchId));

    const lead = await this.prisma.$transaction(async (tx) => {
      let client = await tx.client.findUnique({ where: { phoneNormalized } });
      if (!client) {
        client = await tx.client.create({
          data: {
            parentName: input.parentName,
            phone: input.phone,
            phoneNormalized,
            source: input.source,
            branchId: input.branchId,
            managerId,
            lastContactAt: new Date(),
          },
        });
      }

      let child = await tx.child.findFirst({
        where: { clientId: client.id, name: { equals: input.childName, mode: 'insensitive' } },
      });
      if (!child) {
        child = await tx.child.create({
          data: { clientId: client.id, name: input.childName, age: input.childAge },
        });
      }

      const last = await tx.lead.findFirst({
        where: { status: LeadStatus.NEW },
        orderBy: { kanbanPosition: 'desc' },
        select: { kanbanPosition: true },
      });

      const created = await tx.lead.create({
        data: {
          clientId: client.id,
          childId: child.id,
          branchId: input.branchId,
          courseId: input.courseId,
          managerId,
          parentName: input.parentName,
          phone: input.phone,
          childName: input.childName,
          childAge: input.childAge,
          comment: input.comment ?? '',
          source: input.source,
          kanbanPosition: (last?.kanbanPosition ?? 0) + 1000,
        },
      });

      await tx.leadStageHistory.create({
        data: { leadId: created.id, toStatus: LeadStatus.NEW, changedById: user.id, note: 'Заявка создана вручную' },
      });
      await tx.activity.create({
        data: {
          type: 'LEAD_CREATED',
          entity: 'Lead',
          entityId: created.id,
          actorId: user.id,
          leadId: created.id,
          clientId: client.id,
          message: `Создана заявка №${created.number}`,
          ip: meta.ip,
          userAgent: meta.userAgent,
        },
      });

      return created;
    });

    this.events.emit('lead.created', {
      leadId: lead.id,
      managerId,
      branchId: input.branchId,
      source: input.source,
    });

    return lead;
  }

  async update(user: AuthUser, id: string, input: Record<string, unknown>, meta: RequestMeta) {
    const current = await this.leadForWrite(user, id);

    if (input.phone && typeof input.phone === 'string') {
      const phoneNormalized = normalizePhone(input.phone);
      const other = await this.prisma.client.findFirst({
        where: { phoneNormalized, id: { not: current.clientId } },
      });
      if (other) {
        throw new BadRequestException(
          'Клиент с таким телефоном уже существует. Используйте существующую карточку.',
        );
      }
      await this.prisma.client.update({
        where: { id: current.clientId },
        data: { phone: input.phone, phoneNormalized },
      });
    }

    const lead = await this.prisma.lead.update({
      where: { id },
      data: input as Prisma.LeadUpdateInput,
      include: LEAD_INCLUDE,
    });

    await this.audit.log({
      type: 'LEAD_UPDATED',
      entity: 'Lead',
      entityId: id,
      actorId: user.id,
      leadId: id,
      clientId: current.clientId,
      message: `Обновлена заявка №${current.number}`,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });

    this.events.emit('lead.updated', { leadId: id, managerId: lead.managerId });
    return lead;
  }

  async updateStatus(
    user: AuthUser,
    id: string,
    status: LeadStatus,
    note: string | undefined,
    lostReason: string | undefined,
    meta: RequestMeta,
  ) {
    const current = await this.leadForWrite(user, id);
    if (current.status === status) return current;

    const isClosed = CLOSED_LEAD_STATUSES.includes(status);

    const lead = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.lead.update({
        where: { id },
        data: {
          status,
          ...(isClosed ? { closedAt: new Date() } : { closedAt: null }),
          ...(status === LeadStatus.REJECTED && lostReason ? { lostReason } : {}),
        },
        include: LEAD_INCLUDE,
      });

      await tx.leadStageHistory.create({
        data: {
          leadId: id,
          fromStatus: current.status,
          toStatus: status,
          changedById: user.id,
          note: note ?? '',
        },
      });

      if (status === LeadStatus.ENROLLED && current.childId) {
        const existingStudent = await tx.student.findFirst({
          where: { childId: current.childId, courseId: current.courseId ?? undefined },
        });
        if (!existingStudent) {
          await tx.student.create({
            data: {
              clientId: current.clientId,
              childId: current.childId,
              courseId: current.courseId,
              branchId: current.branchId,
              managerId: current.managerId,
              status: 'ACTIVE',
            },
          });
        }
      }

      await tx.activity.create({
        data: {
          type: 'LEAD_STATUS_CHANGED',
          entity: 'Lead',
          entityId: id,
          actorId: user.id,
          leadId: id,
          clientId: current.clientId,
          message: `Статус заявки №${current.number}: ${current.status} → ${status}`,
          meta: { from: current.status, to: status, note: note ?? '' },
          ip: meta.ip,
          userAgent: meta.userAgent,
        },
      });

      return updated;
    });

    this.events.emit('lead.status_changed', {
      leadId: id,
      from: current.status,
      to: status,
      managerId: lead.managerId,
    });
    return lead;
  }

  async move(
    user: AuthUser,
    id: string,
    status: LeadStatus,
    position: number,
    meta: RequestMeta,
  ) {
    const current = await this.leadForWrite(user, id);
    const statusChanged = current.status !== status;
    const isClosed = CLOSED_LEAD_STATUSES.includes(status);

    const lead = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.lead.update({
        where: { id },
        data: {
          status,
          kanbanPosition: position,
          ...(statusChanged && isClosed ? { closedAt: new Date() } : {}),
          ...(statusChanged && !isClosed ? { closedAt: null } : {}),
        },
        include: LEAD_INCLUDE,
      });
      if (statusChanged) {
        await tx.leadStageHistory.create({
          data: {
            leadId: id,
            fromStatus: current.status,
            toStatus: status,
            changedById: user.id,
            note: 'Перемещено в воронке',
          },
        });
      }
      return updated;
    });

    if (statusChanged) {
      await this.audit.log({
        type: 'LEAD_MOVED',
        entity: 'Lead',
        entityId: id,
        actorId: user.id,
        leadId: id,
        clientId: current.clientId,
        message: `Заявка №${current.number}: ${current.status} → ${status}`,
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
      this.events.emit('lead.status_changed', {
        leadId: id,
        from: current.status,
        to: status,
        managerId: lead.managerId,
      });
    }
    return lead;
  }

  async assign(user: AuthUser, id: string, managerId: string | null, meta: RequestMeta) {
    const current = await this.leadForWrite(user, id);

    if (managerId) {
      const manager = await this.prisma.user.findFirst({
        where: { id: managerId, isActive: true, role: { in: [Role.MANAGER, Role.ADMIN] } },
      });
      if (!manager) throw new BadRequestException('Менеджер не найден или заблокирован');
    }

    const lead = await this.prisma.lead.update({
      where: { id },
      data: { managerId },
      include: LEAD_INCLUDE,
    });

    await this.prisma.client.update({
      where: { id: current.clientId },
      data: { managerId },
    });

    if (managerId) {
      await this.prisma.notification.create({
        data: {
          userId: managerId,
          type: 'LEAD_ASSIGNED',
          title: `Вам назначена заявка №${current.number}`,
          body: `${current.parentName} · ${current.childName}`,
          entity: 'Lead',
          entityId: id,
        },
      });
    }

    await this.audit.log({
      type: 'LEAD_ASSIGNED',
      entity: 'Lead',
      entityId: id,
      actorId: user.id,
      leadId: id,
      clientId: current.clientId,
      message: managerId ? `Заявка №${current.number} назначена менеджеру` : `Заявка №${current.number} снята с менеджера`,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });

    this.events.emit('lead.assigned', { leadId: id, managerId });
    return lead;
  }

  async comment(user: AuthUser, id: string, text: string, meta: RequestMeta) {
    const current = await this.leadForWrite(user, id);
    const activity = await this.prisma.activity.create({
      data: {
        type: 'LEAD_COMMENT',
        entity: 'Lead',
        entityId: id,
        actorId: user.id,
        leadId: id,
        clientId: current.clientId,
        message: text,
        ip: meta.ip,
        userAgent: meta.userAgent,
      },
      include: { actor: { select: { id: true, name: true } } },
    });
    return activity;
  }

  async remove(user: AuthUser, id: string, meta: RequestMeta) {
    const current = await this.leadForWrite(user, id);
    await this.prisma.lead.delete({ where: { id } });
    await this.audit.log({
      type: 'LEAD_DELETED',
      entity: 'Lead',
      entityId: id,
      actorId: user.id,
      clientId: current.clientId,
      message: `Удалена заявка №${current.number}`,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return { ok: true };
  }

  private async leadForWrite(user: AuthUser, id: string) {
    const lead = await this.prisma.lead.findUnique({ where: { id } });
    if (!lead) throw new NotFoundException('Заявка не найдена');
    if (!canAccessManagerScoped(user, lead)) throw new ForbiddenException('Нет доступа к этой заявке');
    return lead;
  }
}
