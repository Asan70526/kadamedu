import {
  courseSchema,
  faqSchema,
  programSchema,
  siteSettingsSchema,
  slugify,
  teacherSchema,
  testimonialSchema,
} from '@kadamedu/shared';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import type { JWTVerifyGetKey } from 'jose';
import { withSql, type Sql } from '../../db/client';
import type { AppEnv } from '../../env';
import { createAuthRequired } from '../../middleware/auth';
import { requirePermission } from '../../middleware/permission';
import { conflict, notFound, validationError } from '../../lib/errors';
import { getWaitUntil } from '../../lib/execution';

type Row = Record<string, unknown> & { id: string };
type BodySchema<T> = z.ZodType<T>;
const coursePatch = courseSchema.partial();
const programPatch = programSchema.partial();
const teacherPatch = teacherSchema.partial();
const testimonialPatch = testimonialSchema.partial();
const faqPatch = faqSchema.partial();

function newId(): string {
  return `c${crypto.randomUUID().replaceAll('-', '').slice(0, 24)}`;
}

function parseBody<T>(schema: BodySchema<T>, value: unknown, label: string): T {
  const result = schema.safeParse(value);
  if (!result.success) throw validationError(`Некорректные данные: ${label}`, result.error.flatten());
  return result.data;
}

function requestMeta(c: Context<AppEnv>) {
  return {
    ip: c.req.header('cf-connecting-ip') ?? c.req.header('x-forwarded-for')?.split(',')[0]?.trim(),
    userAgent: c.req.header('user-agent')?.slice(0, 500),
  };
}

function isUniqueViolation(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'code' in error && error.code === '23505');
}

async function insertRow(sql: unknown, table: string, data: Record<string, unknown>): Promise<Row> {
  const executor = sql as any;
  const entries = Object.entries(data);
  const columns = [...entries.map(([key]) => `"${key}"`), '"updatedAt"'].join(', ');
  const placeholders = `${entries.map((_, index) => `$${index + 1}`).join(', ')}, NOW()`;
  const rows = (await executor.unsafe(
    `INSERT INTO "${table}" (${columns}) VALUES (${placeholders}) RETURNING *`,
    entries.map(([, value]) => value),
  )) as Row[];
  const row = rows[0];
  if (!row) throw new Error(`${table} insert returned no row`);
  return row;
}

async function updateRow(
  sql: unknown,
  table: string,
  id: string,
  data: Record<string, unknown>,
): Promise<Row | null> {
  const executor = sql as any;
  const entries = Object.entries(data).filter(([, value]) => value !== undefined);
  if (entries.length === 0) throw validationError('Нет полей для обновления');
  const assignments = entries.map(([key], index) => `"${key}" = $${index + 1}`).join(', ');
  const rows = (await executor.unsafe(
    `UPDATE "${table}" SET ${assignments}, "updatedAt" = NOW() WHERE id = $${entries.length + 1} RETURNING *`,
    [...entries.map(([, value]) => value), id],
  )) as Row[];
  return rows[0] ?? null;
}

async function writeAudit(
  sql: unknown,
  input: { type: string; entity: string; entityId: string; actorId: string; message: string; ip?: string; userAgent?: string },
) {
  const executor = sql as any;
  await executor`
    INSERT INTO activities (id, type, entity, "entityId", "actorId", message, ip, "userAgent", "createdAt")
    VALUES (
      ${newId()}, ${input.type}, ${input.entity}, ${input.entityId}, ${input.actorId},
      ${input.message}, ${input.ip ?? null}, ${input.userAgent ?? null}, NOW()
    )
  `;
}

async function insertAudited(
  sql: Sql,
  table: string,
  data: Record<string, unknown>,
  audit: { type: string; entity: string; actorId: string; message: (row: Row) => string; ip?: string; userAgent?: string },
): Promise<Row> {
  return sql.begin(async (tx) => {
    const row = await insertRow(tx, table, data);
    await writeAudit(tx, { ...audit, entityId: row.id, message: audit.message(row) });
    return row;
  });
}

async function updateAudited(
  sql: Sql,
  table: string,
  id: string,
  data: Record<string, unknown>,
  audit: { type: string; entity: string; actorId: string; message: (row: Row) => string; ip?: string; userAgent?: string },
): Promise<Row> {
  return sql.begin(async (tx) => {
    const row = await updateRow(tx, table, id, data);
    if (!row) throw notFound('Запись не найдена');
    await writeAudit(tx, { ...audit, entityId: id, message: audit.message(row) });
    return row;
  });
}

