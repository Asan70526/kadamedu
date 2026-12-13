import type { Sql } from '../../db/client';
import { notFound } from '../../lib/errors';

const PUBLIC_CACHE =
  'public, max-age=30, s-maxage=60, stale-while-revalidate=300';

export { PUBLIC_CACHE };

type BranchRow = {
  id: string;
  name: string;
  slug: string;
  city: string;
  address: string;
  phone: string;
  email: string;
  whatsapp: string;
  workHours: string;
  mapEmbedUrl: string | null;
  routeUrl: string | null;
  lat: number | null;
  lng: number | null;
  photos: string[];
  sortOrder?: number;
};

function normalizePhotos(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String);
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed || trimmed === '{}' || trimmed === '[]') return [];
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (Array.isArray(parsed)) return parsed.map(String);
    } catch {
      // Postgres text[] textual form: {a,b}
      if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
        const inner = trimmed.slice(1, -1).trim();
        if (!inner) return [];
        return inner.split(',').map((part) => part.replace(/^"|"$/g, ''));
      }
    }
  }
  return [];
}

function mapBranch<T extends Record<string, unknown>>(row: T): T & { photos: string[] } {
  return { ...row, photos: normalizePhotos(row.photos) };
}

export async function listPublicBranches(sql: Sql): Promise<BranchRow[]> {
  const rows = await sql<BranchRow[]>`
    SELECT
      id, name, slug, city, address, phone, email, whatsapp,
      "workHours", "mapEmbedUrl", "routeUrl", lat, lng,
      to_json(photos) AS photos, "sortOrder"
    FROM branches
    WHERE "isActive" = true
    ORDER BY "sortOrder" ASC
  `;
  return rows.map((row) => mapBranch(row));
}

export async function getPublicBranchBySlug(sql: Sql, slug: string): Promise<BranchRow> {
  const rows = await sql<BranchRow[]>`
    SELECT
      id, name, slug, city, address, phone, email, whatsapp,
      "workHours", "mapEmbedUrl", "routeUrl", lat, lng,
      to_json(photos) AS photos, "sortOrder"
    FROM branches
    WHERE slug = ${slug} AND "isActive" = true
    LIMIT 1
  `;
  const branch = rows[0];
  if (!branch) throw notFound('Филиал не найден');
  return mapBranch(branch);
}

