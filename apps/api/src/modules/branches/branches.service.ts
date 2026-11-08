import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { slugify, type BranchInput } from '@kadamedu/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type { AuthUser, RequestMeta } from '../../common/auth/auth-user.interface';

const PUBLIC_SELECT = {
  id: true,
  name: true,
  slug: true,
  city: true,
  address: true,
  phone: true,
  email: true,
  whatsapp: true,
  workHours: true,
  mapEmbedUrl: true,
  routeUrl: true,
  lat: true,
  lng: true,
  photos: true,
  sortOrder: true,
} satisfies Prisma.BranchSelect;

@Injectable()
export class BranchesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async publicList() {
    return this.prisma.branch.findMany({
      where: { isActive: true },
      select: PUBLIC_SELECT,
      orderBy: { sortOrder: 'asc' },
    });
  }

  async publicBySlug(slug: string) {
    const branch = await this.prisma.branch.findFirst({
      where: { slug, isActive: true },
      select: PUBLIC_SELECT,
    });
    if (!branch) throw new NotFoundException('Филиал не найден');
    return branch;
  }

  async list() {
    return this.prisma.branch.findMany({
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      include: {
        _count: { select: { clients: true, leads: true, students: true, users: true } },
      },
    });
  }

  async create(input: BranchInput, actor: AuthUser, meta: RequestMeta) {
    const slug = input.slug ?? slugify(input.name);
    if (!slug) throw new BadRequestException('Не удалось сформировать адрес филиала');
    const exists = await this.prisma.branch.findUnique({ where: { slug } });
    if (exists) throw new BadRequestException('Филиал с таким адресом уже существует');

    const branch = await this.prisma.branch.create({
      data: {
        name: input.name,
        slug,
        city: input.city,
        address: input.address,
        phone: input.phone,
        email: input.email,
        whatsapp: input.whatsapp,
        workHours: input.workHours,
        mapEmbedUrl: input.mapEmbedUrl,
        routeUrl: input.routeUrl,
        lat: input.lat ?? null,
        lng: input.lng ?? null,
        photos: input.photos,
        isActive: input.isActive,
        sortOrder: input.sortOrder,
      },
    });

    await this.audit.log({
      type: 'BRANCH_CREATED',
      entity: 'Branch',
      entityId: branch.id,
      actorId: actor.id,
      message: `Создан филиал ${branch.name}`,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });

    return branch;
  }

  async update(id: string, input: Partial<BranchInput>, actor: AuthUser, meta: RequestMeta) {
    const current = await this.prisma.branch.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('Филиал не найден');

    if (input.slug && input.slug !== current.slug) {
      const exists = await this.prisma.branch.findUnique({ where: { slug: input.slug } });
      if (exists) throw new BadRequestException('Филиал с таким адресом уже существует');
    }

    const branch = await this.prisma.branch.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.slug !== undefined ? { slug: input.slug } : {}),
        ...(input.city !== undefined ? { city: input.city } : {}),
        ...(input.address !== undefined ? { address: input.address } : {}),
        ...(input.phone !== undefined ? { phone: input.phone } : {}),
        ...(input.email !== undefined ? { email: input.email } : {}),
        ...(input.whatsapp !== undefined ? { whatsapp: input.whatsapp } : {}),
        ...(input.workHours !== undefined ? { workHours: input.workHours } : {}),
        ...(input.mapEmbedUrl !== undefined ? { mapEmbedUrl: input.mapEmbedUrl } : {}),
        ...(input.routeUrl !== undefined ? { routeUrl: input.routeUrl } : {}),
        ...(input.lat !== undefined ? { lat: input.lat } : {}),
        ...(input.lng !== undefined ? { lng: input.lng } : {}),
        ...(input.photos !== undefined ? { photos: input.photos } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
      },
    });

    await this.audit.log({
      type: 'BRANCH_UPDATED',
      entity: 'Branch',
      entityId: id,
      actorId: actor.id,
      message: `Обновлён филиал ${branch.name}`,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });

    return branch;
  }

  async remove(id: string, actor: AuthUser, meta: RequestMeta) {
    const branch = await this.prisma.branch.findUnique({
      where: { id },
      include: {
        _count: { select: { clients: true, leads: true, students: true, users: true, appointments: true } },
      },
    });
    if (!branch) throw new NotFoundException('Филиал не найден');

    const relations = branch._count;
    const hasRelations =
      relations.clients > 0 ||
      relations.leads > 0 ||
      relations.students > 0 ||
      relations.users > 0 ||
      relations.appointments > 0;

    if (hasRelations) {
      throw new BadRequestException(
        'Филиал содержит связанные записи. Отключите его вместо удаления.',
      );
    }

    await this.prisma.branch.delete({ where: { id } });
    await this.audit.log({
      type: 'BRANCH_DELETED',
      entity: 'Branch',
      entityId: id,
      actorId: actor.id,
      message: `Удалён филиал ${branch.name}`,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return { ok: true };
  }
}
