import { env } from "./env.js";
import { createApp } from "./app.js";
import { assertRlsEnforced, pool } from "./db/pool.js";
import { logger } from "./lib/logger.js";
import { boss } from "./lib/queue.js";
import { startWorker } from "./worker.js";

await assertRlsEnforced();
await startWorker();
const server = createApp().listen(env.API_PORT, () => logger.info(`api listening on :${env.API_PORT}`));

const shutdown = () => {
  server.close(() => {
    boss
      .stop({ graceful: true, timeout: 10_000 })
      .catch(() => {})
      .finally(() => pool.end().then(() => process.exit(0)));
  });
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
