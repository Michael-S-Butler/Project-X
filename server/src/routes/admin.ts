import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { label } from "@projectx/shared";
import { audit, many, one } from "../db.js";
import { hashSecret, randomToken, safeEqual, signSession } from "../lib/crypto.js";
import { HttpError } from "../app.js";
import { features } from "../config.js";
import { buildEndpointReport, loadCaseData, toCsv } from "../services/reports.js";

const OrgBody = z.object({
  name: z.string().trim().min(2).max(120),
  code: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9-]{3,40}$/, "Use 3 to 40 letters, numbers or dashes."),
});

const ReportQuery = z.object({
  verifiedOnly: z.enum(["true", "false"]).default("false").transform((v) => v === "true"),
  includeSynthetic: z.enum(["true", "false"]).default("true").transform((v) => v === "true"),
});

/** Admin: set up practices and employers, verify cases, read endpoint reports. */
export async function adminRoutes(app: FastifyInstance): Promise<void> {
  const { db, cfg } = app.deps;

  app.post("/login", { config: { rateLimit: { max: 10, timeWindow: "15 minutes" } } }, async (req) => {
    const { password } = z.object({ password: z.string().max(200) }).parse(req.body);
    if (!safeEqual(password, cfg.ADMIN_PASSWORD)) throw new HttpError(401, "Wrong password.");
    return { token: signSession({ role: "admin", sub: "admin", exp: Math.floor(Date.now() / 1000) + 12 * 3600 }, cfg.SESSION_SECRET) };
  });

  app.register(async (admin) => {
    admin.addHook("preHandler", app.requireSession("admin"));

    admin.get("/overview", async () => {
      const counts = await one<Record<string, number>>(
        db,
        `SELECT (SELECT count(*)::int FROM patients WHERE NOT is_synthetic) AS patients,
                (SELECT count(*)::int FROM patients WHERE is_synthetic) AS synthetic,
                (SELECT count(*)::int FROM checkins c JOIN cases k ON k.id = c.case_id JOIN patients p ON p.id = k.patient_id
                  WHERE c.completed_at IS NOT NULL AND NOT p.is_synthetic) AS checkins_completed,
                (SELECT count(*)::int FROM practices) AS practices,
                (SELECT count(*)::int FROM employers) AS employers`,
      );
      return { counts, features: features(cfg) };
    });

    for (const kind of ["practices", "employers"] as const) {
      admin.get(`/${kind}`, async () =>
        many(db, `SELECT o.id, o.name, o.join_code AS code, o.created_at,
                    (SELECT count(*)::int FROM patients p WHERE p.${kind === "practices" ? "practice_id" : "employer_id"} = o.id) AS patients
                  FROM ${kind} o ORDER BY o.name`),
      );
      // The access code is shown once, at creation. Only its hash is stored.
      admin.post(`/${kind}`, async (req, reply) => {
        const body = OrgBody.parse(req.body);
        const accessCode = randomToken(9);
        const exists = await one(db, `SELECT 1 FROM ${kind} WHERE lower(join_code) = lower($1)`, [body.code]);
        if (exists) throw new HttpError(409, "That code is taken.");
        const row = await one<{ id: string }>(db, `INSERT INTO ${kind} (name, join_code, access_hash) VALUES ($1, $2, $3) RETURNING id`, [
          body.name, body.code, await hashSecret(accessCode),
        ]);
        await audit(db, "admin", `create_${kind}`, { id: row!.id, name: body.name });
        return reply.status(201).send({ id: row!.id, name: body.name, code: body.code, accessCode });
      });
      admin.post(`/${kind}/:id/reset-access`, async (req) => {
        const id = z.uuid().parse((req.params as { id: string }).id);
        const accessCode = randomToken(9);
        const r = await db.query(`UPDATE ${kind} SET access_hash = $2 WHERE id = $1`, [id, await hashSecret(accessCode)]);
        if (!r.rowCount) throw new HttpError(404, "Not found.");
        await audit(db, "admin", `reset_${kind}_access`, { id });
        return { accessCode };
      });
    }

    admin.get("/cases", async (req) => {
      const { includeSynthetic } = ReportQuery.parse(req.query);
      const rows = await many<{
        id: string; first_name: string; is_synthetic: boolean; procedure: string; region: string; surgeon_name: string | null;
        facility: string | null; surgery_date: string; verification: string; employer: string | null; practice: string | null; completed: number; total: number;
      }>(
        db,
        `SELECT k.id, p.first_name, p.is_synthetic, k.procedure, k.region, k.surgeon_name, k.facility, k.surgery_date, k.verification,
                e.name AS employer, pr.name AS practice,
                (SELECT count(*)::int FROM checkins c WHERE c.case_id = k.id AND c.completed_at IS NOT NULL) AS completed,
                (SELECT count(*)::int FROM checkins c WHERE c.case_id = k.id) AS total
           FROM cases k JOIN patients p ON p.id = k.patient_id
           LEFT JOIN employers e ON e.id = p.employer_id LEFT JOIN practices pr ON pr.id = p.practice_id
          WHERE ($1 OR NOT p.is_synthetic)
          ORDER BY p.is_synthetic, k.created_at DESC LIMIT 500`,
        [includeSynthetic],
      );
      return rows.map((r) => ({ ...r, procedureLabel: `${label(r.procedure)}, ${label(r.region)}` }));
    });

    admin.patch("/cases/:id", async (req) => {
      const id = z.uuid().parse((req.params as { id: string }).id);
      const { verification } = z.object({ verification: z.enum(["unverified", "verified", "non_concordant"]) }).parse(req.body);
      const r = await db.query("UPDATE cases SET verification = $2 WHERE id = $1", [id, verification]);
      if (!r.rowCount) throw new HttpError(404, "Case not found.");
      await audit(db, "admin", "set_verification", { id, verification });
      return { ok: true };
    });

    admin.get("/reports/endpoints", async (req) => {
      const f = ReportQuery.parse(req.query);
      const cases = await loadCaseData(db, f);
      return { filters: f, generatedAt: new Date().toISOString(), ...buildEndpointReport(cases) };
    });

    admin.get("/reports/cases.csv", async (req, reply) => {
      const f = ReportQuery.parse(req.query);
      const cases = await loadCaseData(db, f);
      await audit(db, "admin", "export_csv", { ...f, rows: cases.length });
      return reply
        .header("Content-Type", "text/csv; charset=utf-8")
        .header("Content-Disposition", `attachment; filename="projectx-cases-${new Date().toISOString().slice(0, 10)}.csv"`)
        .send(toCsv(cases));
    });
  });
}
