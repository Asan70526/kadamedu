import { z } from 'zod';
import { LANGUAGES } from '../enums';

export const clientUpdateSchema = z.object({
  parentName: z.string().trim().min(2, 'Укажите имя').max(120).optional(),
  email: z
    .string()
    .trim()
    .max(200)
    .optional()
    .transform((value) => (value === '' ? undefined : value))
    .refine((value) => value === undefined || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value), 'Некорректный email'),
  notes: z.string().trim().max(5000).optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  language: z.enum(LANGUAGES).optional(),
  branchId: z.string().trim().min(1).nullable().optional(),
  managerId: z.string().trim().min(1).nullable().optional(),
  /** Card fields used by «Рассылки». */
  childName: z.string().trim().max(200).nullable().optional(),
  direction: z.string().trim().max(120).nullable().optional(),
  monthlyFee: z.coerce.number().int().min(0).max(10_000_000).nullable().optional(),
  /** The client asked not to receive broadcasts and reminders. */
  broadcastOptOut: z.boolean().optional(),
});

export const childCreateSchema = z.object({
  name: z.string().trim().min(2, 'Укажите имя ребёнка').max(120),
  age: z.coerce.number().int().min(1).max(18).optional(),
  birthDate: z.coerce.date().nullable().optional(),
  notes: z.string().trim().max(2000).optional(),
});

export const childUpdateSchema = childCreateSchema.partial();

export type ClientUpdateInput = z.infer<typeof clientUpdateSchema>;
export type ChildCreateInput = z.infer<typeof childCreateSchema>;
export type ChildUpdateInput = z.infer<typeof childUpdateSchema>;
