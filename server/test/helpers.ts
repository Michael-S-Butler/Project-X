import type { FastifyInstance } from "fastify";
import { addDays, CONSENT_VERSION, todayIn } from "@projectx/shared";
import { buildApp } from "../src/app.js";
import { loadConfig, type Config } from "../src/config.js";
import { createPool, type Db } from "../src/db.js";
import { migrate } from "../src/migrate.js";
import { rulesExtractor, type Extractor } from "../src/services/extraction.js";
import type { Transcriber } from "../src/services/transcription.js";
import type { PhoneDialer } from "../src/services/phone.js";

export const TEST_DB = process.env.TEST_DATABASE_URL ?? "postgres://projectx:projectx@localhost:5432/projectx_test";

export interface TestCtx {
  app: FastifyInstance;
  db: Db;
  cfg: Config;
  calls: { to: string; url: string }[];
}

export const fakeTranscriber: Transcriber = {
  provider: "fake",
  async transcribe(audio) {
    // Tests send the "spoken" words as the audio bytes.
    return audio.toString("utf8");
  },
};

export async function setup(opts: { extractor?: Extractor; twilioToken?: string } = {}): Promise<TestCtx> {
  const cfg = loadConfig({
    NODE_ENV: "test",
    DATABASE_URL: TEST_DB,
    SCHEDULER_ENABLED: "false",
    PUBLIC_URL: "https://px.example.test",
    TWILIO_AUTH_TOKEN: opts.twilioToken,
  } as NodeJS.ProcessEnv);
  const db = createPool(TEST_DB);
  await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await migrate(db, () => {});
  const calls: { to: string; url: string }[] = [];
  const dialer: PhoneDialer = {
    enabled: true,
    async placeCall(to, url) {
      calls.push({ to, url });
      return `CA${calls.length}`;
    },
  };
  const app = await buildApp({ cfg, db, extractor: opts.extractor ?? rulesExtractor, transcriber: fakeTranscriber, dialer });
  return { app, db, cfg, calls };
}

export async function teardown(ctx: TestCtx) {
  await ctx.app.close();
  await ctx.db.end();
}

export const today = () => todayIn("UTC");

export function enrollBody(overrides: Record<string, unknown> = {}, caseOverrides: Record<string, unknown> = {}) {
  return {
    firstName: "Alex",
    phone: "(312) 555-0100",
    timezone: "UTC",
    reminderTime: "10:00",
    channel: "app",
    consent: { version: CONSENT_VERSION, agreed: true, voice: true, practiceShare: false, employerAggregate: false },
    ...overrides,
    case: {
      procedure: "discectomy",
      region: "lumbar",
      levelFrom: "L4",
      levelTo: "L5",
      extent: "partial",
      technique: "minimally_invasive",
      approach: "posterior",
      surgeonName: "Dr Test",
      facility: "Test Hospital",
      hardware: null,
      surgeryDate: addDays(today(), -3),
      ...caseOverrides,
    },
  };
}

export async function enroll(app: FastifyInstance, overrides: Record<string, unknown> = {}, caseOverrides: Record<string, unknown> = {}) {
  const res = await app.inject({ method: "POST", url: "/api/patient/enroll", payload: enrollBody(overrides, caseOverrides) });
  if (res.statusCode !== 201) throw new Error(`enroll failed ${res.statusCode}: ${res.body}`);
  const { token } = res.json() as { token: string };
  return { token, auth: { authorization: `Bearer ${token}` } };
}

export async function adminToken(ctx: TestCtx) {
  const res = await ctx.app.inject({ method: "POST", url: "/api/admin/login", payload: { password: ctx.cfg.ADMIN_PASSWORD } });
  return { authorization: `Bearer ${(res.json() as { token: string }).token}` };
}
