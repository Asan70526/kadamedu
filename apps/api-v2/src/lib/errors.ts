export type ErrorCode =
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'VALIDATION'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'SERVICE_UNAVAILABLE'
  | 'INTERNAL';

export class AppError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly details: unknown;

  constructor(status: number, code: ErrorCode, message: string, details: unknown = null) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function notFound(message: string): AppError {
  return new AppError(404, 'NOT_FOUND', message);
}

export function validationError(message: string, details: unknown = null): AppError {
  return new AppError(400, 'VALIDATION', message, details);
}

export function serviceUnavailable(message: string): AppError {
  return new AppError(503, 'SERVICE_UNAVAILABLE', message);
}

export function unauthorized(message = 'Не авторизован', details: unknown = null): AppError {
  return new AppError(401, 'UNAUTHORIZED', message, details);
}

export function forbidden(message = 'Недостаточно прав', details: unknown = null): AppError {
  return new AppError(403, 'FORBIDDEN', message, details);
}

export function conflict(message: string): AppError {
  return new AppError(409, 'CONFLICT', message);
}
