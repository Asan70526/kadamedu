import { z } from 'zod';

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  search: z.string().trim().max(200).optional(),
});

export type PaginationInput = z.infer<typeof paginationSchema>;

export const idSchema = z.string().trim().min(1);

export const dateRangeSchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

export const attachmentSchema = z.object({
  url: z.string().trim().min(1).max(2048),
  name: z.string().trim().max(255).optional(),
  mimeType: z.string().trim().max(120).optional(),
  size: z.coerce.number().int().nonnegative().optional(),
  width: z.coerce.number().int().positive().optional(),
  height: z.coerce.number().int().positive().optional(),
});

export type AttachmentInput = z.infer<typeof attachmentSchema>;
