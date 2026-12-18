import type { JWTVerifyGetKey } from 'jose';
import { Hono } from 'hono';
import type { AppEnv } from './env';
import { createCorsMiddleware } from './middleware/cors';
import { errorHandler } from './middleware/error';
import { requestIdMiddleware } from './middleware/request-id';
import { authRoutes } from './modules/auth/routes';
import { createBranchRoutes } from './modules/branches/routes';
import { createContentRoutes } from './modules/content/routes';
import { createUserRoutes } from './modules/users/routes';
import { createAppointmentRoutes } from './modules/appointments/routes';
import { createClientRoutes } from './modules/clients/routes';
import { createLeadRoutes } from './modules/leads/routes';
import { createConversationRoutes } from './modules/conversations/routes';
import { createAiRoutes } from './modules/ai/routes';
import { healthRoutes } from './modules/health/routes';
import { publicRoutes } from './modules/public/routes';
import { createUploadDeliveryRoutes, createUploadRoutes } from './modules/uploads/routes';
import { createRealtimeRoutes } from './modules/realtime/routes';
import { createMessagingRoutes } from './modules/messaging/routes';
import { createWaBridgeRoutes } from './modules/messaging/wa-bridge';
import { createIgBridgeRoutes } from './modules/messaging/ig-bridge';
import { createHandoffRoutes } from './modules/handoff/routes';
import { createBroadcastRoutes } from './modules/broadcasts/routes';
import { createChannelRoutes } from './modules/channels/routes';
import { createAuditRoutes } from './modules/audit/routes';
import { createAutomationRoutes } from './modules/automation/routes';
import { createAnalyticsRoutes } from './modules/analytics/routes';
import { createOquRoutes } from './modules/oqu/routes';

export function createApp(options?: { authKeySet?: JWTVerifyGetKey }) {
  const app = new Hono<AppEnv>();

  app.use('*', requestIdMiddleware);
  app.use('*', createCorsMiddleware());
  app.onError(errorHandler);

  const v1 = new Hono<AppEnv>();
  v1.route('/', healthRoutes);
  v1.route('/', publicRoutes);
  v1.route('/', authRoutes(options?.authKeySet ? { keySet: options.authKeySet } : undefined));
  v1.route(
    '/',
    createBranchRoutes(options?.authKeySet ? { keySet: options.authKeySet } : undefined),
  );
  v1.route(
    '/',
    createContentRoutes(options?.authKeySet ? { keySet: options.authKeySet } : undefined),
  );
  v1.route(
    '/',
    createUserRoutes(options?.authKeySet ? { keySet: options.authKeySet } : undefined),
  );
  v1.route(
    '/',
    createAppointmentRoutes(options?.authKeySet ? { keySet: options.authKeySet } : undefined),
  );
  v1.route(
    '/',
    createClientRoutes(options?.authKeySet ? { keySet: options.authKeySet } : undefined),
  );
  v1.route(
    '/',
    createLeadRoutes(options?.authKeySet ? { keySet: options.authKeySet } : undefined),
  );
  v1.route(
    '/',
    createConversationRoutes(options?.authKeySet ? { keySet: options.authKeySet } : undefined),
  );
  v1.route('/', createAiRoutes(options?.authKeySet ? { keySet: options.authKeySet } : undefined));
  v1.route('/', createUploadRoutes(options?.authKeySet ? { keySet: options.authKeySet } : undefined));
  v1.route('/', createRealtimeRoutes(options?.authKeySet ? { keySet: options.authKeySet } : undefined));
  v1.route('/', createMessagingRoutes(options?.authKeySet ? { keySet: options.authKeySet } : undefined));
  v1.route('/', createWaBridgeRoutes());
  v1.route('/', createIgBridgeRoutes());
  v1.route('/', createHandoffRoutes(options?.authKeySet ? { keySet: options.authKeySet } : undefined));
  v1.route('/', createBroadcastRoutes(options?.authKeySet ? { keySet: options.authKeySet } : undefined));
  v1.route('/', createChannelRoutes(options?.authKeySet ? { keySet: options.authKeySet } : undefined));
  v1.route('/', createAuditRoutes(options?.authKeySet ? { keySet: options.authKeySet } : undefined));
  v1.route('/', createAutomationRoutes(options?.authKeySet ? { keySet: options.authKeySet } : undefined));
  v1.route('/', createAnalyticsRoutes(options?.authKeySet ? { keySet: options.authKeySet } : undefined));
  v1.route('/', createOquRoutes(options?.authKeySet ? { keySet: options.authKeySet } : undefined));

  app.route('/api/v1', v1);
  app.route('/', createUploadDeliveryRoutes());

  app.notFound((c) => {
    const requestId = c.get('requestId') || 'unknown';
    return c.json(
      {
        error: {
          code: 'NOT_FOUND',
          message: 'Маршрут не найден',
          requestId,
          details: null,
        },
      },
      404,
    );
  });

  return app;
}

export type App = ReturnType<typeof createApp>;
