import { createApp } from './app';
import { withSql } from './db/client';
import { runHandoffReminders } from './modules/handoff/service';
import { runBroadcasts } from './modules/broadcasts/service';
import { handleMessagingQueue, type MessagingQueueBody } from './modules/messaging/queue';
export { RealtimeDurableObject } from './modules/realtime/durable-object';

const app = createApp();

export async function queue(batch: MessageBatch<MessagingQueueBody>, env: Env): Promise<void> {
  await handleMessagingQueue(batch, env);
}

/** Every minute: remind managers about unanswered chats, alert the admins; «Рассылки» queue. */
export async function scheduled(_event: ScheduledController, env: Env, context: ExecutionContext): Promise<void> {
  context.waitUntil(withSql(env, undefined, (sql) => runHandoffReminders(env, sql)).then(() => undefined));
  context.waitUntil(withSql(env, undefined, (sql) => runBroadcasts(env, sql)).then(() => undefined).catch((error) => {
    console.error("broadcasts tick failed", error instanceof Error ? error.message : error);
  }));
}

export default {
  fetch: (request: Request, env: Env, context: ExecutionContext) =>
    app.fetch(request, env, context),
  queue,
  scheduled,
};
