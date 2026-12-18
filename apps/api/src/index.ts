import { createApp } from "./app";
import { runMaintenance } from "./lib/dispatcher";
import { handleQueueBatch } from "./queue";

const app = createApp();

export default {
  fetch: app.fetch,
  queue: handleQueueBatch,
  // Cron Trigger (see wrangler.jsonc): dispatcher + recovery pass.
  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(runMaintenance(env));
  },
} satisfies ExportedHandler<Env>;
