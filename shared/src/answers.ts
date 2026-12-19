import { z } from "zod";
import { MILESTONES, PROMIS_PF_4A, type MilestoneType, type PromisItemId, type Question } from "./questions.js";

/** Structured answers for one check in. Every field is nullable: not asked or not answered. */
export const MilestoneAnswerSchema = z.object({
  answer: z.enum(["yes", "no", "not_applicable", "unclear"]),
  /** How many days before the check in the milestone happened, if the patient said. 0 means today. */
  days_ago: z.number().int().min(0).max(400).nullable(),
});
export type MilestoneAnswer = z.infer<typeof MilestoneAnswerSchema>;

const scale = z.number().int().min(0).max(10).nullable();
const promis = z.number().int().min(1).max(5).nullable();

export const CheckinAnswersSchema = z.object({
  pain: scale,
  pain_meds_stopped: MilestoneAnswerSchema.nullable(),
  independent_adl: MilestoneAnswerSchema.nullable(),
  return_to_work: MilestoneAnswerSchema.nullable(),
  return_to_driving: MilestoneAnswerSchema.nullable(),
  promis_chores: promis,
  promis_stairs: promis,
  promis_walk15: promis,
  promis_errands: promis,
  satisfaction_surgeon: scale,
  satisfaction_facility: scale,
});
export type CheckinAnswers = z.infer<typeof CheckinAnswersSchema>;

export function emptyAnswers(): CheckinAnswers {
  return {
    pain: null,
    pain_meds_stopped: null,
    independent_adl: null,
    return_to_work: null,
    return_to_driving: null,
    promis_chores: null,
    promis_stairs: null,
    promis_walk15: null,
    promis_errands: null,
    satisfaction_surgeon: null,
    satisfaction_facility: null,
  };
}

/** One question with what the patient said or typed. */
export interface QuestionResponse {
  questionId: string;
  text: string;
}

/** PROMIS raw score (4 to 20), or null unless all four items were answered. */
export function promisRawScore(a: CheckinAnswers): number | null {
  const items = [a.promis_chores, a.promis_stairs, a.promis_walk15, a.promis_errands];
  if (items.some((v) => v === null)) return null;
  return items.reduce<number>((s, v) => s + (v ?? 0), 0);
}

/** Which required answers are still missing, given the questions that were asked. */
export function missingAnswers(questions: Question[], a: CheckinAnswers): string[] {
  const missing: string[] = [];
  for (const q of questions) {
    const v = a[q.id as keyof CheckinAnswers];
    if (v === null || v === undefined) missing.push(q.id);
    else if (typeof v === "object" && v.answer === "unclear") missing.push(q.id);
  }
  return missing;
}

// ---------------------------------------------------------------------------
// Rule based parser. Used when no Claude API key is configured, in tests, and
// as a cross check. It parses one answer per question, which is how both the
// app and the phone channel collect them.
// ---------------------------------------------------------------------------

const NUMBER_WORDS: Record<string, number> = {
  zero: 0, none: 0, no: 0, nothing: 0, one: 1, two: 2, three: 3, four: 4, five: 5,
  six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13,
  fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, a: 1, an: 1, couple: 2, few: 3,
};

function normalize(text: string): string {
  return text.toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9.\s/-]/g, " ").replace(/\s+/g, " ").trim();
}

function words(text: string): string[] {
  return normalize(text).split(" ").filter(Boolean);
}

/** Parses a 0 to 10 score from speech or text: "seven", "about a 6", "6/10", "6 out of 10". */
export function parseScale(text: string): number | null {
  const t = normalize(text);
  const slash = t.match(/\b(10|[0-9])\s*(?:\/|out of)\s*10\b/);
  if (slash) return Number(slash[1]);
  const digit = t.match(/\b(10|[0-9])(?:\.\d+)?\b/);
  if (digit) return Math.round(Number(digit[0]));
  for (const w of words(t)) {
    if (w in NUMBER_WORDS && !["a", "an", "couple", "few", "no"].includes(w)) {
      const n = NUMBER_WORDS[w]!;
      if (n <= 10) return n;
    }
  }
  if (/\bno pain\b|\bnone\b|\bnothing\b/.test(t)) return 0;
  return null;
}

