import {
  addDays,
  buildCaseSchedule,
  buildQuestions,
  checkinState,
  closesOn,
  compareDays,
  daysBetween,
  MILESTONES,
  promisRawScore,
  todayIn,
  type CheckinAnswers,
  type CheckinKind,
  type MilestoneType,
  type Question,
} from "@projectx/shared";
import { many, one, type Queryable } from "../db.js";

export interface CheckinRow {
  id: string;
  case_id: string;
  key: string;
  kind: CheckinKind;
  label: string;
  scheduled_date: string;
  post_op_day: number;
  promis: boolean;
  satisfaction: boolean;
  completed_at: Date | null;
  channel: string | null;
  answers: CheckinAnswers | null;
  call_attempts: number;
  last_call_at: Date | null;
}

export interface CaseRow {
  id: string;
  patient_id: string;
  procedure: string;
  procedure_other: string | null;
  region: string;
  level_from: string | null;
  level_to: string | null;
  level_count: number | null;
  extent: string;
  technique: string;
  approach: string;
  surgeon_name: string | null;
  surgeon_npi: string | null;
  facility: string | null;
  hardware: string | null;
  surgery_date: string;
  enrolled_on: string;
  verification: string;
  milestones_na: string[];
}

/** Inserts the case's tapered schedule. Safe to call again: existing keys are kept. */
export async function scheduleCheckins(q: Queryable, caseRow: Pick<CaseRow, "id" | "surgery_date" | "enrolled_on">): Promise<number> {
  const items = buildCaseSchedule(caseRow.surgery_date, caseRow.enrolled_on);
  let inserted = 0;
  for (const c of items) {
    const r = await q.query(
      `INSERT INTO checkins (case_id, key, kind, label, scheduled_date, post_op_day, promis, satisfaction)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (case_id, key) DO NOTHING`,
      [caseRow.id, c.key, c.kind, c.label, c.date, c.postOpDay, c.promis, c.satisfaction],
    );
    inserted += r.rowCount ?? 0;
  }
  return inserted;
}

export async function achievedMilestones(q: Queryable, caseId: string): Promise<Set<MilestoneType>> {
  const rows = await many<{ type: MilestoneType }>(q, "SELECT type FROM milestones WHERE case_id = $1", [caseId]);
  return new Set(rows.map((r) => r.type));
}

export async function questionsFor(q: Queryable, checkin: CheckinRow, caseRow: CaseRow): Promise<Question[]> {
  const achieved = await achievedMilestones(q, caseRow.id);
  const notApplicable = new Set(caseRow.milestones_na.filter((m): m is MilestoneType => (MILESTONES as readonly string[]).includes(m)));
  return buildQuestions({ promis: checkin.promis, satisfaction: checkin.satisfaction, achieved, notApplicable });
}

export function stateOf(c: CheckinRow, today: string) {
  return checkinState({ kind: c.kind, date: c.scheduled_date, completedAt: c.completed_at ? c.completed_at.toISOString() : null }, today);
}

/**
 * The check in a patient should answer now: the oldest open one. When two are
 * open (a daily one in its grace day plus today's), the older closes first, so
 * answering it first keeps compliance accurate.
 */
export async function currentCheckin(q: Queryable, caseId: string, today: string): Promise<CheckinRow | null> {
  const rows = await many<CheckinRow>(
    q,
    `SELECT * FROM checkins WHERE case_id = $1 AND completed_at IS NULL AND scheduled_date <= $2
     ORDER BY scheduled_date ASC`,
    [caseId, today],
  );
  return rows.find((c) => stateOf(c, today) === "open") ?? null;
}

export async function patientToday(q: Queryable, patientId: string): Promise<string> {
  const p = await one<{ timezone: string }>(q, "SELECT timezone FROM patients WHERE id = $1", [patientId]);
  return todayIn(p?.timezone ?? "UTC");
}

export interface StoredResponse {
  questionId: string;
  prompt: string;
  text: string;
  inputMode: "voice" | "text";
}

export class CheckinError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
  }
}

/**
 * Records a completed check in and the milestones it reports. Runs in the
 * caller's transaction. A milestone is recorded the first time the patient
 * reports it; later reports do not move the date.
 */
export async function completeCheckin(
  q: Queryable,
  args: {
    checkin: CheckinRow;
    caseRow: CaseRow;
    today: string;
    answers: CheckinAnswers;
    responses: StoredResponse[];
    channel: "app" | "phone";
    extractionMethod: "claude" | "rules" | "direct";
    /** Completion time; defaults to now. Only the synthetic demo cohort backdates it. */
    completedAt?: Date;
  },
): Promise<{ milestonesRecorded: MilestoneType[] }> {
  const { checkin, caseRow, today, answers } = args;
  const state = stateOf(checkin, today);
  if (state === "completed") throw new CheckinError("This check in is already complete.", 409);
  if (state === "upcoming") throw new CheckinError("This check in is not open yet.", 409);
  if (state === "missed") throw new CheckinError("This check in has closed.", 409);

  const modes = new Set(args.responses.map((r) => r.inputMode));
  const inputMode = modes.size > 1 ? "mixed" : (modes.values().next().value ?? "text");

  const updated = await q.query(
    `UPDATE checkins SET completed_at = COALESCE($8, now()), channel = $2, input_mode = $3, responses = $4, answers = $5,
       extraction_method = $6, promis_raw = $7
     WHERE id = $1 AND completed_at IS NULL`,
    [checkin.id, args.channel, inputMode, JSON.stringify(args.responses), JSON.stringify(answers), args.extractionMethod, promisRawScore(answers), args.completedAt ?? null],
  );
  if (updated.rowCount !== 1) throw new CheckinError("This check in is already complete.", 409);

  // The day the patient answered, bounded by the check in window.
  const answeredOn = compareDays(today, closesOn({ kind: checkin.kind, date: checkin.scheduled_date })) > 0 ? checkin.scheduled_date : today;

  const recorded: MilestoneType[] = [];
  const na: MilestoneType[] = [];
  for (const m of MILESTONES) {
    const a = answers[m];
    if (!a) continue;
    if (a.answer === "not_applicable") na.push(m);
    if (a.answer !== "yes") continue;
    let achievedOn = addDays(answeredOn, -(a.days_ago ?? 0));
    if (compareDays(achievedOn, caseRow.surgery_date) < 0) achievedOn = caseRow.surgery_date;
    const r = await q.query(
      `INSERT INTO milestones (case_id, type, achieved_on, post_op_day, checkin_id) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (case_id, type) DO NOTHING`,
      [caseRow.id, m, achievedOn, daysBetween(caseRow.surgery_date, achievedOn), checkin.id],
    );
    if (r.rowCount) recorded.push(m);
  }
  if (na.length) {
    await q.query(
      `UPDATE cases SET milestones_na = ARRAY(SELECT DISTINCT unnest(milestones_na || $2::text[])) WHERE id = $1`,
      [caseRow.id, na],
    );
  }
  return { milestonesRecorded: recorded };
}
