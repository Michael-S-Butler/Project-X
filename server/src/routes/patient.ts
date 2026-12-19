import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  APPROACHES,
  CHANNELS,
  CheckinAnswersSchema,
  CONSENT_VERSION,
  compareDays,
  addDays,
  EXTENT,
  isIsoDay,
  isValidTimeZone,
  levelCount,
  missingAnswers,
  PROCEDURES,
  REGIONS,
  SPINE_LEVELS,
  TECHNIQUE,
  todayIn,
} from "@projectx/shared";
import { audit, many, one, tx } from "../db.js";
import { randomToken, sha256 } from "../lib/crypto.js";
import { HttpError } from "../app.js";
import {
  completeCheckin,
  currentCheckin,
  questionsFor,
  scheduleCheckins,
  stateOf,
  type CaseRow,
  type CheckinRow,
  type StoredResponse,
} from "../services/checkins.js";
import { TranscriptionUnavailableError } from "../services/transcription.js";
import { buildScorecard } from "../services/scorecard.js";

const phoneSchema = z
  .string()
  .trim()
  .transform((v) => v.replace(/[\s().-]/g, ""))
  .transform((v) => (/^\d{10}$/.test(v) ? `+1${v}` : /^1\d{10}$/.test(v) ? `+${v}` : v))
  .refine((v) => /^\+[1-9]\d{7,14}$/.test(v), "Enter a phone number with area code.");

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));

const levelSchema = z.enum(SPINE_LEVELS).optional().nullable();

export const EnrollSchema = z
  .object({
    firstName: z.string().trim().min(1).max(60),
    phone: phoneSchema.optional().nullable(),
    timezone: z.string().refine(isValidTimeZone, "Unknown time zone."),
    reminderTime: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
      .default("10:00"),
    channel: z.enum(CHANNELS),
    employerCode: optionalText(40),
    practiceCode: optionalText(40),
    consent: z.object({
      version: z.literal(CONSENT_VERSION),
      agreed: z.literal(true),
      voice: z.boolean(),
      practiceShare: z.boolean(),
      employerAggregate: z.boolean(),
    }),
    case: z.object({
      procedure: z.enum(PROCEDURES),
      procedureOther: optionalText(120),
      region: z.enum(REGIONS),
      levelFrom: levelSchema,
      levelTo: levelSchema,
      extent: z.enum(EXTENT).default("unknown"),
      technique: z.enum(TECHNIQUE).default("unknown"),
      approach: z.enum(APPROACHES).default("unknown"),
      surgeonName: optionalText(120),
      surgeonNpi: z
        .string()
        .trim()
        .regex(/^\d{10}$/, "NPI is 10 digits.")
        .optional()
        .nullable()
        .or(z.literal("").transform(() => null)),
      facility: optionalText(160),
      hardware: optionalText(160),
      surgeryDate: z.string().refine(isIsoDay, "Use a date like 2026-12-01."),
    }),
  })
  .superRefine((v, ctx) => {
    if (v.channel === "phone" && !v.phone) ctx.addIssue({ code: "custom", path: ["phone"], message: "A phone number is needed for phone check ins." });
    if (v.channel === "phone" && !v.consent.voice)
      ctx.addIssue({ code: "custom", path: ["consent", "voice"], message: "Phone check ins record your voice, so voice consent is needed." });
    if (v.practiceCode && !v.consent.practiceShare)
      ctx.addIssue({ code: "custom", path: ["consent", "practiceShare"], message: "Linking a practice needs your permission to share check in activity with it." });
    if (v.employerCode && !v.consent.employerAggregate)
      ctx.addIssue({ code: "custom", path: ["consent", "employerAggregate"], message: "Linking an employer plan needs your permission for de-identified group reporting." });
    if (v.case.procedure === "other" && !v.case.procedureOther)
      ctx.addIssue({ code: "custom", path: ["case", "procedureOther"], message: "Please name the procedure." });
  });

const ResponseSchema = z.object({
  questionId: z.string().min(1).max(60),
  text: z.string().max(2000),
  inputMode: z.enum(["voice", "text"]),
});
const ResponsesBody = z.object({ responses: z.array(ResponseSchema).max(30) });
const CompleteBody = ResponsesBody.extend({ answers: CheckinAnswersSchema, extractionMethod: z.enum(["claude", "rules", "direct"]).default("direct") });

