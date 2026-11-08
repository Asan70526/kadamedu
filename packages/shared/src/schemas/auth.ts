import { z } from 'zod';
import { ROLES } from '../enums';

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email('Введите корректный email'),
  password: z.string().min(1, 'Введите пароль').max(200),
});

export type LoginInput = z.infer<typeof loginSchema>;

const passwordSchema = z
  .string()
  .min(10, 'Пароль должен содержать минимум 10 символов')
  .max(200)
  .regex(/[A-Za-zА-Яа-я]/, 'Добавьте хотя бы одну букву')
  .regex(/\d/, 'Добавьте хотя бы одну цифру');

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Введите текущий пароль'),
    newPassword: passwordSchema,
    confirmPassword: z.string().min(1),
  })
  .refine((data) => data.newPassword === data.confirmPassword, {
    message: 'Пароли не совпадают',
    path: ['confirmPassword'],
  });

export const createUserSchema = z.object({
  email: z.string().trim().toLowerCase().email('Введите корректный email'),
  name: z.string().trim().min(2, 'Укажите имя').max(120),
  password: passwordSchema,
  role: z.enum(ROLES),
  phone: z.string().trim().max(25).optional(),
  branchId: z.string().trim().min(1).nullable().optional(),
});

export const updateUserSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  phone: z.string().trim().max(25).nullable().optional(),
  role: z.enum(ROLES).optional(),
  branchId: z.string().trim().min(1).nullable().optional(),
  isActive: z.boolean().optional(),
});

export const resetUserPasswordSchema = z.object({
  newPassword: passwordSchema,
});
