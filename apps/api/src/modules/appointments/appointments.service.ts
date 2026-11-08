import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  AppointmentStatus,
  AppointmentType,
  LeadStatus,
  Prisma,
  Role,
} from '@prisma/client';
import { z } from 'zod';
import { canViewAllRecords } from '@kadamedu/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import type { AuthUser, RequestMeta } from '../../common/auth/auth-user.interface';

export const appointmentBaseSchema = z.object({
  title: z.string().trim().max(200).optional().default(''),
  type: z.enum(['TRIAL', 'REGULAR', 'CONSULTATION']).default('TRIAL'),
  status: z.enum(['SCHEDULED', 'CONFIRMED', 'COMPLETED', 'CANCELLED', 'NO_SHOW']).default('SCHEDULED'),
  clientId: z.string().trim().min(1).nullable().optional(),
  childId: z.string().trim().min(1).nullable().optional(),
  leadId: z.string().trim().min(1).nullable().optional(),
  studentId: z.string().trim().min(1).nullable().optional(),
  courseId: z.string().trim().min(1).nullable().optional(),
  branchId: z.string().trim().min(1).nullable().optional(),
  managerId: z.string().trim().min(1).nullable().optional(),
  startsAt: z.coerce.date(),
  endsAt: z.coerce.date(),
  notes: z.string().trim().max(3000).optional().default(''),
});

export const appointmentCreateSchema = appointmentBaseSchema.refine(
  (value) => value.endsAt.getTime() > value.startsAt.getTime(),
  {
    message: 'Время окончания должно быть позже начала',
    path: ['endsAt'],
  },
);

export const appointmentUpdateSchema = appointmentBaseSchema.partial();

export const appointmentQuerySchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  branchId: z.string().trim().max(40).optional(),
  courseId: z.string().trim().max(40).optional(),
  managerId: z.string().trim().max(40).optional(),
  status: z.enum(['SCHEDULED', 'CONFIRMED', 'COMPLETED', 'CANCELLED', 'NO_SHOW']).optional(),
  type: z.enum(['TRIAL', 'REGULAR', 'CONSULTATION']).optional(),
});

export const appointmentStatusSchema = z.object({
  status: z.enum(['SCHEDULED', 'CONFIRMED', 'COMPLETED', 'CANCELLED', 'NO_SHOW']),
  note: z.string().trim().max(1000).optional(),
});

const APPOINTMENT_INCLUDE = {
  client: { select: { id: true, parentName: true, phone: true } },
  child: { select: { id: true, name: true, age: true } },
  lead: { select: { id: true, number: true, status: true } },
  student: { select: { id: true, status: true } },
  course: { select: { id: true, title: true } },
  branch: { select: { id: true, name: true } },
  manager: { select: { id: true, name: true, avatarUrl: true } },
} satisfies Prisma.AppointmentInclude;