const ActivityBody = z.object({
  days: z
    .array(z.object({ date: z.string().refine(isIsoDay), steps: z.number().int().min(0).max(199_999), source: z.string().min(1).max(40) }))
    .max(400),
});

const SettingsBody = z.object({
  reminderTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
  channel: z.enum(CHANNELS).optional(),
  phone: phoneSchema.optional().nullable(),
  timezone: z.string().refine(isValidTimeZone).optional(),
  pushToken: z.string().max(300).optional().nullable(),
});

interface PatientRow {
  id: string;
  first_name: string;
  phone: string | null;
  timezone: string;
  reminder_time: string;
  channel: "app" | "phone";
  consent_voice: boolean;
  consent_practice_share: boolean;
  consent_employer_aggregate: boolean;
  employer_name: string | null;
  practice_name: string | null;
}

export async function patientRoutes(app: FastifyInstance): Promise<void> {
  const { db, extractor, transcriber } = app.deps;

  async function load(patientId: string) {
    const patient = await one<PatientRow>(
      db,
      `SELECT p.id, p.first_name, p.phone, p.timezone, p.reminder_time::text AS reminder_time, p.channel, p.consent_voice,
              p.consent_practice_share, p.consent_employer_aggregate, e.name AS employer_name, pr.name AS practice_name
         FROM patients p LEFT JOIN employers e ON e.id = p.employer_id LEFT JOIN practices pr ON pr.id = p.practice_id
        WHERE p.id = $1`,
      [patientId],
    );
    const caseRow = await one<CaseRow>(db, "SELECT * FROM cases WHERE patient_id = $1", [patientId]);
    if (!patient || !caseRow) throw new HttpError(404, "Enrollment not found.");
    return { patient, caseRow, today: todayIn(patient.timezone) };
  }

  async function loadCheckin(caseId: string, checkinId: string): Promise<CheckinRow> {
    if (!z.uuid().safeParse(checkinId).success) throw new HttpError(404, "Check in not found.");
    const c = await one<CheckinRow>(db, "SELECT * FROM checkins WHERE id = $1 AND case_id = $2", [checkinId, caseId]);
    if (!c) throw new HttpError(404, "Check in not found.");
    return c;
  }

  app.post(
    "/enroll",
    { config: { rateLimit: { max: 20, timeWindow: "1 hour" } } },
    async (req, reply) => {
      const body = EnrollSchema.parse(req.body);
      const today = todayIn(body.timezone);
      if (compareDays(body.case.surgeryDate, addDays(today, -365)) < 0)
        throw new HttpError(400, "Tracking covers the 12 months after surgery, so the surgery date must be within the last year.");
      if (compareDays(body.case.surgeryDate, addDays(today, 30)) > 0)
        throw new HttpError(400, "Please enroll within 30 days of your surgery date.");

      const result = await tx(db, async (c) => {
        let employerId: string | null = null;
        let practiceId: string | null = null;
        if (body.employerCode) {
          const e = await one<{ id: string }>(c, "SELECT id FROM employers WHERE lower(join_code) = lower($1)", [body.employerCode]);
          if (!e) throw new HttpError(400, "We could not find that employer code. Check it, or leave it blank.");
          employerId = e.id;
        }
        if (body.practiceCode) {
          const p = await one<{ id: string }>(c, "SELECT id FROM practices WHERE lower(join_code) = lower($1)", [body.practiceCode]);
          if (!p) throw new HttpError(400, "We could not find that practice code. Check it, or leave it blank.");
          practiceId = p.id;
        }
        const token = randomToken();
        const patient = await one<{ id: string }>(
          c,
          `INSERT INTO patients (token_hash, first_name, phone, timezone, reminder_time, channel, employer_id, practice_id,
             consent_version, consented_at, consent_voice, consent_practice_share, consent_employer_aggregate)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now(), $10, $11, $12) RETURNING id`,
          [
            sha256(token), body.firstName, body.phone ?? null, body.timezone, body.reminderTime, body.channel, employerId, practiceId,
            body.consent.version, body.consent.voice, body.consent.practiceShare && !!practiceId, body.consent.employerAggregate && !!employerId,
          ],
        );
        const k = body.case;
        const count = k.levelFrom && k.levelTo ? levelCount(k.levelFrom, k.levelTo) : null;
        const caseRow = await one<CaseRow>(
          c,
          `INSERT INTO cases (patient_id, procedure, procedure_other, region, level_from, level_to, level_count, extent, technique,
             approach, surgeon_name, surgeon_npi, facility, hardware, surgery_date, enrolled_on)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16) RETURNING *`,
          [
            patient!.id, k.procedure, k.procedureOther, k.region, k.levelFrom ?? null, k.levelTo ?? null, count, k.extent, k.technique,
            k.approach, k.surgeonName, k.surgeonNpi ?? null, k.facility, k.hardware, k.surgeryDate, today,
          ],
        );
        await scheduleCheckins(c, caseRow!);
        await audit(c, `patient:${patient!.id}`, "enroll", { consent: body.consent, channel: body.channel });
        return { token, patientId: patient!.id };
      });
      return reply.status(201).send(result);
    },
  );

  app.register(async (auth) => {
    auth.addHook("preHandler", app.requirePatient);

    auth.get("/me", async (req) => {
      const { patient, caseRow, today } = await load(req.patientId!);
      return {
        patient: {
          firstName: patient.first_name,
          phone: patient.phone,
          timezone: patient.timezone,
          reminderTime: patient.reminder_time.slice(0, 5),
          channel: patient.channel,
          consentVoice: patient.consent_voice,
          employer: patient.employer_name,
          practice: patient.consent_practice_share ? patient.practice_name : null,
        },
        case: caseRow,
        today,
      };
    });

    auth.get("/schedule", async (req) => {
      const { caseRow, today } = await load(req.patientId!);
      const rows = await many<CheckinRow>(db, "SELECT * FROM checkins WHERE case_id = $1 ORDER BY scheduled_date", [caseRow.id]);
      return {
        today,
        checkins: rows.map((c) => ({ id: c.id, label: c.label, kind: c.kind, date: c.scheduled_date, postOpDay: c.post_op_day, state: stateOf(c, today) })),
      };
    });

    auth.get("/checkins/current", async (req) => {
      const { caseRow, today } = await load(req.patientId!);
      const current = await currentCheckin(db, caseRow.id, today);
      if (!current) {
        const next = await one<{ scheduled_date: string; label: string }>(
          db,
          "SELECT scheduled_date, label FROM checkins WHERE case_id = $1 AND completed_at IS NULL AND scheduled_date > $2 ORDER BY scheduled_date LIMIT 1",
          [caseRow.id, today],
        );
        return { checkin: null, next: next ? { date: next.scheduled_date, label: next.label } : null };
      }
      const questions = await questionsFor(db, current, caseRow);
      return {
        checkin: { id: current.id, label: current.label, kind: current.kind, date: current.scheduled_date, postOpDay: current.post_op_day },
        questions,
      };
    });

    auth.post("/checkins/:id/transcribe", { config: { rateLimit: { max: 120, timeWindow: "1 hour" } } }, async (req) => {
      const { patient, caseRow } = await load(req.patientId!);
      if (!patient.consent_voice) throw new HttpError(403, "Voice answers are off. You can turn them on in settings, or type.");
      const checkin = await loadCheckin(caseRow.id, (req.params as { id: string }).id);
      const file = await req.file();
      if (!file) throw new HttpError(400, "No audio received.");
      const questionId = String((file.fields.questionId as { value?: unknown } | undefined)?.value ?? "").slice(0, 60);
      if (!questionId) throw new HttpError(400, "Missing question.");
      const audio = await file.toBuffer();
      let text: string;
      try {
        text = await transcriber.transcribe(audio, file.mimetype);
      } catch (err) {
        if (err instanceof TranscriptionUnavailableError) throw new HttpError(503, err.message);
        req.log.warn({ err }, "transcription failed");
        throw new HttpError(502, "We could not hear that clearly. Please try again or type your answer.");
      }
      // Audio is discarded after transcription; only the text is kept.
      await db.query(
        "INSERT INTO audio_clips (patient_id, checkin_id, question_id, mime_type, transcript, provider) VALUES ($1, $2, $3, $4, $5, $6)",
        [req.patientId, checkin.id, questionId, file.mimetype, text, transcriber.provider],
      );
      return { text };
    });

    auth.post("/checkins/:id/interpret", { config: { rateLimit: { max: 60, timeWindow: "1 hour" } } }, async (req) => {
      const { caseRow, today } = await load(req.patientId!);
      const checkin = await loadCheckin(caseRow.id, (req.params as { id: string }).id);
      if (stateOf(checkin, today) !== "open") throw new HttpError(409, "This check in is not open.");
      const { responses } = ResponsesBody.parse(req.body);
      const questions = await questionsFor(db, checkin, caseRow);
      const { answers, method } = await extractor.extract(questions, responses);
      return { answers, method, missing: missingAnswers(questions, answers) };
    });

    auth.post("/checkins/:id/complete", async (req) => {
      const { caseRow, today } = await load(req.patientId!);
      const checkin = await loadCheckin(caseRow.id, (req.params as { id: string }).id);
      const body = CompleteBody.parse(req.body);
      const questions = await questionsFor(db, checkin, caseRow);
      const prompts = new Map(questions.map((q) => [q.id, q.prompt]));
      const responses: StoredResponse[] = body.responses
        .filter((r) => prompts.has(r.questionId))
        .map((r) => ({ ...r, prompt: prompts.get(r.questionId)! }));
      const missing = missingAnswers(questions, body.answers);
      if (missing.length) throw new HttpError(400, `Please answer every question before saving (${missing.join(", ")}).`);
      const result = await tx(db, (c) =>
        completeCheckin(c, { checkin, caseRow, today, answers: body.answers, responses, channel: "app", extractionMethod: body.extractionMethod }),
      );
      return { ...result, scorecard: await buildScorecard(db, caseRow.id, today) };
    });

    auth.get("/scorecard", async (req) => {
      const { caseRow, today } = await load(req.patientId!);
      return buildScorecard(db, caseRow.id, today);
    });

    auth.post("/activity", async (req) => {
      const { caseRow, today } = await load(req.patientId!);
      const { days } = ActivityBody.parse(req.body);
      let saved = 0;
      for (const d of days) {
        if (compareDays(d.date, caseRow.surgery_date) < 0 || compareDays(d.date, today) > 0) continue;
        await db.query(
          `INSERT INTO activity (case_id, day, steps, source) VALUES ($1, $2, $3, $4)
           ON CONFLICT (case_id, day, source) DO UPDATE SET steps = EXCLUDED.steps`,
          [caseRow.id, d.date, d.steps, d.source],
        );
        saved++;
      }
      return { saved };
    });

    auth.patch("/settings", async (req) => {
      const body = SettingsBody.parse(req.body);
      const { patient } = await load(req.patientId!);
      const channel = body.channel ?? patient.channel;
      const phone = body.phone === undefined ? patient.phone : body.phone;
      if (channel === "phone" && !phone) throw new HttpError(400, "A phone number is needed for phone check ins.");
      if (channel === "phone" && !patient.consent_voice) throw new HttpError(400, "Phone check ins need voice consent.");
      await db.query(
        `UPDATE patients SET reminder_time = COALESCE($2, reminder_time), channel = $3, phone = $4,
           timezone = COALESCE($5, timezone), push_token = CASE WHEN $6::boolean THEN $7 ELSE push_token END WHERE id = $1`,
        [req.patientId, body.reminderTime ?? null, channel, phone, body.timezone ?? null, body.pushToken !== undefined, body.pushToken ?? null],
      );
      await audit(db, `patient:${req.patientId}`, "settings", { ...body, pushToken: body.pushToken ? "set" : body.pushToken });
      return { ok: true };
    });

    auth.patch("/consent", async (req) => {
      const body = z.object({ voice: z.boolean().optional(), practiceShare: z.boolean().optional(), employerAggregate: z.boolean().optional() }).parse(req.body);
      const { patient } = await load(req.patientId!);
      if (body.voice === false && patient.channel === "phone") throw new HttpError(400, "Switch to app check ins before turning off voice.");
      await db.query(
        `UPDATE patients SET consent_voice = COALESCE($2, consent_voice),
           consent_practice_share = COALESCE($3, consent_practice_share) AND practice_id IS NOT NULL,
           consent_employer_aggregate = COALESCE($4, consent_employer_aggregate) AND employer_id IS NOT NULL
         WHERE id = $1`,
        [req.patientId, body.voice ?? null, body.practiceShare ?? null, body.employerAggregate ?? null],
      );
      await audit(db, `patient:${req.patientId}`, "consent_change", body);
      return { ok: true };
    });

    /** Leaves the program and deletes every record about this patient. */
    auth.delete("/me", async (req) => {
      await tx(db, async (c) => {
        await audit(c, `patient:${req.patientId}`, "delete_account");
        await c.query("DELETE FROM patients WHERE id = $1", [req.patientId]);
      });
      return { deleted: true };
    });
  });
}
