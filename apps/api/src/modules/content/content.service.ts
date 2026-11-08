import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  slugify,
  type CourseInput,
  type FaqInput,
  type ProgramInput,
  type SiteSettingsInput,
  type TeacherInput,
  type TestimonialInput,
} from '@kadamedu/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type { AuthUser, RequestMeta } from '../../common/auth/auth-user.interface';

type ProgramInputShape = ProgramInput;
type FaqInputShape = FaqInput;
type TestimonialInputShape = TestimonialInput;

@Injectable()
export class ContentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  // -------------------------------------------------------------------------
  // Public site
  // -------------------------------------------------------------------------

  async site() {
    const [settings, branches, courses, teachers, testimonials, faq] = await Promise.all([
      this.prisma.siteSettings.findUnique({ where: { id: 'singleton' } }),
      this.prisma.branch.findMany({
        where: { isActive: true },
        orderBy: { sortOrder: 'asc' },
        select: {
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
        },
      }),
      this.prisma.course.findMany({
        where: { isActive: true },
        orderBy: { sortOrder: 'asc' },
        include: {
          programs: {
            where: { isActive: true },
            orderBy: { sortOrder: 'asc' },
            select: {
              id: true,
              title: true,
              slug: true,
              description: true,
              durationMonths: true,
              lessonsPerWeek: true,
              format: true,
              priceNote: true,
            },
          },
        },
      }),
      this.prisma.teacher.findMany({
        where: { isActive: true },
        orderBy: { sortOrder: 'asc' },
        include: { courses: { select: { id: true, title: true, slug: true } } },
      }),
      this.prisma.testimonial.findMany({
        where: { isPublished: true },
        orderBy: { sortOrder: 'asc' },
        include: { branch: { select: { name: true, slug: true } } },
      }),
      this.prisma.faq.findMany({
        where: { isPublished: true },
        orderBy: { sortOrder: 'asc' },
        select: { id: true, question: true, answer: true, category: true },
      }),
    ]);

    return { settings, branches, courses, teachers, testimonials, faq };
  }

  async publicCourse(slug: string) {
    const course = await this.prisma.course.findFirst({
      where: { slug, isActive: true },
      include: {
        programs: { where: { isActive: true }, orderBy: { sortOrder: 'asc' } },
        teachers: {
          where: { isActive: true },
          select: { id: true, name: true, photo: true, specialization: true, bio: true },
        },
      },
    });
    if (!course) throw new NotFoundException('Направление не найдено');
    return course;
  }

  // -------------------------------------------------------------------------
  // Admin lists
  // -------------------------------------------------------------------------

  coursesAdmin() {
    return this.prisma.course.findMany({
      orderBy: [{ sortOrder: 'asc' }, { title: 'asc' }],
      include: {
        _count: { select: { programs: true, teachers: true, leads: true, students: true } },
      },
    });
  }

  programsAdmin() {
    return this.prisma.program.findMany({
      orderBy: [{ sortOrder: 'asc' }, { title: 'asc' }],
      include: { course: { select: { id: true, title: true } }, _count: { select: { leads: true } } },
    });
  }

  teachersAdmin() {
    return this.prisma.teacher.findMany({
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      include: { courses: { select: { id: true, title: true } } },
    });
  }

  testimonialsAdmin() {
    return this.prisma.testimonial.findMany({
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }],
      include: { branch: { select: { id: true, name: true } } },
    });
  }

  faqAdmin() {
    return this.prisma.faq.findMany({ orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] });
  }

  async siteSettings() {
    const settings = await this.prisma.siteSettings.findUnique({ where: { id: 'singleton' } });
    if (!settings) throw new NotFoundException('Настройки сайта не найдены');
    return settings;
  }

  // -------------------------------------------------------------------------
  // Courses
  // -------------------------------------------------------------------------

  async createCourse(input: CourseInput, actor: AuthUser, meta: RequestMeta) {
    const slug = input.slug ?? slugify(input.title);
    await this.ensureUnique('course', slug);

    const course = await this.prisma.course.create({
      data: {
        title: input.title,
        slug,
        shortDescription: input.shortDescription,
        description: input.description,
        ageFrom: input.ageFrom ?? null,
        ageTo: input.ageTo ?? null,
        icon: input.icon,
        coverImage: input.coverImage,
        isActive: input.isActive,
        sortOrder: input.sortOrder,
      },
    });
    await this.auditMutation('COURSE_CREATED', 'Course', course.id, actor, meta, `Создано направление ${course.title}`);
    return course;
  }

  async updateCourse(id: string, input: Partial<CourseInput>, actor: AuthUser, meta: RequestMeta) {
    const current = await this.prisma.course.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('Направление не найдено');
    if (input.slug && input.slug !== current.slug) await this.ensureUnique('course', input.slug, id);

    const course = await this.prisma.course.update({
      where: { id },
      data: {
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.slug !== undefined ? { slug: input.slug } : {}),
        ...(input.shortDescription !== undefined ? { shortDescription: input.shortDescription } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.ageFrom !== undefined ? { ageFrom: input.ageFrom } : {}),
        ...(input.ageTo !== undefined ? { ageTo: input.ageTo } : {}),
        ...(input.icon !== undefined ? { icon: input.icon } : {}),
        ...(input.coverImage !== undefined ? { coverImage: input.coverImage } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
      },
    });
    await this.auditMutation('COURSE_UPDATED', 'Course', id, actor, meta, `Обновлено направление ${course.title}`);
    return course;
  }

  async deleteCourse(id: string, actor: AuthUser, meta: RequestMeta) {
    const course = await this.prisma.course.findUnique({
      where: { id },
      include: { _count: { select: { programs: true, leads: true, students: true } } },
    });
    if (!course) throw new NotFoundException('Направление не найдено');
    if (course._count.leads > 0 || course._count.students > 0 || course._count.programs > 0) {
      throw new BadRequestException(
        'Направление используется в программах, заявках или учениках. Отключите его вместо удаления.',
      );
    }
    await this.prisma.course.delete({ where: { id } });
    await this.auditMutation('COURSE_DELETED', 'Course', id, actor, meta, `Удалено направление ${course.title}`);
    return { ok: true };
  }

  // -------------------------------------------------------------------------
  // Programs
  // -------------------------------------------------------------------------

  async createProgram(input: ProgramInputShape, actor: AuthUser, meta: RequestMeta) {
    const slug = input.slug ?? slugify(input.title);
    await this.ensureUnique('program', slug);
    const course = await this.prisma.course.findUnique({ where: { id: input.courseId } });
    if (!course) throw new BadRequestException('Направление не найдено');

    const program = await this.prisma.program.create({
      data: {
        title: input.title,
        slug,
        courseId: input.courseId,
        description: input.description,
        durationMonths: input.durationMonths ?? null,
        lessonsPerWeek: input.lessonsPerWeek ?? null,
        format: input.format,
        priceNote: input.priceNote,
        isActive: input.isActive,
        sortOrder: input.sortOrder,
      },
    });
    await this.auditMutation('PROGRAM_CREATED', 'Program', program.id, actor, meta, `Создана программа ${program.title}`);
    return program;
  }

  async updateProgram(id: string, input: Partial<ProgramInputShape>, actor: AuthUser, meta: RequestMeta) {
    const current = await this.prisma.program.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('Программа не найдена');
    if (input.slug && input.slug !== current.slug) await this.ensureUnique('program', input.slug, id);

    const program = await this.prisma.program.update({
      where: { id },
      data: {
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.slug !== undefined ? { slug: input.slug } : {}),
        ...(input.courseId !== undefined ? { courseId: input.courseId } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.durationMonths !== undefined ? { durationMonths: input.durationMonths } : {}),
        ...(input.lessonsPerWeek !== undefined ? { lessonsPerWeek: input.lessonsPerWeek } : {}),
        ...(input.format !== undefined ? { format: input.format } : {}),
        ...(input.priceNote !== undefined ? { priceNote: input.priceNote } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
      },
    });
    await this.auditMutation('PROGRAM_UPDATED', 'Program', id, actor, meta, `Обновлена программа ${program.title}`);
    return program;
  }

  async deleteProgram(id: string, actor: AuthUser, meta: RequestMeta) {
    const program = await this.prisma.program.findUnique({
      where: { id },
      include: { _count: { select: { leads: true } } },
    });
    if (!program) throw new NotFoundException('Программа не найдена');
    if (program._count.leads > 0) {
      throw new BadRequestException('Программа используется в заявках. Отключите её вместо удаления.');
    }
    await this.prisma.program.delete({ where: { id } });
    await this.auditMutation('PROGRAM_DELETED', 'Program', id, actor, meta, `Удалена программа ${program.title}`);
    return { ok: true };
  }

  // -------------------------------------------------------------------------
  // Teachers
  // -------------------------------------------------------------------------

  async createTeacher(input: TeacherInput, actor: AuthUser, meta: RequestMeta) {
    await this.assertCoursesExist(input.courseIds);
    const teacher = await this.prisma.teacher.create({
      data: {
        name: input.name,
        photo: input.photo,
        bio: input.bio,
        specialization: input.specialization,
        experienceYears: input.experienceYears ?? null,
        isActive: input.isActive,
        sortOrder: input.sortOrder,
        courses: { connect: input.courseIds.map((id) => ({ id })) },
      },
      include: { courses: true },
    });
    await this.auditMutation('TEACHER_CREATED', 'Teacher', teacher.id, actor, meta, `Добавлен преподаватель ${teacher.name}`);
    return teacher;
  }

  async updateTeacher(id: string, input: Partial<TeacherInput>, actor: AuthUser, meta: RequestMeta) {
    const current = await this.prisma.teacher.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('Преподаватель не найден');
    if (input.courseIds) await this.assertCoursesExist(input.courseIds);

    const teacher = await this.prisma.teacher.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.photo !== undefined ? { photo: input.photo } : {}),
        ...(input.bio !== undefined ? { bio: input.bio } : {}),
        ...(input.specialization !== undefined ? { specialization: input.specialization } : {}),
        ...(input.experienceYears !== undefined ? { experienceYears: input.experienceYears } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
        ...(input.courseIds !== undefined
          ? { courses: { set: input.courseIds.map((courseId) => ({ id: courseId })) } }
          : {}),
      },
      include: { courses: true },
    });
    await this.auditMutation('TEACHER_UPDATED', 'Teacher', id, actor, meta, `Обновлён преподаватель ${teacher.name}`);
    return teacher;
  }

  async deleteTeacher(id: string, actor: AuthUser, meta: RequestMeta) {
    const teacher = await this.prisma.teacher.findUnique({ where: { id } });
    if (!teacher) throw new NotFoundException('Преподаватель не найден');
    await this.prisma.teacher.delete({ where: { id } });
    await this.auditMutation('TEACHER_DELETED', 'Teacher', id, actor, meta, `Удалён преподаватель ${teacher.name}`);
    return { ok: true };
  }

  // -------------------------------------------------------------------------
  // Testimonials
  // -------------------------------------------------------------------------

  async createTestimonial(input: TestimonialInputShape, actor: AuthUser, meta: RequestMeta) {
    const testimonial = await this.prisma.testimonial.create({
      data: {
        authorName: input.authorName,
        childName: input.childName,
        text: input.text,
        rating: input.rating,
        branchId: input.branchId ?? null,
        isPublished: input.isPublished,
        sortOrder: input.sortOrder,
      },
    });
    await this.auditMutation('TESTIMONIAL_CREATED', 'Testimonial', testimonial.id, actor, meta, 'Добавлен отзыв');
    return testimonial;
  }

  async updateTestimonial(id: string, input: Partial<TestimonialInputShape>, actor: AuthUser, meta: RequestMeta) {
    const current = await this.prisma.testimonial.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('Отзыв не найден');
    const testimonial = await this.prisma.testimonial.update({
      where: { id },
      data: {
        ...(input.authorName !== undefined ? { authorName: input.authorName } : {}),
        ...(input.childName !== undefined ? { childName: input.childName } : {}),
        ...(input.text !== undefined ? { text: input.text } : {}),
        ...(input.rating !== undefined ? { rating: input.rating } : {}),
        ...(input.branchId !== undefined ? { branchId: input.branchId } : {}),
        ...(input.isPublished !== undefined ? { isPublished: input.isPublished } : {}),
        ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
      },
    });
    await this.auditMutation('TESTIMONIAL_UPDATED', 'Testimonial', id, actor, meta, 'Обновлён отзыв');
    return testimonial;
  }

  async deleteTestimonial(id: string, actor: AuthUser, meta: RequestMeta) {
    await this.prisma.testimonial.delete({ where: { id } });
    await this.auditMutation('TESTIMONIAL_DELETED', 'Testimonial', id, actor, meta, 'Удалён отзыв');
    return { ok: true };
  }

  // -------------------------------------------------------------------------
  // FAQ
  // -------------------------------------------------------------------------

  async createFaq(input: FaqInputShape, actor: AuthUser, meta: RequestMeta) {
    const faq = await this.prisma.faq.create({
      data: {
        question: input.question,
        answer: input.answer,
        category: input.category,
        isPublished: input.isPublished,
        sortOrder: input.sortOrder,
      },
    });
    await this.auditMutation('FAQ_CREATED', 'Faq', faq.id, actor, meta, 'Добавлен вопрос FAQ');
    return faq;
  }

  async updateFaq(id: string, input: Partial<FaqInputShape>, actor: AuthUser, meta: RequestMeta) {
    const current = await this.prisma.faq.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('Вопрос не найден');
    const faq = await this.prisma.faq.update({
      where: { id },
      data: {
        ...(input.question !== undefined ? { question: input.question } : {}),
        ...(input.answer !== undefined ? { answer: input.answer } : {}),
        ...(input.category !== undefined ? { category: input.category } : {}),
        ...(input.isPublished !== undefined ? { isPublished: input.isPublished } : {}),
        ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
      },
    });
    await this.auditMutation('FAQ_UPDATED', 'Faq', id, actor, meta, 'Обновлён вопрос FAQ');
    return faq;
  }

  async deleteFaq(id: string, actor: AuthUser, meta: RequestMeta) {
    await this.prisma.faq.delete({ where: { id } });
    await this.auditMutation('FAQ_DELETED', 'Faq', id, actor, meta, 'Удалён вопрос FAQ');
    return { ok: true };
  }

  // -------------------------------------------------------------------------
  // Site settings
  // -------------------------------------------------------------------------

  async updateSiteSettings(input: SiteSettingsInput, actor: AuthUser, meta: RequestMeta) {
    const settings = await this.prisma.siteSettings.upsert({
      where: { id: 'singleton' },
      update: {
        orgName: input.orgName,
        tagline: input.tagline,
        description: input.description,
        phone: input.phone,
        email: input.email,
        whatsapp: input.whatsapp,
        instagram: input.instagram,
        telegram: input.telegram,
        legalAddress: input.legalAddress,
        bin: input.bin,
        workHours: input.workHours,
        updatedById: actor.id,
      },
      create: {
        id: 'singleton',
        orgName: input.orgName,
        tagline: input.tagline,
        description: input.description,
        phone: input.phone,
        email: input.email,
        whatsapp: input.whatsapp,
        instagram: input.instagram,
        telegram: input.telegram,
        legalAddress: input.legalAddress,
        bin: input.bin,
        workHours: input.workHours,
        updatedById: actor.id,
      },
    });
    await this.auditMutation('SITE_SETTINGS_UPDATED', 'SiteSettings', settings.id, actor, meta, 'Обновлены настройки сайта');
    return settings;
  }

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  private async assertCoursesExist(ids: string[]) {
    if (ids.length === 0) return;
    const count = await this.prisma.course.count({ where: { id: { in: ids } } });
    if (count !== ids.length) throw new BadRequestException('Одно из направлений не найдено');
  }

  private async ensureUnique(kind: 'course' | 'program', slug: string, exceptId?: string) {
    const existing =
      kind === 'course'
        ? await this.prisma.course.findUnique({ where: { slug } })
        : await this.prisma.program.findUnique({ where: { slug } });
    if (existing && existing.id !== exceptId) {
      throw new BadRequestException('Запись с таким адресом (slug) уже существует');
    }
  }

  private async auditMutation(
    type: string,
    entity: string,
    entityId: string,
    actor: AuthUser,
    meta: RequestMeta,
    message: string,
  ) {
    await this.audit.log({
      type,
      entity,
      entityId,
      actorId: actor.id,
      message,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
  }
}
