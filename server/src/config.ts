import { z } from "zod";

const Env = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().default(8080),
  HOST: z.string().default("0.0.0.0"),
  DATABASE_URL: z.string().default("postgres://projectx:projectx@localhost:5432/projectx"),
  /** Public base URL of this server, used for Twilio webhooks. */
  PUBLIC_URL: z.string().url().default("http://localhost:8080"),
  /** Secret used to sign console sessions and Twilio call links. Required in production. */
  SESSION_SECRET: z.string().min(16).default("dev-only-secret-change-me"),
  ADMIN_PASSWORD: z.string().min(8).default("admin-dev-password"),

  ANTHROPIC_API_KEY: z.string().optional(),
  /** Model named in the spec for answer extraction. */
  EXTRACTION_MODEL: z.string().default("claude-sonnet-5-5"),

  DEEPGRAM_API_KEY: z.string().optional(),

  TWILIO_ACCOUNT_SID: z.string().optional(),
  TWILIO_AUTH_TOKEN: z.string().optional(),
  TWILIO_FROM_NUMBER: z.string().optional(),

  /** Run the background scheduler loop (phone calls). Off in tests. */
  SCHEDULER_ENABLED: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),
  /** Directory with the built web console, served at /console. */
  WEB_DIST: z.string().optional(),
});

export type Config = z.infer<typeof Env>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const cfg = Env.parse(env);
  if (cfg.NODE_ENV === "production") {
    if (cfg.SESSION_SECRET.startsWith("dev-only")) throw new Error("Set SESSION_SECRET in production");
    if (cfg.ADMIN_PASSWORD === "admin-dev-password") throw new Error("Set ADMIN_PASSWORD in production");
  }
  return cfg;
}

export function features(cfg: Config) {
  return {
    claudeExtraction: Boolean(cfg.ANTHROPIC_API_KEY),
    transcription: Boolean(cfg.DEEPGRAM_API_KEY),
    phoneCalls: Boolean(cfg.TWILIO_ACCOUNT_SID && cfg.TWILIO_AUTH_TOKEN && cfg.TWILIO_FROM_NUMBER),
  };
}