export async function getPublicSite(sql: Sql) {
  const [settingsRows, branches, courses, teachers, testimonials, faq] = await Promise.all([
    sql`
      SELECT *
      FROM site_settings
      WHERE id = 'singleton'
      LIMIT 1
    `,
    sql`
      SELECT
        id, name, slug, city, address, phone, email, whatsapp,
        "workHours", "mapEmbedUrl", "routeUrl", lat, lng,
        to_json(photos) AS photos
      FROM branches
      WHERE "isActive" = true
      ORDER BY "sortOrder" ASC
    `,
    sql`
      SELECT
        id, title, slug, "shortDescription", description,
        "ageFrom", "ageTo", icon, "coverImage", "isActive", "sortOrder",
        "createdAt", "updatedAt"
      FROM courses
      WHERE "isActive" = true
      ORDER BY "sortOrder" ASC
    `,
    sql`
      SELECT
        id, name, photo, bio, specialization, "experienceYears",
        "isActive", "sortOrder", "createdAt", "updatedAt"
      FROM teachers
      WHERE "isActive" = true
      ORDER BY "sortOrder" ASC
    `,
    sql`
      SELECT
        t.id, t."authorName", t."childName", t.text, t.rating,
        t."branchId", t."isPublished", t."sortOrder", t."createdAt", t."updatedAt",
        b.name AS "branchName", b.slug AS "branchSlug"
      FROM testimonials t
      LEFT JOIN branches b ON b.id = t."branchId"
      WHERE t."isPublished" = true
      ORDER BY t."sortOrder" ASC
    `,
    sql`
      SELECT id, question, answer, category
      FROM faqs
      WHERE "isPublished" = true
      ORDER BY "sortOrder" ASC
    `,
  ]);

  const courseIds = courses.map((c) => c.id as string);
  const teacherIds = teachers.map((t) => t.id as string);

  const programs =
    courseIds.length === 0
      ? []
      : await sql`
          SELECT
            id, title, slug, "courseId", description,
            "durationMonths", "lessonsPerWeek", format, "priceNote", "sortOrder"
          FROM programs
          WHERE "isActive" = true AND "courseId" IN ${sql(courseIds)}
          ORDER BY "sortOrder" ASC
        `;

  const teacherCourseLinks =
    teacherIds.length === 0
      ? []
      : await sql<{ A: string; B: string; id: string; title: string; slug: string }[]>`
          SELECT
            ct."A" AS "A",
            ct."B" AS "B",
            c.id, c.title, c.slug
          FROM "_CourseToTeacher" ct
          INNER JOIN courses c ON c.id = ct."A"
          WHERE ct."B" IN ${sql(teacherIds)}
        `;

  const programsByCourse = new Map<string, unknown[]>();
  for (const program of programs) {
    const courseId = program.courseId as string;
    const list = programsByCourse.get(courseId) ?? [];
    list.push({
      id: program.id,
      title: program.title,
      slug: program.slug,
      description: program.description,
      durationMonths: program.durationMonths,
      lessonsPerWeek: program.lessonsPerWeek,
      format: program.format,
      priceNote: program.priceNote,
    });
    programsByCourse.set(courseId, list);
  }

  const coursesByTeacher = new Map<string, { id: string; title: string; slug: string }[]>();
  for (const link of teacherCourseLinks) {
    const list = coursesByTeacher.get(link.B) ?? [];
    list.push({ id: link.id, title: link.title, slug: link.slug });
    coursesByTeacher.set(link.B, list);
  }

  return {
    settings: settingsRows[0] ?? null,
    branches: branches.map((row) => mapBranch(row as Record<string, unknown>)),
    courses: courses.map((course) => ({
      ...course,
      programs: programsByCourse.get(course.id as string) ?? [],
    })),
    teachers: teachers.map((teacher) => ({
      ...teacher,
      courses: coursesByTeacher.get(teacher.id as string) ?? [],
    })),
    testimonials: testimonials.map((row) => {
      const { branchName, branchSlug, ...rest } = row as Record<string, unknown> & {
        branchName: string | null;
        branchSlug: string | null;
        branchId: string | null;
      };
      return {
        ...rest,
        branch:
          rest.branchId && branchName && branchSlug
            ? { name: branchName, slug: branchSlug }
            : null,
      };
    }),
    faq,
  };
}

export async function getPublicCourseBySlug(sql: Sql, slug: string) {
  const courses = await sql`
    SELECT
      id, title, slug, "shortDescription", description,
      "ageFrom", "ageTo", icon, "coverImage", "isActive", "sortOrder",
      "createdAt", "updatedAt"
    FROM courses
    WHERE slug = ${slug} AND "isActive" = true
    LIMIT 1
  `;
  const course = courses[0];
  if (!course) throw notFound('Направление не найдено');

  const [programs, teachers] = await Promise.all([
    sql`
      SELECT
        id, title, slug, "courseId", description,
        "durationMonths", "lessonsPerWeek", format, "priceNote",
        "isActive", "sortOrder", "createdAt", "updatedAt"
      FROM programs
      WHERE "courseId" = ${course.id} AND "isActive" = true
      ORDER BY "sortOrder" ASC
    `,
    sql`
      SELECT
        t.id, t.name, t.photo, t.specialization, t.bio
      FROM teachers t
      INNER JOIN "_CourseToTeacher" ct ON ct."B" = t.id
      WHERE ct."A" = ${course.id} AND t."isActive" = true
      ORDER BY t."sortOrder" ASC
    `,
  ]);

  return {
    ...course,
    programs,
    teachers,
  };
}