export function createContentRoutes(options?: { keySet?: JWTVerifyGetKey }) {
  const routes = new Hono<AppEnv>();
  const auth = createAuthRequired(options?.keySet ? { keySet: options.keySet } : undefined);
  const read = requirePermission('content:read');
  const write = requirePermission('content:write');

  routes.get('/content/courses', auth, read, async (c) =>
    withSql(c.env, getWaitUntil(c), async (sql) => {
      const rows = await sql<Row[]>`
        SELECT c.*,
          json_build_object(
            'programs', (SELECT count(*)::int FROM programs p WHERE p."courseId" = c.id),
            'teachers', (SELECT count(*)::int FROM "_CourseToTeacher" ct WHERE ct."A" = c.id),
            'leads', (SELECT count(*)::int FROM leads l WHERE l."courseId" = c.id),
            'students', (SELECT count(*)::int FROM students s WHERE s."courseId" = c.id)
          ) AS "_count"
        FROM courses c ORDER BY c."sortOrder", c.title
      `;
      return c.json(rows);
    }),
  );

  routes.post('/content/courses', auth, write, async (c) => {
    const body = parseBody(courseSchema, await c.req.json().catch(() => null), 'направление');
    const actor = c.get('authUser');
    const meta = requestMeta(c);
    const data = {
      id: newId(),
      title: body.title,
      slug: body.slug ?? slugify(body.title),
      shortDescription: body.shortDescription ?? '',
      description: body.description ?? '',
      ageFrom: body.ageFrom ?? null,
      ageTo: body.ageTo ?? null,
      icon: body.icon ?? null,
      coverImage: body.coverImage ?? null,
      isActive: body.isActive,
      sortOrder: body.sortOrder,
    };
    if (!data.slug) throw validationError('Не удалось сформировать адрес направления');
    try {
      const row = await withSql(c.env, getWaitUntil(c), (sql) =>
        insertAudited(sql, 'courses', data, {
          type: 'COURSE_CREATED',
          entity: 'Course',
          actorId: actor.id,
          message: (created) => `Создано направление ${created.title}`,
          ...meta,
        }),
      );
      return c.json(row, 201);
    } catch (error) {
      if (isUniqueViolation(error)) throw conflict('Запись с таким адресом (slug) уже существует');
      throw error;
    }
  });

  routes.patch('/content/courses/:id', auth, write, async (c) => {
    const body = parseBody(coursePatch, await c.req.json().catch(() => null), 'направление');
    const data = { ...body };
    try {
      const row = await withSql(c.env, getWaitUntil(c), (sql) =>
        updateAudited(sql, 'courses', c.req.param('id'), data, {
          type: 'COURSE_UPDATED',
          entity: 'Course',
          actorId: c.get('authUser').id,
          message: (updated) => `Обновлено направление ${updated.title}`,
          ...requestMeta(c),
        }),
      );
      return c.json(row);
    } catch (error) {
      if (isUniqueViolation(error)) throw conflict('Запись с таким адресом (slug) уже существует');
      throw error;
    }
  });

  routes.delete('/content/courses/:id', auth, write, async (c) =>
    withSql(c.env, getWaitUntil(c), async (sql) =>
      sql.begin(async (tx) => {
        const rows = await tx<Row[]>`SELECT id, title FROM courses WHERE id = ${c.req.param('id')} FOR UPDATE`;
        const course = rows[0];
        if (!course) throw notFound('Направление не найдено');
        const counts = await tx<{ count: number }[]>`
          SELECT (
            (SELECT count(*) FROM programs WHERE "courseId" = ${course.id}) +
            (SELECT count(*) FROM leads WHERE "courseId" = ${course.id}) +
            (SELECT count(*) FROM students WHERE "courseId" = ${course.id})
          )::int AS count
        `;
        if ((counts[0]?.count ?? 0) > 0) {
          throw validationError('Направление используется в программах, заявках или учениках. Отключите его вместо удаления.');
        }
        await tx`DELETE FROM courses WHERE id = ${course.id}`;
        await writeAudit(tx, {
          type: 'COURSE_DELETED', entity: 'Course', entityId: course.id,
          actorId: c.get('authUser').id, message: `Удалено направление ${course.title}`,
          ...requestMeta(c),
        });
        return c.json({ ok: true });
      }),
    ),
  );

  routes.get('/content/programs', auth, read, async (c) =>
    withSql(c.env, getWaitUntil(c), async (sql) => {
      const rows = await sql<Row[]>`
        SELECT p.*, json_build_object('id', c.id, 'title', c.title) AS course,
          json_build_object('leads', (SELECT count(*)::int FROM leads l WHERE l."programId" = p.id)) AS "_count"
        FROM programs p INNER JOIN courses c ON c.id = p."courseId"
        ORDER BY p."sortOrder", p.title
      `;
      return c.json(rows);
    }),
  );

  routes.post('/content/programs', auth, write, async (c) => {
    const body = parseBody(programSchema, await c.req.json().catch(() => null), 'программа');
    const actor = c.get('authUser');
    const data = {
      id: newId(),
      title: body.title,
      slug: body.slug ?? slugify(body.title),
      courseId: body.courseId,
      description: body.description ?? '',
      durationMonths: body.durationMonths ?? null,
      lessonsPerWeek: body.lessonsPerWeek ?? null,
      format: body.format ?? '',
      priceNote: body.priceNote ?? '',
      isActive: body.isActive,
      sortOrder: body.sortOrder,
    };
    if (!data.slug) throw validationError('Не удалось сформировать адрес программы');
    try {
      const row = await withSql(c.env, getWaitUntil(c), (sql) =>
        insertAudited(sql, 'programs', data, {
          type: 'PROGRAM_CREATED', entity: 'Program', actorId: actor.id,
          message: (created) => `Создана программа ${created.title}`, ...requestMeta(c),
        }),
      );
      return c.json(row, 201);
    } catch (error) {
      if (isUniqueViolation(error)) throw conflict('Запись с таким адресом (slug) уже существует');
      throw error;
    }
  });

  routes.patch('/content/programs/:id', auth, write, async (c) => {
    const body = parseBody(programPatch, await c.req.json().catch(() => null), 'программа');
    try {
      const row = await withSql(c.env, getWaitUntil(c), (sql) =>
        updateAudited(sql, 'programs', c.req.param('id'), body, {
          type: 'PROGRAM_UPDATED', entity: 'Program', actorId: c.get('authUser').id,
          message: (updated) => `Обновлена программа ${updated.title}`, ...requestMeta(c),
        }),
      );
      return c.json(row);
    } catch (error) {
      if (isUniqueViolation(error)) throw conflict('Запись с таким адресом (slug) уже существует');
      throw error;
    }
  });

  routes.delete('/content/programs/:id', auth, write, async (c) =>
    withSql(c.env, getWaitUntil(c), async (sql) =>
      sql.begin(async (tx) => {
        const rows = await tx<Row[]>`SELECT id, title FROM programs WHERE id = ${c.req.param('id')} FOR UPDATE`;
        const program = rows[0];
        if (!program) throw notFound('Программа не найдена');
        const counts = await tx<{ count: number }[]>`
          SELECT count(*)::int AS count FROM leads WHERE "programId" = ${program.id}
        `;
        if ((counts[0]?.count ?? 0) > 0) {
          throw validationError('Программа используется в заявках. Отключите её вместо удаления.');
        }
        await tx`DELETE FROM programs WHERE id = ${program.id}`;
        await writeAudit(tx, {
          type: 'PROGRAM_DELETED', entity: 'Program', entityId: program.id,
          actorId: c.get('authUser').id, message: `Удалена программа ${program.title}`,
          ...requestMeta(c),
        });
        return c.json({ ok: true });
      }),
    ),
  );

  routes.get('/content/teachers', auth, read, async (c) =>
    withSql(c.env, getWaitUntil(c), async (sql) => {
      const rows = await sql<Row[]>`
        SELECT t.*,
          COALESCE(json_agg(json_build_object('id', c.id, 'title', c.title))
            FILTER (WHERE c.id IS NOT NULL), '[]'::json) AS courses
        FROM teachers t
        LEFT JOIN "_CourseToTeacher" ct ON ct."B" = t.id
        LEFT JOIN courses c ON c.id = ct."A"
        GROUP BY t.id
        ORDER BY t."sortOrder", t.name
      `;
      return c.json(rows);
    }),
  );

  routes.post('/content/teachers', auth, write, async (c) => {
    const body = parseBody(teacherSchema, await c.req.json().catch(() => null), 'преподаватель');
    const actor = c.get('authUser');
    const row = await withSql(c.env, getWaitUntil(c), async (sql) =>
      sql.begin(async (tx) => {
        if (body.courseIds.length) {
          const courses = await tx<{ count: number }[]>`
            SELECT count(*)::int AS count FROM courses WHERE id = ANY(${tx.array(body.courseIds)})
          `;
          if ((courses[0]?.count ?? 0) !== body.courseIds.length) {
            throw validationError('Одно из направлений не найдено');
          }
        }
        const teacher = await insertRow(tx, 'teachers', {
          id: newId(), name: body.name, photo: body.photo ?? null, bio: body.bio ?? '',
          specialization: body.specialization ?? '', experienceYears: body.experienceYears ?? null,
          isActive: body.isActive, sortOrder: body.sortOrder,
        });
        for (const courseId of body.courseIds) {
          await tx`INSERT INTO "_CourseToTeacher" ("A", "B") VALUES (${courseId}, ${teacher.id})`;
        }
        await writeAudit(tx, {
          type: 'TEACHER_CREATED', entity: 'Teacher', entityId: teacher.id,
          actorId: actor.id, message: `Добавлен преподаватель ${teacher.name}`, ...requestMeta(c),
        });
        return teacher;
      }),
    );
    return c.json(row, 201);
  });

  routes.patch('/content/teachers/:id', auth, write, async (c) => {
    const body = parseBody(teacherPatch, await c.req.json().catch(() => null), 'преподаватель');
    const row = await withSql(c.env, getWaitUntil(c), async (sql) =>
      sql.begin(async (tx) => {
        if (body.courseIds?.length) {
          const courses = await tx<{ count: number }[]>`
            SELECT count(*)::int AS count FROM courses WHERE id = ANY(${tx.array(body.courseIds)})
          `;
          if ((courses[0]?.count ?? 0) !== body.courseIds.length) {
            throw validationError('Одно из направлений не найдено');
          }
        }
        const { courseIds, ...teacherData } = body;
        const teacher = await updateRow(tx, 'teachers', c.req.param('id'), teacherData);
        if (!teacher) throw notFound('Преподаватель не найден');
        if (courseIds !== undefined) {
          await tx`DELETE FROM "_CourseToTeacher" WHERE "B" = ${teacher.id}`;
          for (const courseId of courseIds) {
            await tx`INSERT INTO "_CourseToTeacher" ("A", "B") VALUES (${courseId}, ${teacher.id})`;
          }
        }
        await writeAudit(tx, {
          type: 'TEACHER_UPDATED', entity: 'Teacher', entityId: teacher.id,
          actorId: c.get('authUser').id, message: `Обновлён преподаватель ${teacher.name}`,
          ...requestMeta(c),
        });
        return teacher;
      }),
    );
    return c.json(row);
  });

  routes.delete('/content/teachers/:id', auth, write, async (c) =>
    withSql(c.env, getWaitUntil(c), async (sql) =>
      sql.begin(async (tx) => {
        const rows = await tx<Row[]>`DELETE FROM teachers WHERE id = ${c.req.param('id')} RETURNING id, name`;
        const teacher = rows[0];
        if (!teacher) throw notFound('Преподаватель не найден');
        await writeAudit(tx, {
          type: 'TEACHER_DELETED', entity: 'Teacher', entityId: teacher.id,
          actorId: c.get('authUser').id, message: `Удалён преподаватель ${teacher.name}`,
          ...requestMeta(c),
        });
        return c.json({ ok: true });
      }),
    ),
  );

  routes.get('/content/testimonials', auth, read, async (c) =>
    withSql(c.env, getWaitUntil(c), async (sql) => {
      const rows = await sql<Row[]>`
        SELECT t.*, CASE WHEN b.id IS NULL THEN NULL ELSE json_build_object('id', b.id, 'name', b.name) END AS branch
        FROM testimonials t LEFT JOIN branches b ON b.id = t."branchId"
        ORDER BY t."sortOrder", t."createdAt" DESC
      `;
      return c.json(rows);
    }),
  );

  routes.post('/content/testimonials', auth, write, async (c) => {
    const body = parseBody(testimonialSchema, await c.req.json().catch(() => null), 'отзыв');
    const row = await withSql(c.env, getWaitUntil(c), (sql) =>
      insertAudited(sql, 'testimonials', {
        id: newId(), authorName: body.authorName, childName: body.childName ?? '', text: body.text,
        rating: body.rating, branchId: body.branchId ?? null, isPublished: body.isPublished,
        sortOrder: body.sortOrder,
      }, {
        type: 'TESTIMONIAL_CREATED', entity: 'Testimonial', actorId: c.get('authUser').id,
        message: () => 'Добавлен отзыв', ...requestMeta(c),
      }),
    );
    return c.json(row, 201);
  });

  routes.patch('/content/testimonials/:id', auth, write, async (c) => {
    const body = parseBody(testimonialPatch, await c.req.json().catch(() => null), 'отзыв');
    const row = await withSql(c.env, getWaitUntil(c), (sql) =>
      updateAudited(sql, 'testimonials', c.req.param('id'), body, {
        type: 'TESTIMONIAL_UPDATED', entity: 'Testimonial', actorId: c.get('authUser').id,
        message: () => 'Обновлён отзыв', ...requestMeta(c),
      }),
    );
    return c.json(row);
  });

  routes.delete('/content/testimonials/:id', auth, write, async (c) =>
    withSql(c.env, getWaitUntil(c), async (sql) =>
      sql.begin(async (tx) => {
        const rows = await tx<Row[]>`DELETE FROM testimonials WHERE id = ${c.req.param('id')} RETURNING id`;
        const testimonial = rows[0];
        if (!testimonial) throw notFound('Отзыв не найден');
        await writeAudit(tx, {
          type: 'TESTIMONIAL_DELETED', entity: 'Testimonial', entityId: testimonial.id,
          actorId: c.get('authUser').id, message: 'Удалён отзыв', ...requestMeta(c),
        });
        return c.json({ ok: true });
      }),
    ),
  );

  routes.get('/content/faq', auth, read, async (c) =>
    withSql(c.env, getWaitUntil(c), async (sql) => {
      const rows = await sql<Row[]>`SELECT * FROM faqs ORDER BY "sortOrder", "createdAt"`;
      return c.json(rows);
    }),
  );

  routes.post('/content/faq', auth, write, async (c) => {
    const body = parseBody(faqSchema, await c.req.json().catch(() => null), 'FAQ');
    const row = await withSql(c.env, getWaitUntil(c), (sql) =>
      insertAudited(sql, 'faqs', {
        id: newId(), question: body.question, answer: body.answer, category: body.category ?? '',
        isPublished: body.isPublished, sortOrder: body.sortOrder,
      }, {
        type: 'FAQ_CREATED', entity: 'Faq', actorId: c.get('authUser').id,
        message: () => 'Добавлен вопрос FAQ', ...requestMeta(c),
      }),
    );
    return c.json(row, 201);
  });

  routes.patch('/content/faq/:id', auth, write, async (c) => {
    const body = parseBody(faqPatch, await c.req.json().catch(() => null), 'FAQ');
    const row = await withSql(c.env, getWaitUntil(c), (sql) =>
      updateAudited(sql, 'faqs', c.req.param('id'), body, {
        type: 'FAQ_UPDATED', entity: 'Faq', actorId: c.get('authUser').id,
        message: () => 'Обновлён вопрос FAQ', ...requestMeta(c),
      }),
    );
    return c.json(row);
  });

  routes.delete('/content/faq/:id', auth, write, async (c) =>
    withSql(c.env, getWaitUntil(c), async (sql) =>
      sql.begin(async (tx) => {
        const rows = await tx<Row[]>`DELETE FROM faqs WHERE id = ${c.req.param('id')} RETURNING id`;
        const faq = rows[0];
        if (!faq) throw notFound('Вопрос не найден');
        await writeAudit(tx, {
          type: 'FAQ_DELETED', entity: 'Faq', entityId: faq.id,
          actorId: c.get('authUser').id, message: 'Удалён вопрос FAQ', ...requestMeta(c),
        });
        return c.json({ ok: true });
      }),
    ),
  );

  routes.get('/content/site-settings', auth, requirePermission('settings:read'), async (c) =>
    withSql(c.env, getWaitUntil(c), async (sql) => {
      const rows = await sql<Row[]>`SELECT * FROM site_settings WHERE id = 'singleton'`;
      if (!rows[0]) throw notFound('Настройки сайта не найдены');
      return c.json(rows[0]);
    }),
  );

  routes.patch('/content/site-settings', auth, requirePermission('settings:write'), async (c) => {
    const body = parseBody(siteSettingsSchema, await c.req.json().catch(() => null), 'настройки сайта');
    const actorId = c.get('authUser').id;
    const row = await withSql(c.env, getWaitUntil(c), async (sql) =>
      sql.begin(async (tx) => {
        const existing = await tx<Row[]>`SELECT id FROM site_settings WHERE id = 'singleton' FOR UPDATE`;
        const data = { ...body, id: 'singleton', updatedById: actorId };
        const settings = existing[0]
          ? await updateRow(tx, 'site_settings', 'singleton', data)
          : await insertRow(tx, 'site_settings', data);
        if (!settings) throw new Error('Site settings upsert returned no row');
        await writeAudit(tx, {
          type: 'SITE_SETTINGS_UPDATED', entity: 'SiteSettings', entityId: 'singleton',
          actorId, message: 'Обновлены настройки сайта', ...requestMeta(c),
        });
        return settings;
      }),
    );
    return c.json(row);
  });

  return routes;
}
