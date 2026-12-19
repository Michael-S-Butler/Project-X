import {
  complianceWithin,
  label,
  median,
  mean,
  MILESTONES,
  MIN_EMPLOYER_GROUP,
  quantile,
  spearman,
  summarizeCompliance,
  todayIn,
  type CheckinAnswers,
  type CheckinKind,
  type MilestoneType,
} from "@projectx/shared";
import { many, type Queryable } from "../db.js";

/**
 * Aggregate endpoint reports (build step 7) and the employer dashboard (step 8).
 * Everything is computed from case level rows in memory, which is plenty for a
 * test cohort and keeps the definitions in one readable place.
 */

export interface ReportFilters {
  employerId?: string;
  verifiedOnly: boolean;
  includeSynthetic: boolean;
}

interface CaseData {
  caseId: string;
  synthetic: boolean;
  verification: string;
  employerId: string | null;
  procedure: string;
  region: string;
  extent: string;
  technique: string;
  approach: string;
  levelCount: number | null;
  surgeon: string;
  facility: string;
  hardware: string;
  surgeryDate: string;
  enrolledOn: string;
  today: string;
  postOpDayToday: number;
  complianceRate: number | null;
  compliance14: number | null;
  compliance90: number | null;
  compliance365: number | null;
  due: number;
  completed: number;
  status: string;
  milestones: Partial<Record<MilestoneType, number>>;
  milestonesNa: string[];
  latestPain: number | null;
  painAt3mo: number | null;
  promisBaseline: number | null;
  promisLatest: number | null;
  satisfactionSurgeon: number | null;
  satisfactionFacility: number | null;
  stepsEarly: number | null;
  stepsLater: number | null;
  checkinCounts: { due14: number; done14: number; due90: number; done90: number; due365: number; done365: number };
}

