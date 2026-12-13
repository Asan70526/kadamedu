import { normalizePhone, publicLeadSchema, type PublicLeadInput } from '@kadamedu/shared';
import type { Sql } from '../../db/client';
import { validationError } from '../../lib/errors';

function createId(): string {
  return `c${crypto.randomUUID().replace(/-/g, '').slice(0, 24)}`;
}

async function pickManagerId(sql: Sql, branchId: string): Promise<string | null> {
  const managers = await sql<{ id: string }[]>`
    SELECT id
    FROM users
    WHERE role = 'MANAGER'::"Role"
      AND "isActive" = true
      AND ("branchId" = ${branchId} OR "branchId" IS NULL)
    ORDER BY "createdAt" ASC
  `;
  if (managers.length === 0) return null;
  if (managers.length === 1) return managers[0]?.id ?? null;

  const ids = managers.map((m) => m.id);
  const loads = await sql<{ managerId: string; n: number }[]>`
    SELECT "managerId", count(*)::int AS n
    FROM leads
    WHERE "managerId" IN ${sql(ids)}
      AND status::text NOT IN ('ENROLLED', 'REJECTED')
    GROUP BY "managerId"
  `;
  const load = new Map(ids.map((id) => [id, 0]));
  for (const row of loads) load.set(row.managerId, row.n);
  let best = ids[0]!;
  let bestLoad = Number.POSITIVE_INFINITY;
  for (const id of ids) {
    const n = load.get(id) ?? 0;
    if (n < bestLoad) {
      best = id;
      bestLoad = n;
    }
  }
  return best;
}

async function verifyTurnstile(
  env: Env,
  token: string | undefined,
  ip: string | undefined,
): Promise<void> {
  const secret = env.TURNSTILE_SECRET_KEY?.trim();
  if (!secret) return;
  if (!token) throw validationError('Подтвердите, что вы не робот');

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
  if (!success) throw validationError('Проверка «не робот» не пройдена');
}

