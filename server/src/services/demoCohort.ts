import {
  addDays,
  buildQuestions,
  CONSENT_VERSION,
  emptyAnswers,
  levelCount,
  SPINE_LEVELS,
  type CheckinAnswers,
  type MilestoneType,
} from "@projectx/shared";
import { many, one, tx, type Db } from "../db.js";
import { randomToken, sha256 } from "../lib/crypto.js";
import { completeCheckin, scheduleCheckins, type CaseRow, type CheckinRow } from "./checkins.js";

/**
 * Synthetic demo cohort. Every row is flagged is_synthetic and every name says
 * Demo, so nothing here can be mistaken for a real patient, surgeon or
 * facility. It exists to exercise the report pipeline end to end before test
 * users have produced enough data. Recovery times are drawn independently of
 * compliance on purpose: the demo must not manufacture the effect the MVP is
 * meant to measure.
 */

function prng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rand: () => number, items: readonly (readonly [T, number])[]): T {
  const total = items.reduce((s, [, w]) => s + w, 0);
  let r = rand() * total;
  for (const [v, w] of items) {
    r -= w;
    if (r <= 0) return v;
  }
  return items[items.length - 1]![0];
}

const BASE_DAYS_TO_STOP_MEDS: Record<string, number> = {
  discectomy: 7, decompression: 10, laminectomy: 13, disc_replacement: 12, fusion: 24, other: 15,
};

export interface DemoOptions {
  count: number;
  employerId: string | null;
  practiceId: string | null;
  today: string;
  seed?: number;
}

