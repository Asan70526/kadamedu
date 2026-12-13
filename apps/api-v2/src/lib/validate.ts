import type { ZodType } from 'zod';
import { validationError } from './errors';

export function parseParam<T>(schema: ZodType<T>, value: unknown, label: string): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw validationError(`Некорректный параметр ${label}`, result.error.flatten());
  }
  return result.data;
}
