import { MILESTONE_LABELS, MILESTONES, summarizeCompliance, type CheckinAnswers, type MilestoneType } from "@projectx/shared";
import { many, one, type Queryable } from "../db.js";
import { stateOf, type CheckinRow } from "./checkins.js";

/**
 * The patient's own scorecard. It shows only the patient's own data, with no
 * comparison to other patients and no interpretation, in keeping with the
 * spec's guardrails (no clinical judgement, no risk scoring).
 */
export async function buildScorecard(q: Queryable, caseId: string, today: string) {
  const caseRow = await one<{ surgery_date: string; milestones_na: string[] }>(q, "SELECT surgery_date, milestones_na FROM cases WHERE id = $1", [caseId]);
  const checkins = await many<CheckinRow & { promis_raw: number | null }>(q, "SELECT * FROM checkins WHERE case_id = $1 ORDER BY scheduled_date", [caseId]);
  const milestones = await many<{ type: MilestoneType; achieved_on: string; post_op_day: number }>(
    q,
    "SELECT type, achieved_on, post_op_day FROM milestones WHERE case_id = $1",
    [caseId],
  );
  const steps = await many<{ day: string; steps: number }>(
    q,
    `SELECT day, max(steps)::int AS steps FROM activity WHERE case_id = $1 AND day > ($2::date - 30) GROUP BY day ORDER BY day`,
    [caseId, today],
  );

  const records = checkins.map((c) => ({ kind: c.kind, date: c.scheduled_date, completedAt: c.completed_at?.toISOString() ?? null }));
  const compliance = summarizeCompliance(records, today);

  // Streak: completed check ins in a row, counting back from the most recent
  // closed or completed one. An open check in does not break it.
  let streak = 0;
  for (let i = checkins.length - 1; i >= 0; i--) {
    const s = stateOf(checkins[i]!, today);
    if (s === "upcoming" || s === "open") continue;
    if (s === "completed") streak++;
    else break;
  }

  const done = checkins.filter((c) => c.completed_at && c.answers);
  const pain = done
    .filter((c) => (c.answers as CheckinAnswers).pain !== null)
    .map((c) => ({ date: c.scheduled_date, postOpDay: c.post_op_day, value: (c.answers as CheckinAnswers).pain as number }));
  const promis = done.filter((c) => c.promis_raw !== null).map((c) => ({ date: c.scheduled_date, label: c.label, raw: c.promis_raw as number }));
  const byType = new Map(milestones.map((m) => [m.type, m]));
  const next = checkins.find((c) => stateOf(c, today) === "upcoming");

  return {
    today,
    surgeryDate: caseRow?.surgery_date ?? null,
    compliance: {
      completed: compliance.completed,
      due: compliance.due,
      rate: compliance.rate,
      openNow: compliance.openNow,
      streak,
      totalScheduled: checkins.length,
    },
    milestones: MILESTONES.map((type) => {
      const m = byType.get(type);
      return {
        type,
        label: MILESTONE_LABELS[type],
        achieved: Boolean(m),
        notApplicable: caseRow?.milestones_na.includes(type) ?? false,
        achievedOn: m?.achieved_on ?? null,
        postOpDay: m?.post_op_day ?? null,
      };
    }),
    pain,
    promis,
    steps,
    next: next ? { date: next.scheduled_date, label: next.label } : null,
  };
}
