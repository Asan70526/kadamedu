import type { ErrorHandler } from 'hono';
import { AppError } from '../lib/errors';
import { logError } from '../lib/logger';
import type { AppEnv } from '../env';

export const errorHandler: ErrorHandler<AppEnv> = (err, c) => {
  const requestId = c.get('requestId') || c.req.header('x-request-id') || 'unknown';

  if (err instanceof AppError) {
    if (err.status >= 500) {
      logError(err.message, { requestId, code: err.code, status: err.status });
    }
    return c.json(
      {
        error: {
          code: err.code,
          message: err.message,
          requestId,
          details: err.details,
        },
      },
      err.status as 400,
    );
  }

  const message = err instanceof Error ? err.message : 'Unknown error';
  const errorCode =
    err && typeof err === 'object' && 'code' in err && typeof err.code === 'string'
      ? err.code
      : undefined;
  logError(message, {
    requestId,
    code: errorCode,
    stack: err instanceof Error ? err.stack : undefined,
  });

  const isDev = (c.env.ENVIRONMENT || '') === 'development';
  return c.json(
    {
      error: {
        code: 'INTERNAL',
        message: 'Внутренняя ошибка сервера',
        requestId,
        details: isDev ? { message: message.slice(0, 300) } : null,
      },
    },
    500,
  );
};
