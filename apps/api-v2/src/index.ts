import { createApp } from './app';
import { withSql } from './db/client';
import { runHandoffReminders } from './modules/handoff/service';
import { handleMessagingQueue, type MessagingQueueBody } from './modules/messaging/queue';
export { RealtimeDurableObject } from './modules/realtime/durable-object';

const app = createApp();

export async function queue(batch: MessageBatch<MessagingQueueBody>, env: Env): Promise<void> {
  await handleMessagingQueue(batch, env);
}

/** Every minute: remind managers about unanswered chats, then alert the admins. */
export async function scheduled(_event: ScheduledController, env: Env, context: ExecutionContext): Promise<void> {
  context.waitUntil(withSql(env, undefined, (sql) => runHandoffReminders(env, sql)).then(() => undefined));
}

export default {
  fetch: (request: Request, env: Env, context: ExecutionContext) =>
    app.fetch(request, env, context),
  queue,
  scheduled,
};