export async function seedDemoCohort(db: Db, opts: DemoOptions): Promise<number> {
  const rand = prng(opts.seed ?? 42);
  let created = 0;
  for (let i = 0; i < opts.count; i++) {
    const procedure = pick(rand, [["fusion", 35], ["discectomy", 20], ["decompression", 15], ["laminectomy", 15], ["disc_replacement", 10], ["other", 5]] as const);
    const region = procedure === "disc_replacement" ? pick(rand, [["cervical", 75], ["lumbar", 25]] as const) : pick(rand, [["lumbar", 72], ["cervical", 24], ["thoracic", 4]] as const);
    const technique = pick(rand, [["minimally_invasive", 45], ["open", 50], ["unknown", 5]] as const);
    const extent = pick(rand, [["partial", 55], ["total", 35], ["unknown", 10]] as const);
    const approach = region === "cervical" ? pick(rand, [["anterior", 80], ["posterior", 20]] as const) : pick(rand, [["posterior", 70], ["lateral", 18], ["anterior", 12]] as const);
    const levels = procedure === "fusion" ? pick(rand, [[1, 55], [2, 35], [3, 10]] as const) : 1;
    const top = region === "cervical" ? pick(rand, [["C4", 30], ["C5", 45], ["C6", 25]] as const) : region === "thoracic" ? "T11" : pick(rand, [["L3", 20], ["L4", 55], ["L5", 25]] as const);
    const topIdx = SPINE_LEVELS.indexOf(top as (typeof SPINE_LEVELS)[number]);
    const bottom = SPINE_LEVELS[Math.min(topIdx + levels, SPINE_LEVELS.length - 1)]!;
    const surgeon = pick(rand, [["Demo Surgeon A", 25], ["Demo Surgeon B", 20], ["Demo Surgeon C", 20], ["Demo Surgeon D", 15], ["Demo Surgeon E", 12], ["Demo Surgeon F", 8]] as const);
    const facility = pick(rand, [["Demo Facility North", 40], ["Demo Facility South", 35], ["Demo Surgery Center East", 25]] as const);
    const hardware = procedure === "fusion" ? pick(rand, [["Demo Implant System 1", 50], ["Demo Implant System 2", 35], ["Demo Implant System 3", 15]] as const) : procedure === "disc_replacement" ? "Demo Disc System" : null;

    const daysAgo = Math.floor(rand() * 220) + 2;
    const surgeryDate = addDays(opts.today, -daysAgo);
    const enrolledOn = addDays(surgeryDate, Math.floor(rand() * 4));
    const compliance = 0.25 + rand() * 0.73;
    const retired = rand() < 0.2;

    // True recovery days, independent of compliance.
    let stopMeds = BASE_DAYS_TO_STOP_MEDS[procedure]! * (technique === "minimally_invasive" ? 0.8 : 1) * (1 + 0.12 * (levels - 1));
    stopMeds = Math.max(1, Math.round(stopMeds * (0.6 + rand() * 0.9)));
    const truth: Record<MilestoneType, number | null> = {
      pain_meds_stopped: stopMeds,
      independent_adl: Math.max(2, Math.round(stopMeds * (0.6 + rand() * 0.6))),
      return_to_driving: Math.max(5, Math.round(stopMeds * (1.2 + rand() * 0.8))),
      return_to_work: retired ? null : Math.max(10, Math.round(stopMeds * (2 + rand() * 2.5))),
    };
    const startPain = 6 + Math.floor(rand() * 3);
    const floorPain = 1 + Math.floor(rand() * 3);
    const satisfaction = 6 + Math.floor(rand() * 5);

    await tx(db, async (c) => {
      const p = await one<{ id: string }>(
        c,
        `INSERT INTO patients (token_hash, first_name, timezone, channel, employer_id, practice_id, consent_version, consented_at,
           consent_voice, consent_practice_share, consent_employer_aggregate, is_synthetic)
         VALUES ($1, $2, 'America/Chicago', $3, $4, $5, $6, $7, true, $8, $9, true) RETURNING id`,
        [sha256(randomToken()), `Demo ${i + 1}`, rand() < 0.25 ? "phone" : "app", opts.employerId, opts.practiceId, CONSENT_VERSION, `${enrolledOn}T15:00:00Z`, !!opts.practiceId, !!opts.employerId],
      );
      const caseRow = (await one<CaseRow>(
        c,
        `INSERT INTO cases (patient_id, procedure, procedure_other, region, level_from, level_to, level_count, extent, technique, approach,
           surgeon_name, facility, hardware, surgery_date, enrolled_on, verification)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, 'verified') RETURNING *`,
        [p!.id, procedure, procedure === "other" ? "Demo other procedure" : null, region, top, bottom, levelCount(top, bottom), extent, technique, approach, surgeon, facility, hardware, surgeryDate, enrolledOn],
      ))!;
      await scheduleCheckins(c, caseRow);
      const checkins = await many<CheckinRow>(c, "SELECT * FROM checkins WHERE case_id = $1 AND scheduled_date < $2 ORDER BY scheduled_date", [caseRow.id, opts.today]);
      const reported = new Set<MilestoneType>();
      const na = new Set<MilestoneType>();
      for (const ck of checkins) {
        if (rand() > compliance) continue;
        const day = ck.post_op_day;
        const questions = buildQuestions({ promis: ck.promis, satisfaction: ck.satisfaction, achieved: reported, notApplicable: na });
        const a: CheckinAnswers = emptyAnswers();
        const progress = Math.min(1, Math.max(0, day) / 120);
        a.pain = Math.max(0, Math.min(10, Math.round(startPain - (startPain - floorPain) * Math.sqrt(progress) + (rand() - 0.5) * 2)));
        for (const q of questions) {
          if (q.type === "milestone" && q.milestone) {
            const t = truth[q.milestone];
            if (t === null) {
              a[q.milestone] = { answer: "not_applicable", days_ago: null };
              na.add(q.milestone);
            } else if (t <= day) {
              a[q.milestone] = { answer: "yes", days_ago: Math.max(0, day - t) };
              reported.add(q.milestone);
            } else {
              a[q.milestone] = { answer: "no", days_ago: null };
            }
          } else if (q.type === "promis" && q.promisItem) {
            const level = Math.max(1, Math.min(5, Math.round(1.8 + 3 * progress + (rand() - 0.5) * 1.4)));
            a[`promis_${q.promisItem}` as const] = level;
          }
        }
        if (ck.satisfaction) {
          a.satisfaction_surgeon = Math.min(10, satisfaction + (rand() < 0.3 ? 1 : 0));
          a.satisfaction_facility = Math.max(0, Math.min(10, satisfaction - 1 + Math.floor(rand() * 3)));
        }
        await completeCheckin(c, {
          checkin: ck,
          caseRow: { ...caseRow, milestones_na: [...na] },
          today: ck.scheduled_date,
          answers: a,
          responses: [],
          channel: "app",
          extractionMethod: "direct",
          completedAt: new Date(`${ck.scheduled_date}T${String(14 + Math.floor(rand() * 8)).padStart(2, "0")}:00:00Z`),
        });
      }
      for (let d = 1; d <= Math.min(91, daysAgo - 1); d++) {
        if (rand() > 0.85) continue;
        const steps = Math.round((600 + 6500 * Math.min(1, d / 60)) * (0.7 + rand() * 0.6));
        await c.query("INSERT INTO activity (case_id, day, steps, source) VALUES ($1, $2, $3, 'demo') ON CONFLICT DO NOTHING", [caseRow.id, addDays(surgeryDate, d), steps]);
      }
    });
    created++;
  }
  return created;
}
