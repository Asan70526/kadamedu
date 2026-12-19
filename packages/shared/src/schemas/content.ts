import { z } from 'zod';
import { AI_MODES, AUTOMATION_KEYS, LANGUAGES } from '../enums';

const optionalString = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((value) => (value === '' ? undefined : value));

const optionalUrl = z
  .string()
  .trim()
  .max(2048)
  .optional()
  .transform((value) => (value === '' ? undefined : value))
  .refine((value) => value === undefined || /^https?:\/\/|^\//.test(value), 'Некорректная ссылка');

const slugField = z
  .string()
  .trim()
  .max(80)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Только латиница, цифры и дефис')
  .optional();

export const branchSchema = z.object({
  name: z.string().trim().min(2, 'Укажите название филиала').max(120),
  slug: slugField,
  city: z.string().trim().max(120).optional().transform((v) => v || ''),
  address: z.string().trim().max(300).optional().transform((v) => v || ''),
  phone: z.string().trim().max(25).optional().transform((v) => v || ''),
  email: z.string().trim().max(200).optional().transform((v) => v || ''),
  whatsapp: z.string().trim().max(25).optional().transform((v) => v || ''),
  workHours: z.string().trim().max(200).optional().transform((v) => v || ''),
  mapEmbedUrl: optionalUrl,
  routeUrl: optionalUrl,
  lat: z.coerce.number().min(-90).max(90).nullable().optional(),
  lng: z.coerce.number().min(-180).max(180).nullable().optional(),
  photos: z.array(z.string().trim().max(2048)).max(12).default([]),
  isActive: z.boolean().default(true),
  sortOrder: z.coerce.number().int().min(0).max(999).default(0),
});

export type BranchInput = z.infer<typeof branchSchema>;

export const courseSchema = z.object({
  title: z.string().trim().min(2, 'Укажите название').max(160),
  slug: slugField,
  shortDescription: z.string().trim().max(300).optional().transform((v) => v || ''),
  description: z.string().trim().max(5000).optional().transform((v) => v || ''),
  ageFrom: z.coerce.number().int().min(1).max(18).nullable().optional(),
  ageTo: z.coerce.number().int().min(1).max(18).nullable().optional(),
  icon: optionalString(60),
  coverImage: optionalUrl,
  isActive: z.boolean().default(true),
  sortOrder: z.coerce.number().int().min(0).max(999).default(0),
});

export type CourseInput = z.infer<typeof courseSchema>;

export const programSchema = z.object({
  title: z.string().trim().min(2, 'Укажите название').max(160),
  slug: slugField,
  courseId: z.string().trim().min(1, 'Выберите направление'),
  description: z.string().trim().max(5000).optional().transform((v) => v || ''),
  durationMonths: z.coerce.number().int().min(1).max(120).nullable().optional(),
  lessonsPerWeek: z.coerce.number().int().min(1).max(14).nullable().optional(),
  format: z.string().trim().max(120).optional().transform((v) => v || ''),
  priceNote: z.string().trim().max(300).optional().transform((v) => v || ''),
  isActive: z.boolean().default(true),
  sortOrder: z.coerce.number().int().min(0).max(999).default(0),
});

export const teacherSchema = z.object({
  name: z.string().trim().min(2, 'Укажите имя').max(160),
  photo: optionalUrl,
  bio: z.string().trim().max(3000).optional().transform((v) => v || ''),
  specialization: z.string().trim().max(200).optional().transform((v) => v || ''),
  experienceYears: z.coerce.number().int().min(0).max(70).nullable().optional(),
  courseIds: z.array(z.string().trim().min(1)).max(20).default([]),
  isActive: z.boolean().default(true),
  sortOrder: z.coerce.number().int().min(0).max(999).default(0),
});

export const testimonialSchema = z.object({
  authorName: z.string().trim().min(2, 'Укажите имя').max(160),
  childName: z.string().trim().max(160).optional().transform((v) => v || ''),
  text: z.string().trim().min(10, 'Отзыв слишком короткий').max(2000),
  rating: z.coerce.number().int().min(1).max(5).default(5),
  branchId: z.string().trim().min(1).nullable().optional(),
  isPublished: z.boolean().default(false),
  sortOrder: z.coerce.number().int().min(0).max(999).default(0),
});

export const faqSchema = z.object({
  question: z.string().trim().min(5, 'Введите вопрос').max(300),
  answer: z.string().trim().min(5, 'Введите ответ').max(3000),
  category: z.string().trim().max(120).optional().transform((v) => v || ''),
  isPublished: z.boolean().default(true),
  sortOrder: z.coerce.number().int().min(0).max(999).default(0),
});

export const knowledgeEntrySchema = z.object({
  category: z.string().trim().min(1, 'Укажите категорию').max(120),
  question: z.string().trim().min(3, 'Укажите вопрос').max(500),
  answer: z.string().trim().min(3, 'Укажите ответ').max(5000),
  language: z.enum(LANGUAGES).default('RU'),
  courseId: z.string().trim().min(1).nullable().optional(),
  branchId: z.string().trim().min(1).nullable().optional(),
  isActive: z.boolean().default(true),
  sortOrder: z.coerce.number().int().min(0).max(999).default(0),
});

export const aiSettingsSchema = z.object({
  enabled: z.boolean(),
  provider: z.string().trim().min(1).max(60),
  baseUrl: z.string().trim().max(500).optional().transform((v) => v || ''),
  model: z.string().trim().max(120).optional().transform((v) => v || ''),
  /** Plain API key from CRM — stored encrypted server-side; empty = leave unchanged. */
  apiKey: z.string().trim().max(500).optional(),
  temperature: z.coerce.number().min(0).max(2),
  systemPromptRu: z.string().trim().max(8000).optional().transform((v) => v || ''),
  systemPromptKk: z.string().trim().max(8000).optional().transform((v) => v || ''),
  defaultMode: z.enum(AI_MODES),
  workingHoursStart: z.string().regex(/^\d{2}:\d{2}$/, 'Формат ЧЧ:ММ').optional(),
  workingHoursEnd: z.string().regex(/^\d{2}:\d{2}$/, 'Формат ЧЧ:ММ').optional(),
  handoffKeywords: z
    .union([
      z.array(z.string().trim().min(1).max(60)),
      z.string().transform((value) => {
        const trimmed = value.trim();
        if (!trimmed || trimmed === '{}') return [] as string[];
        if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
          const inner = trimmed.slice(1, -1);
          if (!inner) return [] as string[];
          return (inner.match(/("(?:\\.|[^"])*"|[^,]+)/g) ?? [])
            .map((part) => {
              const item = part.trim();
              if (item.startsWith('"') && item.endsWith('"')) {
                return item.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\').trim();
              }
              return item;
            })
            .filter(Boolean);
        }
        return trimmed.split(',').map((item) => item.trim()).filter(Boolean);
      }),
    ])
    .pipe(z.array(z.string().trim().min(1).max(60)).max(50))
    .default([]),
  maxAutoMessages: z.coerce.number().int().min(1).max(100).default(40),
  dailyRequestCap: z.coerce.number().int().min(10).max(20000).optional(),
});

export const automationRuleSchema = z.object({
  isEnabled: z.boolean(),
  config: z.record(z.string(), z.unknown()).optional(),
});

export const automationKeySchema = z.enum(AUTOMATION_KEYS);

export type ProgramInput = z.infer<typeof programSchema>;
export type TeacherInput = z.infer<typeof teacherSchema>;
export type TestimonialInput = z.infer<typeof testimonialSchema>;
export type FaqInput = z.infer<typeof faqSchema>;
export type KnowledgeEntryInput = z.infer<typeof knowledgeEntrySchema>;
export type AiSettingsInput = z.infer<typeof aiSettingsSchema>;
export type AutomationRuleInput = z.infer<typeof automationRuleSchema>;

export const siteSettingsSchema = z.object({
  orgName: z.string().trim().min(1).max(160),
  tagline: z.string().trim().max(300).optional().transform((v) => v || ''),
  description: z.string().trim().max(3000).optional().transform((v) => v || ''),
  phone: z.string().trim().max(25).optional().transform((v) => v || ''),
  email: z.string().trim().max(200).optional().transform((v) => v || ''),
  whatsapp: z.string().trim().max(300).optional().transform((v) => v || ''),
  instagram: z.string().trim().max(300).optional().transform((v) => v || ''),
  telegram: z.string().trim().max(300).optional().transform((v) => v || ''),
  legalAddress: z.string().trim().max(300).optional().transform((v) => v || ''),
  bin: z.string().trim().max(20).optional().transform((v) => v || ''),
  workHours: z.string().trim().max(200).optional().transform((v) => v || ''),
});

export type SiteSettingsInput = z.infer<typeof siteSettingsSchema>;
