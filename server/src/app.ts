import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import cors from "@fastify/cors";
import formbody from "@fastify/formbody";
import multipart from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import fastifyStatic from "@fastify/static";
import { existsSync } from "node:fs";
import path from "node:path";
import { ZodError } from "zod";
import { features, type Config } from "./config.js";
import type { Db } from "./db.js";
import { one } from "./db.js";
import { sha256, verifySession, type SessionClaims } from "./lib/crypto.js";
import type { Extractor } from "./services/extraction.js";
import type { Transcriber } from "./services/transcription.js";
import type { PhoneDialer } from "./services/phone.js";
import { CheckinError } from "./services/checkins.js";
import { patientRoutes } from "./routes/patient.js";
import { consoleRoutes } from "./routes/console.js";
import { adminRoutes } from "./routes/admin.js";
import { twilioRoutes } from "./routes/twilio.js";

export interface AppDeps {
  cfg: Config;
  db: Db;
  extractor: Extractor;
  transcriber: Transcriber;
  dialer: PhoneDialer;
}

declare module "fastify" {
  interface FastifyInstance {
    deps: AppDeps;
    requirePatient: (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
    requireSession: (role: SessionClaims["role"]) => (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
  interface FastifyRequest {
    patientId?: string;
    session?: SessionClaims;
  }
}

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function bearer(req: FastifyRequest): string | null {
  const h = req.headers.authorization;
  if (!h?.startsWith("Bearer ")) return null;
  return h.slice(7).trim() || null;
}

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const app = Fastify({
    logger: deps.cfg.NODE_ENV === "test" ? false : { level: "info", redact: ["req.headers.authorization"] },
    bodyLimit: 1_000_000,
    trustProxy: true,
  });
  app.decorate("deps", deps);

  await app.register(cors, { origin: true });
  await app.register(formbody);
  await app.register(multipart, { limits: { fileSize: 10 * 1024 * 1024, files: 1 } });
  await app.register(rateLimit, { global: false });

  app.decorate("requirePatient", async (req: FastifyRequest) => {
    const token = bearer(req);
    if (!token) throw new HttpError(401, "Sign in required.");
    const p = await one<{ id: string }>(deps.db, "SELECT id FROM patients WHERE token_hash = $1 AND withdrawn_at IS NULL", [sha256(token)]);
    if (!p) throw new HttpError(401, "This device is not enrolled.");
    req.patientId = p.id;
  });

  app.decorate("requireSession", (role: SessionClaims["role"]) => async (req: FastifyRequest) => {
    const token = bearer(req);
    const claims = token ? verifySession(token, deps.cfg.SESSION_SECRET) : null;
    if (!claims || claims.role !== role) throw new HttpError(401, "Please sign in again.");
    req.session = claims;
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ZodError) {
      return reply.status(400).send({ error: "Some details are missing or invalid.", issues: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })) });
    }
    if (err instanceof HttpError || err instanceof CheckinError) {
      return reply.status(err.status).send({ error: err.message });
    }
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status < 500) return reply.status(status).send({ error: (err as Error).message });
    req.log.error(err);
    return reply.status(500).send({ error: "Something went wrong on our side. Please try again." });
  });

  app.get("/health", async () => {
    await deps.db.query("SELECT 1");
    return { ok: true };
  });

  app.get("/api/meta", async () => ({
    name: "Project X",
    stage: "test-mvp",
    features: features(deps.cfg),
  }));

  await app.register(patientRoutes, { prefix: "/api/patient" });
  await app.register(consoleRoutes, { prefix: "/api" });
  await app.register(adminRoutes, { prefix: "/api/admin" });
  await app.register(twilioRoutes, { prefix: "/twilio" });

  const webDist = deps.cfg.WEB_DIST ?? path.resolve(process.cwd(), "../web/dist");
  if (existsSync(webDist)) {
    await app.register(fastifyStatic, { root: webDist, prefix: "/console/" });
    app.get("/", (_req, reply) => reply.redirect("/console/"));
    // Single page app: unknown console paths serve index.html.
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith("/console")) return reply.sendFile("index.html");
      return reply.status(404).send({ error: "Not found" });
    });
  }

  return app;
}
