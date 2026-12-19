import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { label, summarizeCompliance, todayIn, type CheckinKind } from "@projectx/shared";
import { audit, many, one } from "../db.js";
import { signSession, verifySecret } from "../lib/crypto.js";
import { HttpError } from "../app.js";
import { buildEmployerDashboard, loadCaseData } from "../services/reports.js";
import { stateOf, type CheckinRow } from "../services/checkins.js";

const SESSION_HOURS = 12;
const LoginBody = z.object({ code: z.string().trim().min(1).max(40), accessCode: z.string().min(1).max(200) });

function sessionFor(role: "practice" | "employer", sub: string, secret: string) {
  return signSession({ role, sub, exp: Math.floor(Date.now() / 1000) + SESSION_HOURS * 3600 }, secret);
}

/** Practice compliance console (build step 6) and employer dashboard (step 8). */
export async function consoleRoutes(app: FastifyInstance): Promise<void> {
  const { db, cfg } = app.deps;
  const loginLimit = { config: { rateLimit: { max: 10, timeWindow: "15 minutes" } } };

  for (const role of ["practice", "employer"] as const) {
    const table = role === "practice" ? "practices" : "employers";
    app.post(`/${role}/login`, loginLimit, async (req) => {
      const body = LoginBody.parse(req.body);
      const row = await one<{ id: string; name: string; access_hash: string }>(db, `SELECT id, name, access_hash FROM ${table} WHERE lower(join_code) = lower($1)`, [body.code]);
      if (!row || !(await verifySecret(body.accessCode, row.access_hash))) throw new HttpError(401, "That code and access code do not match.");
      await audit(db, `${role}:${row.id}`, "login");
      return { token: sessionFor(role, row.id, cfg.SESSION_SECRET), name: row.name };
    });
  }

  app.register(async (practice) => {
    practice.addHook("preHandler", app.requireSession("practice"));

    practice.get("/practice/patients", async (req) => {
      const practiceId = req.session!.sub;
      const patients = await many<{
        id: string; first_name: string; phone: string | null; channel: string; timezone: string; is_synthetic: boolean;
        case_id: string; procedure: string; region: string; surgeon_name: string | null; surgery_date: string;
        last_followup_at: Date | null; last_followup_note: string | null;
      }>(
        db,
        `SELECT p.id, p.first_name, p.phone, p.channel, p.timezone, p.is_synthetic, k.id AS case_id, k.procedure, k.region, k.surgeon_name, k.surgery_date,
                f.created_at AS last_followup_at, f.note AS last_followup_note
           FROM patients p JOIN cases k ON k.patient_id = p.id
           LEFT JOIN LATERAL (SELECT created_at, note FROM practice_followups WHERE patient_id = p.id AND practice_id = $1 ORDER BY created_at DESC LIMIT 1) f ON true
          WHERE p.practice_id = $1 AND p.consent_practice_share AND p.withdrawn_at IS NULL`,
        [practiceId],
      );
      const checkins = await many<{ case_id: string; kind: CheckinKind; scheduled_date: string; completed_at: Date | null }>(
        db,
        "SELECT case_id, kind, scheduled_date, completed_at FROM checkins WHERE case_id = ANY($1)",
        [patients.map((p) => p.case_id)],
      );
      const byCase = new Map<string, typeof checkins>();
      for (const c of checkins) (byCase.get(c.case_id) ?? byCase.set(c.case_id, []).get(c.case_id)!).push(c);

      const rows = patients.map((p) => {
        const today = todayIn(p.timezone);
        const s = summarizeCompliance(
          (byCase.get(p.case_id) ?? []).map((c) => ({ kind: c.kind, date: c.scheduled_date, completedAt: c.completed_at?.toISOString() ?? null })),
          today,
        );
        const postOpDay = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${p.surgery_date}T00:00:00Z`)) / 86_400_000);
        return {
          patientId: p.id,
          firstName: p.first_name,
          phone: p.phone,
          channel: p.channel,
          demo: p.is_synthetic,
          procedure: `${label(p.procedure)}, ${label(p.region).split(" ")[0]!.toLowerCase()}`,
          surgeon: p.surgeon_name,
          surgeryDate: p.surgery_date,
          postOpDay,
          status: s.status,
          complianceRatePct: s.rate === null ? null : Math.round(100 * s.rate),
          completed: s.completed,
          due: s.due,
          consecutiveMissed: s.consecutiveMissed,
          lastCheckinAt: s.lastCompletedAt,
          lastFollowupAt: p.last_followup_at,
          lastFollowupNote: p.last_followup_note,
        };
      });
      const order = { inactive: 0, active: 1, new: 2, finished: 3 } as Record<string, number>;
      rows.sort((a, b) => (order[a.status]! - order[b.status]!) || b.consecutiveMissed - a.consecutiveMissed || a.firstName.localeCompare(b.firstName));
      const counts = rows.reduce<Record<string, number>>((acc, r) => ((acc[r.status] = (acc[r.status] ?? 0) + 1), acc), {});
      return { patients: rows, counts };
    });

    practice.get("/practice/patients/:id", async (req) => {
      const practiceId = req.session!.sub;
      const id = z.uuid().parse((req.params as { id: string }).id);
      const p = await one<{ id: string; first_name: string; phone: string | null; timezone: string; case_id: string }>(
        db,
        `SELECT p.id, p.first_name, p.phone, p.timezone, k.id AS case_id FROM patients p JOIN cases k ON k.patient_id = p.id
          WHERE p.id = $1 AND p.practice_id = $2 AND p.consent_practice_share AND p.withdrawn_at IS NULL`,
        [id, practiceId],
      );
      if (!p) throw new HttpError(404, "Patient not found.");
      const today = todayIn(p.timezone);
      const checkins = await many<CheckinRow>(db, "SELECT * FROM checkins WHERE case_id = $1 ORDER BY scheduled_date", [p.case_id]);
      const followups = await many<{ note: string; created_at: Date }>(
        db,
        "SELECT note, created_at FROM practice_followups WHERE patient_id = $1 AND practice_id = $2 ORDER BY created_at DESC",
        [id, practiceId],
      );
      await audit(db, `practice:${practiceId}`, "view_patient", { patientId: id });
      // Compliance only: the practice sees whether check ins happen, not what the patient answered.
      return {
        firstName: p.first_name,
        phone: p.phone,
        timeline: checkins.map((c) => ({ label: c.label, date: c.scheduled_date, state: stateOf(c, today), channel: c.channel, completedAt: c.completed_at })),
        followups,
      };
    });

    practice.post("/practice/patients/:id/followups", async (req, reply) => {
      const practiceId = req.session!.sub;
      const id = z.uuid().parse((req.params as { id: string }).id);
      const { note } = z.object({ note: z.string().trim().min(1).max(500) }).parse(req.body);
      const ok = await one(db, "SELECT 1 FROM patients WHERE id = $1 AND practice_id = $2 AND consent_practice_share", [id, practiceId]);
      if (!ok) throw new HttpError(404, "Patient not found.");
      await db.query("INSERT INTO practice_followups (practice_id, patient_id, note) VALUES ($1, $2, $3)", [practiceId, id, note]);
      return reply.status(201).send({ ok: true });
    });
  });

  app.register(async (employer) => {
    employer.addHook("preHandler", app.requireSession("employer"));
    employer.get("/employer/dashboard", async (req) => {
      const employerId = req.session!.sub;
      const e = await one<{ name: string }>(db, "SELECT name FROM employers WHERE id = $1", [employerId]);
      // Demo employers (seeded with synthetic members) show their synthetic cohort.
      const synthetic = await one<{ n: number }>(db, "SELECT count(*)::int AS n FROM patients WHERE employer_id = $1 AND is_synthetic", [employerId]);
      const cases = await loadCaseData(db, { employerId, verifiedOnly: false, includeSynthetic: (synthetic?.n ?? 0) > 0 });
      return { employer: e?.name, demo: (synthetic?.n ?? 0) > 0, ...buildEmployerDashboard(cases) };
    });
  });
}