function normName(v: string | null, fallback: string): string {
  const t = (v ?? "").trim().replace(/\s+/g, " ");
  if (!t) return fallback;
  // Case insensitive grouping, displayed in title case.
  return t.toLowerCase().replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export async function loadCaseData(q: Queryable, f: ReportFilters): Promise<CaseData[]> {
  const params: unknown[] = [];
  const where: string[] = ["p.withdrawn_at IS NULL", "k.verification <> 'non_concordant'"];
  if (f.employerId) {
    params.push(f.employerId);
    where.push(`p.employer_id = $${params.length}`, "p.consent_employer_aggregate");
  }
  if (f.verifiedOnly) where.push("k.verification = 'verified'");
  if (!f.includeSynthetic) where.push("p.is_synthetic = false");

  const cases = await many<{
    id: string; is_synthetic: boolean; verification: string; employer_id: string | null; timezone: string;
    procedure: string; region: string; extent: string; technique: string; approach: string; level_count: number | null;
    surgeon_name: string | null; surgeon_npi: string | null; facility: string | null; hardware: string | null;
    surgery_date: string; enrolled_on: string; milestones_na: string[];
  }>(
    q,
    `SELECT k.*, p.is_synthetic, p.employer_id, p.timezone FROM cases k JOIN patients p ON p.id = k.patient_id WHERE ${where.join(" AND ")}`,
    params,
  );
  if (cases.length === 0) return [];
  const ids = cases.map((c) => c.id);
  const checkins = await many<{
    case_id: string; key: string; kind: CheckinKind; scheduled_date: string; post_op_day: number; completed_at: Date | null;
    answers: CheckinAnswers | null; promis_raw: number | null;
  }>(q, "SELECT case_id, key, kind, scheduled_date, post_op_day, completed_at, answers, promis_raw FROM checkins WHERE case_id = ANY($1) ORDER BY scheduled_date", [ids]);
  const milestones = await many<{ case_id: string; type: MilestoneType; post_op_day: number }>(q, "SELECT case_id, type, post_op_day FROM milestones WHERE case_id = ANY($1)", [ids]);
  const activity = await many<{ case_id: string; day: string; steps: number }>(
    q,
    "SELECT case_id, day, max(steps)::int AS steps FROM activity WHERE case_id = ANY($1) GROUP BY case_id, day",
    [ids],
  );

  const byCase = <T extends { case_id: string }>(rows: T[]) => {
    const m = new Map<string, T[]>();
    for (const r of rows) (m.get(r.case_id) ?? m.set(r.case_id, []).get(r.case_id)!).push(r);
    return m;
  };
  const ck = byCase(checkins);
  const ms = byCase(milestones);
  const act = byCase(activity);

  return cases.map((c) => {
    const today = todayIn(c.timezone);
    const rows = ck.get(c.id) ?? [];
    const records = rows.map((r) => ({ kind: r.kind, date: r.scheduled_date, completedAt: r.completed_at?.toISOString() ?? null, postOpDay: r.post_op_day }));
    const all = summarizeCompliance(records, today);
    const w14 = complianceWithin(records, 14, today);
    const w90 = complianceWithin(records, 91, today);
    const w365 = complianceWithin(records, 400, today);
    const done = rows.filter((r) => r.completed_at && r.answers);
    const painRows = done.filter((r) => r.answers!.pain !== null);
    const sat = done.filter((r) => r.answers!.satisfaction_surgeon !== null || r.answers!.satisfaction_facility !== null).at(-1);
    const promisRows = done.filter((r) => r.promis_raw !== null);
    const baseline = promisRows.find((r) => r.key === "enroll");
    const latestPromis = promisRows.at(-1);
    const surgeryMs = Date.parse(`${c.surgery_date}T00:00:00Z`);
    const stepsFor = (lo: number, hi: number) =>
      median(
        (act.get(c.id) ?? [])
          .filter((a) => {
            const d = Math.round((Date.parse(`${a.day}T00:00:00Z`) - surgeryMs) / 86_400_000);
            return d >= lo && d <= hi;
          })
          .map((a) => a.steps),
      );
    return {
      caseId: c.id,
      synthetic: c.is_synthetic,
      verification: c.verification,
      employerId: c.employer_id,
      procedure: c.procedure,
      region: c.region,
      extent: c.extent,
      technique: c.technique,
      approach: c.approach,
      levelCount: c.level_count,
      surgeon: c.surgeon_npi ? `NPI ${c.surgeon_npi}` : normName(c.surgeon_name, "Not recorded"),
      facility: normName(c.facility, "Not recorded"),
      hardware: normName(c.hardware, "No hardware or not recorded"),
      surgeryDate: c.surgery_date,
      enrolledOn: c.enrolled_on,
      today,
      postOpDayToday: Math.round((Date.parse(`${today}T00:00:00Z`) - surgeryMs) / 86_400_000),
      complianceRate: all.rate,
      compliance14: w14.rate,
      compliance90: w90.rate,
      compliance365: w365.rate,
      due: all.due,
      completed: all.completed,
      status: all.status,
      milestones: Object.fromEntries((ms.get(c.id) ?? []).map((m) => [m.type, m.post_op_day])),
      milestonesNa: c.milestones_na,
      latestPain: painRows.at(-1)?.answers!.pain ?? null,
      painAt3mo: rows.find((r) => r.key === "w13" && r.answers)?.answers!.pain ?? null,
      promisBaseline: baseline?.promis_raw ?? null,
      promisLatest: latestPromis && latestPromis !== baseline ? latestPromis.promis_raw : null,
      satisfactionSurgeon: sat?.answers!.satisfaction_surgeon ?? null,
      satisfactionFacility: sat?.answers!.satisfaction_facility ?? null,
      stepsEarly: stepsFor(1, 14),
      stepsLater: stepsFor(15, 91),
      checkinCounts: { due14: w14.due, done14: w14.completed, due90: w90.due, done90: w90.completed, due365: w365.due, done365: w365.completed },
    } satisfies CaseData;
  });
}

const round = (v: number | null, digits = 1) => (v === null ? null : Math.round(v * 10 ** digits) / 10 ** digits);
const pct = (num: number, den: number) => (den === 0 ? null : round((100 * num) / den, 1));

function milestoneStats(cases: CaseData[], m: MilestoneType) {
  const eligible = cases.filter((c) => !c.milestonesNa.includes(m));
  const days = eligible.map((c) => c.milestones[m]).filter((v): v is number => v !== undefined);
  return {
    eligible: eligible.length,
    reached: days.length,
    reachedPct: pct(days.length, eligible.length),
    medianDays: round(median(days)),
    p25Days: round(quantile(days, 0.25)),
    p75Days: round(quantile(days, 0.75)),
  };
}

export function groupMetrics(cases: CaseData[]) {
  const due = cases.reduce((s, c) => s + c.due, 0);
  const completed = cases.reduce((s, c) => s + c.completed, 0);
  const promisChanges = cases.filter((c) => c.promisBaseline !== null && c.promisLatest !== null).map((c) => c.promisLatest! - c.promisBaseline!);
  const satS = cases.map((c) => c.satisfactionSurgeon).filter((v): v is number => v !== null);
  const satF = cases.map((c) => c.satisfactionFacility).filter((v): v is number => v !== null);
  return {
    n: cases.length,
    complianceRatePct: pct(completed, due),
    milestones: Object.fromEntries(MILESTONES.map((m) => [m, milestoneStats(cases, m)])) as Record<MilestoneType, ReturnType<typeof milestoneStats>>,
    medianLatestPain: round(median(cases.map((c) => c.latestPain).filter((v): v is number => v !== null))),
    medianPainAt3mo: round(median(cases.map((c) => c.painAt3mo).filter((v): v is number => v !== null))),
    promisChange: { n: promisChanges.length, median: round(median(promisChanges)) },
    satisfaction: {
      surgeon: { n: satS.length, mean: round(mean(satS)) },
      facility: { n: satF.length, mean: round(mean(satF)) },
    },
    medianStepsDays1to14: round(median(cases.map((c) => c.stepsEarly).filter((v): v is number => v !== null)), 0),
    medianStepsDays15to91: round(median(cases.map((c) => c.stepsLater).filter((v): v is number => v !== null)), 0),
  };
}

function pooled(cases: CaseData[], dueKey: "due14" | "due90" | "due365", doneKey: "done14" | "done90" | "done365") {
  const due = cases.reduce((s, c) => s + c.checkinCounts[dueKey], 0);
  const done = cases.reduce((s, c) => s + c.checkinCounts[doneKey], 0);
  return { due, completed: done, ratePct: pct(done, due) };
}

const DIMENSIONS: { key: string; title: string; get: (c: CaseData) => string }[] = [
  { key: "procedure", title: "Procedure", get: (c) => label(c.procedure) },
  { key: "region", title: "Region", get: (c) => label(c.region) },
  { key: "extent", title: "Invasiveness: total or partial", get: (c) => label(c.extent) },
  { key: "technique", title: "Invasiveness: open or minimally invasive", get: (c) => label(c.technique) },
  { key: "approach", title: "Approach", get: (c) => label(c.approach) },
  { key: "levels", title: "Number of levels", get: (c) => (c.levelCount ? `${c.levelCount} level${c.levelCount > 1 ? "s" : ""}` : "Not recorded") },
  { key: "surgeon", title: "Surgeon", get: (c) => c.surgeon },
  { key: "facility", title: "Facility", get: (c) => c.facility },
  { key: "hardware", title: "Hardware", get: (c) => c.hardware },
];

function groupBy(cases: CaseData[], get: (c: CaseData) => string) {
  const m = new Map<string, CaseData[]>();
  for (const c of cases) (m.get(get(c)) ?? m.set(get(c), []).get(get(c))!).push(c);
  return [...m.entries()].map(([value, rows]) => ({ value, ...groupMetrics(rows) })).sort((a, b) => b.n - a.n || a.value.localeCompare(b.value));
}

export function complianceBand(rate: number | null): "high" | "medium" | "low" | null {
  if (rate === null) return null;
  if (rate >= 0.8) return "high";
  if (rate >= 0.5) return "medium";
  return "low";
}

/** Internal endpoint report: answers the spec's endpoint questions with group sizes shown. */
export function buildEndpointReport(cases: CaseData[]) {
  const scored = cases.filter((c) => c.complianceRate !== null);
  const bands = (["high", "medium", "low"] as const).map((band) => ({
    band,
    label: band === "high" ? "80% or more of check ins" : band === "medium" ? "50 to 79%" : "Under 50%",
    ...groupMetrics(scored.filter((c) => complianceBand(c.complianceRate) === band)),
  }));
  const pairs = scored.filter((c) => c.milestones.pain_meds_stopped !== undefined);

  // On track: at or ahead of the procedure group's median day for stopping pain
  // medication. Descriptive only, for aggregate reporting; never shown to patients.
  const medianByProcedure = new Map<string, number | null>();
  for (const [proc, rows] of groupByRaw(cases, (c) => c.procedure)) {
    medianByProcedure.set(proc, median(rows.map((r) => r.milestones.pain_meds_stopped).filter((v): v is number => v !== undefined)));
  }
  let onTrack = 0;
  let assessed = 0;
  for (const c of cases) {
    const med = medianByProcedure.get(c.procedure);
    if (med === null || med === undefined) continue;
    const reached = c.milestones.pain_meds_stopped;
    if (reached !== undefined) {
      assessed++;
      if (reached <= med) onTrack++;
    } else if (c.postOpDayToday > med) {
      assessed++;
    }
  }

  const status = { active: 0, inactive: 0, new: 0, finished: 0 } as Record<string, number>;
  for (const c of cases) status[c.status] = (status[c.status] ?? 0) + 1;

  return {
    cohort: {
      cases: cases.length,
      verified: cases.filter((c) => c.verification === "verified").length,
      unverified: cases.filter((c) => c.verification === "unverified").length,
      synthetic: cases.filter((c) => c.synthetic).length,
    },
    overall: groupMetrics(cases),
    compliance: {
      status,
      window14: pooled(cases, "due14", "done14"),
      window90: pooled(cases, "due90", "done90"),
      window365: pooled(cases, "due365", "done365"),
      meanPatientRatePct: round(mean(scored.map((c) => 100 * c.complianceRate!))),
    },
    complianceVsOutcome: {
      bands,
      spearmanRateVsDaysToStopPainMeds: { n: pairs.length, rho: round(spearman(pairs.map((c) => c.complianceRate!), pairs.map((c) => c.milestones.pain_meds_stopped!)), 2) },
      caveat: "Patients who log less also report fewer milestones, so medians use only patients who reached each milestone. Compare reached percentages alongside medians.",
    },
    onTrack: { assessed, onTrack, onTrackPct: pct(onTrack, assessed), definition: "Stopped prescription pain medication on or before the median day for the same procedure." },
    dimensions: DIMENSIONS.map((d) => ({ key: d.key, title: d.title, groups: groupBy(cases, d.get) })),
  };
}

function groupByRaw(cases: CaseData[], get: (c: CaseData) => string) {
  const m = new Map<string, CaseData[]>();
  for (const c of cases) (m.get(get(c)) ?? m.set(get(c), []).get(get(c))!).push(c);
  return m;
}

/**
 * Employer dashboard. Aggregate and de-identified only; any group smaller than
 * MIN_EMPLOYER_GROUP is withheld, and so is the whole dashboard if the cohort is.
 */
export function buildEmployerDashboard(cases: CaseData[]) {
  const n = cases.length;
  if (n < MIN_EMPLOYER_GROUP) {
    return { suppressed: true as const, minGroup: MIN_EMPLOYER_GROUP, message: `Results appear once at least ${MIN_EMPLOYER_GROUP} members are enrolled.` };
  }
  const cell = (count: number) => (count >= MIN_EMPLOYER_GROUP ? count : null);
  const byMonth = [...groupByRaw(cases, (c) => c.enrolledOn.slice(0, 7))].sort(([a], [b]) => a.localeCompare(b)).map(([month, rows]) => ({ month, enrolled: cell(rows.length) }));
  const byProcedure = [...groupByRaw(cases, (c) => label(c.procedure))].map(([procedure, rows]) => ({ procedure, enrolled: cell(rows.length) }));

  const milestoneGroups = (get: (c: CaseData) => string) =>
    [...groupByRaw(cases, get)]
      .map(([value, rows]) => {
        if (rows.length < MIN_EMPLOYER_GROUP) return { value, n: null, suppressed: true };
        return {
          value,
          n: rows.length,
          suppressed: false,
          medianDaysToStopPainMeds: milestoneStats(rows, "pain_meds_stopped").medianDays,
          medianDaysToIndependentActivity: milestoneStats(rows, "independent_adl").medianDays,
          medianDaysToReturnToWork: milestoneStats(rows, "return_to_work").medianDays,
        };
      })
      .sort((a, b) => (b.n ?? 0) - (a.n ?? 0));

  return {
    suppressed: false as const,
    minGroup: MIN_EMPLOYER_GROUP,
    enrollment: { total: n, byMonth, byProcedure },
    compliance: {
      window14: pooled(cases, "due14", "done14"),
      window90: pooled(cases, "due90", "done90"),
      window365: pooled(cases, "due365", "done365"),
    },
    recovery: {
      overall: {
        medianDaysToStopPainMeds: milestoneStats(cases, "pain_meds_stopped").medianDays,
        medianDaysToIndependentActivity: milestoneStats(cases, "independent_adl").medianDays,
        medianDaysToReturnToWork: milestoneStats(cases, "return_to_work").medianDays,
      },
      byProcedure: milestoneGroups((c) => label(c.procedure)),
      byRegion: milestoneGroups((c) => label(c.region)),
      byInvasiveness: milestoneGroups((c) => `${label(c.extent)}, ${label(c.technique).toLowerCase()}`),
    },
  };
}

/** De-identified case level rows for analysis (admin only). No names, phones or free text identifiers beyond surgeon, facility and hardware. */
export function toCsv(cases: CaseData[]): string {
  const cols: [string, (c: CaseData) => unknown][] = [
    ["case_ref", (c) => c.caseId.slice(0, 8)],
    ["synthetic", (c) => c.synthetic],
    ["verification", (c) => c.verification],
    ["procedure", (c) => c.procedure],
    ["region", (c) => c.region],
    ["extent", (c) => c.extent],
    ["technique", (c) => c.technique],
    ["approach", (c) => c.approach],
    ["levels", (c) => c.levelCount],
    ["surgeon", (c) => c.surgeon],
    ["facility", (c) => c.facility],
    ["hardware", (c) => c.hardware],
    ["post_op_day_today", (c) => c.postOpDayToday],
    ["checkins_due", (c) => c.due],
    ["checkins_completed", (c) => c.completed],
    ["compliance_rate", (c) => round(c.complianceRate, 3)],
    ["status", (c) => c.status],
    ...MILESTONES.map((m) => [`day_${m}`, (c: CaseData) => (c.milestonesNa.includes(m) ? "na" : c.milestones[m])] as [string, (c: CaseData) => unknown]),
    ["latest_pain", (c) => c.latestPain],
    ["pain_3mo", (c) => c.painAt3mo],
    ["promis_raw_baseline", (c) => c.promisBaseline],
    ["promis_raw_latest", (c) => c.promisLatest],
    ["satisfaction_surgeon", (c) => c.satisfactionSurgeon],
    ["satisfaction_facility", (c) => c.satisfactionFacility],
    ["median_steps_d1_14", (c) => c.stepsEarly],
    ["median_steps_d15_91", (c) => c.stepsLater],
  ];
  const esc = (v: unknown) => {
    if (v === null || v === undefined) return "";
    const s = String(v);
    // Neutralize spreadsheet formulas and quote when needed.
    const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
    return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return [cols.map(([h]) => h).join(","), ...cases.map((c) => cols.map(([, f]) => esc(f(c))).join(","))].join("\n") + "\n";
}