export async function createPublicLead(
  sql: Sql,
  env: Env,
  raw: unknown,
  meta: { ip?: string },
): Promise<{ ok: true; leadNumber: number | null; leadId?: string }> {
  const parsed = publicLeadSchema.safeParse(raw);
  if (!parsed.success) {
    throw validationError('Ошибка валидации данных', parsed.error.flatten());
  }
  const input: PublicLeadInput = parsed.data;

  if (input.website && input.website.trim().length > 0) {
    return { ok: true, leadNumber: null };
  }
  if (input.formStartedAt && Date.now() - input.formStartedAt < 1500) {
    throw validationError('Форма отправлена слишком быстро. Попробуйте ещё раз.');
  }

  await verifyTurnstile(env, input.turnstileToken, meta.ip);

  const [course] = await sql<{ id: string; title: string }[]>`
    SELECT id, title FROM courses WHERE id = ${input.courseId} AND "isActive" = true LIMIT 1
  `;
  const [branch] = await sql<{ id: string; name: string }[]>`
    SELECT id, name FROM branches WHERE id = ${input.branchId} AND "isActive" = true LIMIT 1
  `;
  if (!course) throw validationError('Выбранное направление недоступно');
  if (!branch) throw validationError('Выбранный филиал недоступен');

  const phoneNormalized = normalizePhone(input.phone);
  if (!phoneNormalized) throw validationError('Некорректный телефон');

  const language = input.locale === 'kk' ? 'KK' : input.locale === 'en' ? 'EN' : 'RU';
  const managerId = await pickManagerId(sql, branch.id);

  const [existingClient] = await sql<{ id: string; branchId: string | null; managerId: string | null }[]>`
    SELECT id, "branchId", "managerId"
    FROM clients
    WHERE "phoneNormalized" = ${phoneNormalized}
    LIMIT 1
  `;

  if (existingClient) {
    const recent = await sql<{ number: number }[]>`
      SELECT number
      FROM leads
      WHERE "clientId" = ${existingClient.id}
        AND "courseId" = ${course.id}
        AND "branchId" = ${branch.id}
        AND "createdAt" >= now() - interval '2 minutes'
      ORDER BY "createdAt" DESC
      LIMIT 1
    `;
    if (recent[0]) return { ok: true, leadNumber: recent[0].number };
  }

  return sql.begin(async (tx) => {
    let clientId = existingClient?.id;
    if (!clientId) {
      clientId = createId();
      await tx`
        INSERT INTO clients (
          id, "parentName", phone, "phoneNormalized", language, source,
          "branchId", "managerId", "consentAt", "lastContactAt", "createdAt", "updatedAt"
        ) VALUES (
          ${clientId},
          ${input.parentName},
          ${input.phone},
          ${phoneNormalized},
          ${language}::"Language",
          'SITE'::"LeadSource",
          ${branch.id},
          ${managerId},
          now(),
          now(),
          now(),
          now()
        )
      `;
    } else {
      await tx`
        UPDATE clients
        SET
          "lastContactAt" = now(),
          language = ${language}::"Language",
          "branchId" = COALESCE("branchId", ${branch.id}),
          "managerId" = COALESCE("managerId", ${managerId}),
          "updatedAt" = now()
        WHERE id = ${clientId}
      `;
    }

    const [existingChild] = await tx<{ id: string; age: number | null }[]>`
      SELECT id, age
      FROM children
      WHERE "clientId" = ${clientId}
        AND lower(name) = lower(${input.childName})
      LIMIT 1
    `;

    let childId = existingChild?.id;
    if (!childId) {
      childId = createId();
      await tx`
        INSERT INTO children (id, "clientId", name, age, "createdAt", "updatedAt")
        VALUES (${childId}, ${clientId}, ${input.childName}, ${input.childAge}, now(), now())
      `;
    } else if (existingChild?.age == null) {
      await tx`
        UPDATE children SET age = ${input.childAge}, "updatedAt" = now() WHERE id = ${childId}
      `;
    }

    const [last] = await tx<{ kanbanPosition: number }[]>`
      SELECT "kanbanPosition"
      FROM leads
      WHERE status = 'NEW'::"LeadStatus"
      ORDER BY "kanbanPosition" DESC
      LIMIT 1
    `;
    const kanbanPosition = Number(last?.kanbanPosition ?? 0) + 1000;
    const leadId = createId();

    const inserted = await tx<{ number: number }[]>`
      INSERT INTO leads (
        id, "clientId", "childId", "branchId", "courseId", "managerId",
        "parentName", phone, "childName", "childAge", comment,
        source, status, "kanbanPosition", "createdAt", "updatedAt"
      ) VALUES (
        ${leadId},
        ${clientId},
        ${childId},
        ${branch.id},
        ${course.id},
        ${managerId},
        ${input.parentName},
        ${input.phone},
        ${input.childName},
        ${input.childAge},
        ${input.comment ?? ''},
        'SITE'::"LeadSource",
        'NEW'::"LeadStatus",
        ${kanbanPosition},
        now(),
        now()
      )
      RETURNING number
    `;
    const leadNumber = inserted[0]?.number;
    if (leadNumber == null) throw validationError('Не удалось создать заявку');

    const historyId = createId();
    await tx`
      INSERT INTO lead_stage_history (id, "leadId", "toStatus", note, "createdAt")
      VALUES (${historyId}, ${leadId}, 'NEW'::"LeadStatus", 'Заявка с сайта', now())
    `;

    const activityId = createId();
    await tx`
      INSERT INTO activities (
        id, type, entity, "entityId", "leadId", "clientId", message, meta, "createdAt"
      ) VALUES (
        ${activityId},
        'LEAD_CREATED',
        'Lead',
        ${leadId},
        ${leadId},
        ${clientId},
        ${`Новая заявка с сайта №${leadNumber}`},
        ${JSON.stringify({ source: 'SITE', course: course.title, branch: branch.name })}::jsonb,
        now()
      )
    `;

    return { ok: true as const, leadNumber, leadId };
  });
}
