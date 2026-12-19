import { buildApp } from "./app.js";
import { features, loadConfig } from "./config.js";
import { createPool } from "./db.js";
import { migrate } from "./migrate.js";
import { createClaudeExtractor, rulesExtractor } from "./services/extraction.js";
import { createDeepgramTranscriber, noTranscriber } from "./services/transcription.js";
import { createTwilioDialer, runPhoneTick } from "./services/phone.js";

const cfg = loadConfig();
const db = createPool(cfg.DATABASE_URL);
await migrate(db);

const app = await buildApp({
  cfg,
  db,
  extractor: cfg.ANTHROPIC_API_KEY ? createClaudeExtractor(cfg.ANTHROPIC_API_KEY, cfg.EXTRACTION_MODEL) : rulesExtractor,
  transcriber: cfg.DEEPGRAM_API_KEY ? createDeepgramTranscriber(cfg.DEEPGRAM_API_KEY) : noTranscriber,
  dialer: createTwilioDialer(cfg),
});

app.log.info({ features: features(cfg) }, "Project X server starting");
await app.listen({ port: cfg.PORT, host: cfg.HOST });

let timer: NodeJS.Timeout | undefined;
if (cfg.SCHEDULER_ENABLED) {
  const tick = async () => {
    try {
      const placed = await runPhoneTick(db, cfg, app.deps.dialer, new Date(), (m) => app.log.warn(m));
      if (placed) app.log.info({ placed }, "check in calls placed");
    } catch (err) {
      app.log.error({ err }, "scheduler tick failed");
    }
  };
  timer = setInterval(tick, 60_000);
  void tick();
}

const shutdown = async () => {
  if (timer) clearInterval(timer);
  await app.close();
  await db.end();
  process.exit(0);
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
