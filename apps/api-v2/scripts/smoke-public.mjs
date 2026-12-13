import fs from 'node:fs';
import postgres from 'postgres';

const raw = fs.readFileSync(new URL('../.dev.vars', import.meta.url), 'utf8');
const match = raw.match(/^LOCAL_DATABASE_URL=(.*)$/m);
if (!match) throw new Error('LOCAL_DATABASE_URL missing — run node scripts/write-dev-vars.mjs');
const url = match[1].trim();

const sql = postgres(url, {
  max: 1,
  prepare: false,
  fetch_types: false,
  connect_timeout: 15,
  ssl: 'require',
});

try {
  const [settings] = await sql`SELECT id, "orgName" FROM site_settings WHERE id = 'singleton' LIMIT 1`;
  const branches = await sql`SELECT slug, name FROM branches WHERE "isActive" = true ORDER BY "sortOrder" ASC`;
  const courses = await sql`SELECT slug, title FROM courses WHERE "isActive" = true ORDER BY "sortOrder" ASC`;
  const teachers = await sql`SELECT id FROM teachers WHERE "isActive" = true`;
  const faq = await sql`SELECT id FROM faqs WHERE "isPublished" = true`;
  const testimonials = await sql`SELECT id FROM testimonials WHERE "isPublished" = true`;

  let courseDetail = null;
  if (courses[0]?.slug) {
    const slug = courses[0].slug;
    const [course] = await sql`SELECT id, slug FROM courses WHERE slug = ${slug} AND "isActive" = true LIMIT 1`;
    const programs = await sql`SELECT id FROM programs WHERE "courseId" = ${course.id} AND "isActive" = true`;
    const linked = await sql`
      SELECT t.id FROM teachers t
      INNER JOIN "_CourseToTeacher" ct ON ct."B" = t.id
      WHERE ct."A" = ${course.id} AND t."isActive" = true
    `;
    courseDetail = { slug: course.slug, programs: programs.length, teachers: linked.length };
  }

  console.log(
    JSON.stringify(
      {
        ok: true,
        settingsId: settings?.id ?? null,
        orgName: settings?.orgName ?? null,
        counts: {
          branches: branches.length,
          courses: courses.length,
          teachers: teachers.length,
          faq: faq.length,
          testimonials: testimonials.length,
        },
        branchSlugs: branches.map((b) => b.slug),
        courseDetail,
      },
      null,
      2,
    ),
  );
} catch (error) {
  console.error(JSON.stringify({ ok: false, message: String(error?.message || error).slice(0, 300) }));
  process.exitCode = 1;
} finally {
  await sql.end({ timeout: 5 });
}