@Injectable()
export class AppointmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeGateway,
    private readonly events: EventEmitter2,
  ) {}

  async list(user: AuthUser, query: z.infer<typeof appointmentQuerySchema>) {
    const from = query.from ?? this.startOfDay(new Date());
    const to = query.to ?? new Date(from.getTime() + 30 * 24 * 60 * 60 * 1000);

    const where: Prisma.AppointmentWhereInput = {
      AND: [
        this.scope(user),
        { startsAt: { gte: from, lt: to } },
        query.branchId ? { branchId: query.branchId } : {},
        query.courseId ? { courseId: query.courseId } : {},
        query.managerId ? { managerId: query.managerId } : {},
        query.status ? { status: query.status as AppointmentStatus } : {},
        query.type ? { type: query.type as AppointmentType } : {},
      ],
    };

    const items = await this.prisma.appointment.findMany({
      where,
      include: APPOINTMENT_INCLUDE,
      orderBy: { startsAt: 'asc' },
      take: 1000,
    });

    return { from, to, items };
  }

  async get(user: AuthUser, id: string) {
    const appointment = await this.prisma.appointment.findUnique({
      where: { id },
      include: {
        ...APPOINTMENT_INCLUDE,
        client: {
          select: {
            id: true,
            parentName: true,
            phone: true,
            children: { select: { id: true, name: true, age: true } },
          },
        },
      },
    });
    if (!appointment) throw new NotFoundException('Занятие не найдено');
    this.assertAccess(user, appointment);
    return appointment;
  }

  async create(
    user: AuthUser,
    input: z.infer<typeof appointmentCreateSchema>,
    meta: RequestMeta,
  ) {
    await this.assertLinks(input);
    const managerId =
      input.managerId === undefined
        ? user.role === Role.MANAGER
          ? user.id
          : null
        : input.managerId;

    await this.assertNoConflict(input.startsAt, input.endsAt, managerId, input.leadId ?? null);

    const appointment = await this.prisma.$transaction(async (tx) => {
      const created = await tx.appointment.create({
        data: {
          title: input.title,
          type: input.type as AppointmentType,
          status: input.status as AppointmentStatus,
          clientId: input.clientId ?? null,
          childId: input.childId ?? null,
          leadId: input.leadId ?? null,
          studentId: input.studentId ?? null,
          courseId: input.courseId ?? null,
          branchId: input.branchId ?? null,
          managerId,
          startsAt: input.startsAt,
          endsAt: input.endsAt,
          notes: input.notes,
        },
        include: APPOINTMENT_INCLUDE,
      });

      if (input.type === 'TRIAL' && input.leadId) {
        const lead = await tx.lead.findUnique({ where: { id: input.leadId } });
        if (
          lead &&
          ([LeadStatus.NEW, LeadStatus.FIRST_CONTACT, LeadStatus.CONSULTATION] as LeadStatus[]).includes(lead.status)
        ) {
          await tx.lead.update({
            where: { id: lead.id },
            data: { status: LeadStatus.TRIAL_BOOKED, nextActionAt: input.startsAt },
          });
          await tx.leadStageHistory.create({
            data: {
              leadId: lead.id,
              fromStatus: lead.status,
              toStatus: LeadStatus.TRIAL_BOOKED,
              changedById: user.id,
              note: 'Запись на пробное занятие',
            },
          });
        }
      }

      return created;
    });

    await this.audit.log({
      type: 'APPOINTMENT_CREATED',
      entity: 'Appointment',
      entityId: appointment.id,
      actorId: user.id,
      leadId: appointment.leadId,
      clientId: appointment.clientId,
      message: `Создано занятие: ${this.label(appointment)}`,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });

    this.realtime.emitToInbox('appointment.created', appointment);
    this.events.emit('appointment.created', { appointmentId: appointment.id });
    return appointment;
  }

  async update(
    user: AuthUser,
    id: string,
    input: z.infer<typeof appointmentUpdateSchema>,
    meta: RequestMeta,
  ) {
    const current = await this.prisma.appointment.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('Занятие не найдено');
    this.assertAccess(user, current);
    await this.assertLinks(input);

    if (input.startsAt && input.endsAt) {
      await this.assertNoConflict(input.startsAt, input.endsAt, current.managerId, current.leadId, id);
    }

    const appointment = await this.prisma.appointment.update({
      where: { id },
      data: {
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.type !== undefined ? { type: input.type as AppointmentType } : {}),
        ...(input.status !== undefined ? { status: input.status as AppointmentStatus } : {}),
        ...(input.clientId !== undefined ? { clientId: input.clientId } : {}),
        ...(input.childId !== undefined ? { childId: input.childId } : {}),
        ...(input.leadId !== undefined ? { leadId: input.leadId } : {}),
        ...(input.studentId !== undefined ? { studentId: input.studentId } : {}),
        ...(input.courseId !== undefined ? { courseId: input.courseId } : {}),
        ...(input.branchId !== undefined ? { branchId: input.branchId } : {}),
        ...(input.managerId !== undefined ? { managerId: input.managerId } : {}),
        ...(input.startsAt !== undefined ? { startsAt: input.startsAt } : {}),
        ...(input.endsAt !== undefined ? { endsAt: input.endsAt } : {}),
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
      },
      include: APPOINTMENT_INCLUDE,
    });

    await this.audit.log({
      type: 'APPOINTMENT_UPDATED',
      entity: 'Appointment',
      entityId: id,
      actorId: user.id,
      leadId: appointment.leadId,
      clientId: appointment.clientId,
      message: `Обновлено занятие: ${this.label(appointment)}`,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });

    this.realtime.emitToInbox('appointment.updated', appointment);
    return appointment;
  }

  async setStatus(
    user: AuthUser,
    id: string,
    input: z.infer<typeof appointmentStatusSchema>,
    meta: RequestMeta,
  ) {
    const current = await this.prisma.appointment.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('Занятие не найдено');
    this.assertAccess(user, current);

    const appointment = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.appointment.update({
        where: { id },
        data: { status: input.status as AppointmentStatus, ...(input.note ? { notes: input.note } : {}) },
        include: APPOINTMENT_INCLUDE,
      });

      if (input.status === 'COMPLETED' && current.type === 'TRIAL' && current.leadId) {
        const lead = await tx.lead.findUnique({ where: { id: current.leadId } });
        if (lead && ([LeadStatus.TRIAL_BOOKED, LeadStatus.CONSULTATION] as LeadStatus[]).includes(lead.status)) {
          await tx.lead.update({ where: { id: lead.id }, data: { status: LeadStatus.TRIAL_COMPLETED } });
          await tx.leadStageHistory.create({
            data: {
              leadId: lead.id,
              fromStatus: lead.status,
              toStatus: LeadStatus.TRIAL_COMPLETED,
              changedById: user.id,
              note: input.note ?? 'Пробное занятие проведено',
            },
          });
        }
      }

      return updated;
    });

    await this.audit.log({
      type: 'APPOINTMENT_STATUS_CHANGED',
      entity: 'Appointment',
      entityId: id,
      actorId: user.id,
      leadId: appointment.leadId,
      clientId: appointment.clientId,
      message: `Статус занятия: ${input.status}`,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });

    this.realtime.emitToInbox('appointment.updated', appointment);
    this.events.emit('appointment.completed', {
      appointmentId: id,
      status: input.status,
      leadId: appointment.leadId,
    });
    return appointment;
  }

  async remove(user: AuthUser, id: string, meta: RequestMeta) {
    const current = await this.prisma.appointment.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('Занятие не найдено');
    this.assertAccess(user, current);

    await this.prisma.appointment.delete({ where: { id } });
    await this.audit.log({
      type: 'APPOINTMENT_DELETED',
      entity: 'Appointment',
      entityId: id,
      actorId: user.id,
      leadId: current.leadId,
      clientId: current.clientId,
      message: 'Занятие удалено',
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    this.realtime.emitToInbox('appointment.deleted', { id });
    return { ok: true };
  }

  private scope(user: AuthUser): Prisma.AppointmentWhereInput {
    if (canViewAllRecords(user.role)) return {};
    return {
      OR: [
        { managerId: user.id },
        { managerId: null },
        ...(user.branchId ? [{ branchId: user.branchId }] : []),
      ],
    };
  }

  private assertAccess(user: AuthUser, appointment: { managerId: string | null; branchId: string | null }) {
    if (canViewAllRecords(user.role)) return;
    if (appointment.managerId === user.id || appointment.managerId === null) return;
    if (user.branchId && appointment.branchId === user.branchId) return;
    throw new ForbiddenException('Занятие закреплено за другим сотрудником');
  }

  private async assertNoConflict(
    startsAt: Date,
    endsAt: Date,
    managerId: string | null,
    leadId: string | null,
    exceptId?: string,
  ) {
    if (managerId) {
      const conflict = await this.prisma.appointment.findFirst({
        where: {
          id: { not: exceptId },
          managerId,
          status: { in: [AppointmentStatus.SCHEDULED, AppointmentStatus.CONFIRMED] },
          startsAt: { lt: endsAt },
          endsAt: { gt: startsAt },
        },
        select: { id: true, title: true, startsAt: true },
      });
      if (conflict) {
        throw new BadRequestException(
          `У сотрудника уже есть занятие в это время (${conflict.title || conflict.id}).`,
        );
      }
    }

    if (leadId) {
      const conflict = await this.prisma.appointment.findFirst({
        where: {
          id: { not: exceptId },
          leadId,
          status: { in: [AppointmentStatus.SCHEDULED, AppointmentStatus.CONFIRMED] },
          startsAt: { lt: endsAt },
          endsAt: { gt: startsAt },
        },
        select: { id: true },
      });
      if (conflict) throw new BadRequestException('У заявки уже есть занятие в это время.');
    }
  }

  private async assertLinks(input: {
    clientId?: string | null;
    childId?: string | null;
    leadId?: string | null;
    studentId?: string | null;
    courseId?: string | null;
    branchId?: string | null;
    managerId?: string | null;
  }) {
    const checks: Array<[string | null | undefined, () => Promise<number>, string]> = [
      [input.clientId, () => this.prisma.client.count({ where: { id: input.clientId! } }), 'Клиент не найден'],
      [input.childId, () => this.prisma.child.count({ where: { id: input.childId! } }), 'Ребёнок не найден'],
      [input.leadId, () => this.prisma.lead.count({ where: { id: input.leadId! } }), 'Заявка не найдена'],
      [input.studentId, () => this.prisma.student.count({ where: { id: input.studentId! } }), 'Ученик не найден'],
      [input.courseId, () => this.prisma.course.count({ where: { id: input.courseId! } }), 'Направление не найдено'],
      [input.branchId, () => this.prisma.branch.count({ where: { id: input.branchId! } }), 'Филиал не найден'],
      [
        input.managerId,
        () =>
          this.prisma.user.count({
            where: { id: input.managerId!, isActive: true, role: { in: ['ADMIN', 'MANAGER', 'SUPERVISOR'] } },
          }),
        'Сотрудник не найден',
      ],
    ];

    for (const [value, check, message] of checks) {
      if (!value) continue;
      if ((await check()) === 0) throw new BadRequestException(message);
    }
  }

  private label(appointment: { title: string; startsAt: Date; type: AppointmentType }) {
    return appointment.title || `${appointment.type} ${appointment.startsAt.toISOString()}`;
  }

  private startOfDay(date: Date): Date {
    const copy = new Date(date);
    copy.setHours(0, 0, 0, 0);
    return copy;
  }
}