const YES = /\b(yes|yeah|yep|yup|i have|i did|i am|im back|i can|sure|correct|definitely|already|stopped|done)\b/;
const NO = /\b(no|nope|not yet|not really|still|havent|have not|cant|cannot|cant yet|negative|not)\b/;
const NA = /\b(not applicable|n\/a|na|dont work|do not work|retired|unemployed|not working outside|stay at home|homemaker|student)\b/;

/** Parses "N days ago" style timing: "3 days ago", "yesterday", "last week", "two weeks ago", "today". */
export function parseDaysAgo(text: string): number | null {
  const t = normalize(text);
  if (/\btoday\b|\bthis morning\b/.test(t)) return 0;
  if (/\byesterday\b/.test(t)) return 1;
  if (/\bday before yesterday\b/.test(t)) return 2;
  if (/\blast week\b|\ba week ago\b/.test(t)) return 7;
  const m = t.match(/\b(\d+|[a-z]+)\s+(day|days|week|weeks|month|months)\b(?:\s+ago)?/);
  if (m) {
    const raw = m[1]!;
    const n = /^\d+$/.test(raw) ? Number(raw) : NUMBER_WORDS[raw];
    if (n === undefined) return null;
    const unit = m[2]!;
    if (unit.startsWith("day")) return n;
    if (unit.startsWith("week")) return n * 7;
    return n * 30;
  }
  return null;
}

export function parseMilestone(text: string, allowNotApplicable: boolean, milestone?: MilestoneType): {
  answer: "yes" | "no" | "not_applicable" | "unclear";
  days_ago: number | null;
} {
  const t = normalize(text);
  if (!t) return { answer: "unclear", days_ago: null };
  if (allowNotApplicable && NA.test(t)) return { answer: "not_applicable", days_ago: null };
  // "Still taking them" for pain meds means not stopped, so "no".
  if (milestone === "pain_meds_stopped" && /\bstill (taking|on)\b/.test(t)) return { answer: "no", days_ago: null };
  const yes = YES.test(t);
  const no = NO.test(t) && !/\bno problem\b/.test(t);
  if (yes && !no) return { answer: "yes", days_ago: parseDaysAgo(t) };
  if (no && !yes) return { answer: "no", days_ago: null };
  // Both or neither: a timing phrase alone ("since last week") implies yes.
  const daysAgo = parseDaysAgo(t);
  if (!no && daysAgo !== null) return { answer: "yes", days_ago: daysAgo };
  return { answer: "unclear", days_ago: null };
}

export function parsePromis(text: string): number | null {
  const t = normalize(text);
  if (!t) return null;
  if (/\bunable\b|\bcant\b|\bcannot\b|\bcan not\b|\bnot able\b/.test(t)) return 1;
  if (/\bmuch\b|\ba lot\b|\bvery hard\b|\breally hard\b/.test(t)) return 2;
  if (/\bsome\b|\bmoderate\b/.test(t)) return 3;
  if (/\ba little\b|\blittle\b|\bslight\b|\bbit\b|\bmostly\b/.test(t)) return 4;
  if (/\bwithout\b|\bno difficulty\b|\bno problem\b|\beasily\b|\bfine\b|\byes\b|\bno trouble\b/.test(t)) return 5;
  const n = t.match(/^\s*([1-5])\s*$/);
  if (n) return Number(n[1]);
  return null;
}

/** Converts per question responses into structured answers with the rule based parser. */
export function parseResponses(questions: Question[], responses: QuestionResponse[]): CheckinAnswers {
  const a = emptyAnswers();
  const byId = new Map(responses.map((r) => [r.questionId, r.text]));
  for (const q of questions) {
    const text = byId.get(q.id);
    if (text === undefined || !text.trim()) continue;
    if (q.type === "scale0to10") {
      (a as Record<string, unknown>)[q.id] = parseScale(text);
    } else if (q.type === "milestone" && q.milestone) {
      a[q.milestone] = parseMilestone(text, q.allowNotApplicable ?? false, q.milestone);
    } else if (q.type === "promis" && q.promisItem) {
      a[`promis_${q.promisItem}` as const] = parsePromis(text);
    }
  }
  return a;
}

export const PROMIS_KEYS = PROMIS_PF_4A.items.map((i) => `promis_${i.id}` as `promis_${PromisItemId}`);
export const MILESTONE_KEYS: readonly MilestoneType[] = MILESTONES;
