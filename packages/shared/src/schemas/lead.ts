import { z } from 'zod';
import {
  LANGUAGES,
  LEAD_LOST_REASON_CODES,
  LEAD_PAYMENT_PATHS,
  LEAD_SOURCES,
  LEAD_STATUSES,
  LEAD_WON_REASON_CODES,
} from '../enums';
import { isValidPhone } from '../utils';

export const phoneSchema = z
  .string()
  .trim()
  .min(10, 'Укажите номер телефона')
  .max(25, 'Слишком длинный номер')
  .refine(isValidPhone, 'Проверьте формат номера телефона');

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Не более ${max} символов`)
    .optional()
    .transform((value) => (value === '' ? undefined : value));

export const publicLeadSchema = z.object({
  parentName: z
    .string()
    .trim()
    .min(2, 'Укажите имя родителя')
    .max(120, 'Слишком длинное имя'),
  phone: phoneSchema,
  childName: z
    .string()
    .trim()
    .min(2, 'Укажите имя ребёнка')
    .max(120, 'Слишком длинное имя'),
  childAge: z.coerce
    .number({ error: 'Укажите возраст ребёнка' })
    .int('Возраст должен быть целым числом')
    .min(3, 'Минимальный возраст — 3 года')
    .max(18, 'Максимальный возраст — 18 лет'),
  courseId: z.string().trim().min(1, 'Выберите направление'),
  branchId: z.string().trim().min(1, 'Выберите филиал'),
  comment: optionalText(1500),
  locale: z.enum(LANGUAGES.map((l) => l.toLowerCase()) as ['ru', 'kk', 'en']).default('ru'),
  consent: z
    .boolean()
    .refine((value) => value === true, 'Необходимо согласие на обработку данных'),
  // Anti-spam: must stay empty, filled only by bots.
  website: z.string().max(200).optional(),
  // Anti-spam: timestamp when the form was rendered.
  formStartedAt: z.coerce.number().int().optional(),
  turnstileToken: z.string().max(2048).optional(),
});

export type PublicLeadInput = z.infer<typeof publicLeadSchema>;

export const internalLeadCreateSchema = publicLeadSchema
  .omit({ consent: true, website: true, formStartedAt: true, turnstileToken: true, locale: true })
  .extend({
    source: z.enum(LEAD_SOURCES).default('MANUAL'),
    managerId: z.string().trim().min(1).optional(),
  });

export type InternalLeadCreateInput = z.infer<typeof internalLeadCreateSchema>;

export const leadStatusUpdateSchema = z.object({
  status: z.enum(LEAD_STATUSES),
  note: optionalText(500),
  lostReason: optionalText(500),
  lostReasonCode: z.enum(LEAD_LOST_REASON_CODES).optional(),
  paymentPath: z.enum(LEAD_PAYMENT_PATHS).optional(),
  wonReasonCode: z.enum(LEAD_WON_REASON_CODES).optional(),
});

export type LeadStatusUpdateInput = z.infer<typeof leadStatusUpdateSchema>;

export const leadAssignSchema = z.object({
  managerId: z.string().trim().min(1).nullable(),
});

export const leadUpdateSchema = z.object({
  parentName: z.string().trim().min(2).max(120).optional(),
  phone: phoneSchema.optional(),
  childName: z.string().trim().min(2).max(120).optional(),
  childAge: z.coerce.number().int().min(3).max(18).optional(),
  courseId: z.string().trim().min(1).nullable().optional(),
  branchId: z.string().trim().min(1).nullable().optional(),
  managerId: z.string().trim().min(1).nullable().optional(),
  comment: optionalText(1500),
  nextActionAt: z.coerce.date().nullable().optional(),
});

export const leadCommentSchema = z.object({
  text: z.string().trim().min(1, 'Введите комментарий').max(2000),
});

export const leadFilterSchema = z.object({
  status: z.enum(LEAD_STATUSES).optional(),
  source: z.enum(LEAD_SOURCES).optional(),
  branchId: z.string().optional(),
  managerId: z.string().optional(),
  search: z.string().trim().max(200).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});
