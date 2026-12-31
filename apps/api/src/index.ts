import { createApp } from "./app";
import { DELIVERY_QUEUE, handleDeliveryBatch } from "./delivery-queue";
import { runMaintenance } from "./lib/dispatcher";
import { handleQueueBatch } from "./queue";

const app = createApp();

export default {
  fetch: app.fetch,
  async queue(batch, env, ctx) {
    if (batch.queue === DELIVERY_QUEUE) await handleDeliveryBatch(batch, env);
    else await handleQueueBatch(batch, env, ctx);
  },
  // Cron Trigger (see wrangler.jsonc): dispatcher + recovery pass.
  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(runMaintenance(env));
  },
} satisfies ExportedHandler<Env>;
