import type { Request } from 'express';

export function getClientIp(request: Request): string | undefined {
  const forwarded = request.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0]?.trim();
  }
  if (Array.isArray(forwarded) && forwarded.length > 0) return forwarded[0];
  return request.ip;
}

export function getUserAgent(request: Request): string | undefined {
  const value = request.headers['user-agent'];
  return typeof value === 'string' ? value.slice(0, 500) : undefined;
}

export function getRequestMeta(request: Request): { ip?: string; userAgent?: string } {
  return { ip: getClientIp(request), userAgent: getUserAgent(request) };
}
