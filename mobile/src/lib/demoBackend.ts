/**
 * Preview mode: a stand in for the Project X server that runs inside the
 * browser and keeps one sample patient in localStorage. It is used only by the
 * shareable preview build (EXPO_PUBLIC_DEMO=1), so reviewers can try the app
 * with no server, accounts or keys. It reuses the same shared schedule,
 * question and compliance logic as the real server.
 */
import {
  addDays,
  buildCaseSchedule,
  buildQuestions,
  checkinState,
  closesOn,
  compareDays,
  daysBetween,
  emptyAnswers,
  MILESTONE_LABELS,
  MILESTONES,
  missingAnswers,
  parseResponses,
  promisRawScore,
  summarizeCompliance,
  todayIn,
  type CheckinAnswers,
  type CheckinKind,
  type MilestoneType,
} from "@projectx/shared";

const KEY = "px_demo_state_v1";

interface DemoCheckin {
  id: string;
  key: string;
  kind: CheckinKind;
  label: string;
  date: string;
  postOpDay: number;
  promis: boolean;
  satisfaction: boolean;
  completedAt: string | null;
  answers: CheckinAnswers | null;
  promisRaw: number | null;
}

interface DemoState {
  patient: {
    firstName: string;
    phone: string | null;
    timezone: string;
    reminderTime: string;
    channel: "app" | "phone";
    consentVoice: boolean;
    consentPracticeShare: boolean;
    employer: string | null;
    practice: string | null;
  };
  case: Record<string, unknown> & { surgery_date: string; enrolled_on: string; milestones_na: string[] };
  checkins: DemoCheckin[];
  milestones: Partial<Record<MilestoneType, { achievedOn: string; postOpDay: number }>>;
  steps: Record<string, number>;
}

export class DemoError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

const load = (): DemoState | null => {
  const raw = globalThis.localStorage?.getItem(KEY);
  return raw ? (JSON.parse(raw) as DemoState) : null;
};
const save = (s: DemoState) => globalThis.localStorage?.setItem(KEY, JSON.stringify(s));
const today = (s: DemoState) => todayIn(s.patient.timezone);
const stateOf = (c: DemoCheckin, day: string) => checkinState({ kind: c.kind, date: c.date, completedAt: c.completedAt }, day);

function schedule(surgeryDate: string, enrolledOn: string): DemoCheckin[] {
  return buildCaseSchedule(surgeryDate, enrolledOn).map((c) => ({
    id: c.key,
    key: c.key,
    kind: c.kind,
    label: c.label,
    date: c.date,
    postOpDay: c.postOpDay,
    promis: c.promis,
    satisfaction: c.satisfaction,
    completedAt: null,
    answers: null,
    promisRaw: null,
  }));
}

function questionsFor(s: DemoState, c: DemoCheckin) {
  const achieved = new Set(Object.keys(s.milestones) as MilestoneType[]);
  const notApplicable = new Set(s.case.milestones_na.filter((m): m is MilestoneType => (MILESTONES as readonly string[]).includes(m)));
  return buildQuestions({ promis: c.promis, satisfaction: c.satisfaction, achieved, notApplicable });
}

function record(s: DemoState, c: DemoCheckin, answers: CheckinAnswers, day: string, completedAt: string): MilestoneType[] {
  c.completedAt = completedAt;
  c.answers = answers;
  c.promisRaw = promisRawScore(answers);
  const answeredOn = compareDays(day, closesOn({ kind: c.kind, date: c.date })) > 0 ? c.date : day;
  const recorded: MilestoneType[] = [];
  for (const m of MILESTONES) {
    const a = answers[m];
    if (!a) continue;
    if (a.answer === "not_applicable" && !s.case.milestones_na.includes(m)) s.case.milestones_na.push(m);
    if (a.answer !== "yes" || s.milestones[m]) continue;
    let on = addDays(answeredOn, -(a.days_ago ?? 0));
    if (compareDays(on, s.case.surgery_date) < 0) on = s.case.surgery_date;
    s.milestones[m] = { achievedOn: on, postOpDay: daysBetween(s.case.surgery_date, on) };
    recorded.push(m);
  }
  return recorded;
}

function scorecard(s: DemoState) {
  const day = today(s);
  const compliance = summarizeCompliance(
    s.checkins.map((c) => ({ kind: c.kind, date: c.date, completedAt: c.completedAt })),
    day,
  );
  let streak = 0;
  for (let i = s.checkins.length - 1; i >= 0; i--) {
    const st = stateOf(s.checkins[i]!, day);
    if (st === "upcoming" || st === "open") continue;
    if (st === "completed") streak++;
    else break;
  }
  const done = s.checkins.filter((c) => c.completedAt && c.answers);
  const next = s.checkins.find((c) => stateOf(c, day) === "upcoming");
  const steps = Object.entries(s.steps)
    .filter(([d]) => compareDays(d, addDays(day, -30)) > 0)
    .sort(([a], [b]) => compareDays(a, b))
    .map(([d, n]) => ({ day: d, steps: n }));
  return {
    today: day,
    surgeryDate: s.case.surgery_date,
    compliance: {
      completed: compliance.completed,
      due: compliance.due,
      rate: compliance.rate,
      openNow: compliance.openNow,
      streak,
      totalScheduled: s.checkins.length,
    },
    milestones: MILESTONES.map((type) => ({
      type,
      label: MILESTONE_LABELS[type],
      achieved: Boolean(s.milestones[type]),
      notApplicable: s.case.milestones_na.includes(type),
      achievedOn: s.milestones[type]?.achievedOn ?? null,
      postOpDay: s.milestones[type]?.postOpDay ?? null,
    })),
    pain: done.filter((c) => c.answers!.pain !== null).map((c) => ({ date: c.date, postOpDay: c.postOpDay, value: c.answers!.pain as number })),
    promis: done.filter((c) => c.promisRaw !== null).map((c) => ({ date: c.date, label: c.label, raw: c.promisRaw as number })),
    steps,
    next: next ? { date: next.date, label: next.label } : null,
  };
}

const KNOWN_PRACTICES: Record<string, string> = { "demo-practice": "Demo Spine Practice" };
const KNOWN_EMPLOYERS: Record<string, string> = { "demo-employer": "Demo Employer" };

interface EnrollBody {
  firstName: string;
  phone?: string | null;
  timezone: string;
  reminderTime?: string;
  channel: "app" | "phone";
  employerCode?: string | null;
  practiceCode?: string | null;
  consent: { agreed: boolean; voice: boolean; practiceShare: boolean; employerAggregate: boolean };
  case: Record<string, unknown> & { surgeryDate: string; procedure: string; region: string };
}

function enroll(b: EnrollBody): DemoState {
  if (!b.firstName?.trim()) throw new DemoError(400, "Please enter your first name.");
  if (!b.consent?.agreed) throw new DemoError(400, "Please read and agree to continue.");
  const day = todayIn(b.timezone);
  if (compareDays(b.case.surgeryDate, addDays(day, -365)) < 0)
    throw new DemoError(400, "Tracking covers the 12 months after surgery, so the surgery date must be within the last year.");
  if (compareDays(b.case.surgeryDate, addDays(day, 30)) > 0) throw new DemoError(400, "Please enroll within 30 days of your surgery date.");
  const practiceCode = b.practiceCode?.trim().toLowerCase() || null;
  const employerCode = b.employerCode?.trim().toLowerCase() || null;
  if (practiceCode && !KNOWN_PRACTICES[practiceCode]) throw new DemoError(400, "We could not find that practice code. In this preview, use demo-practice or leave it blank.");
  if (employerCode && !KNOWN_EMPLOYERS[employerCode]) throw new DemoError(400, "We could not find that employer code. In this preview, use demo-employer or leave it blank.");
  const k = b.case;
  return {
    patient: {
      firstName: b.firstName.trim(),
      phone: b.phone ?? null,
      timezone: b.timezone,
      reminderTime: b.reminderTime ?? "10:00",
      channel: b.channel,
      consentVoice: b.consent.voice,
      consentPracticeShare: b.consent.practiceShare && !!practiceCode,
      employer: employerCode ? KNOWN_EMPLOYERS[employerCode]! : null,
      practice: practiceCode ? KNOWN_PRACTICES[practiceCode]! : null,
    },
    case: {
      procedure: k.procedure,
      region: k.region,
      surgery_date: k.surgeryDate,
      surgeon_name: (k.surgeonName as string) || null,
      facility: (k.facility as string) || null,
      enrolled_on: day,
      milestones_na: [],
    },
    checkins: schedule(k.surgeryDate, day),
    milestones: {},
    steps: {},
  };
}

/**
 * A sample patient three weeks after a lumbar fusion, with a realistic run of
 * past check ins, so reviewers can see the scorecard with history right away.
 */
export function createSamplePatient(): string {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "America/Chicago";
  const day = todayIn(tz);
  const surgery = addDays(day, -21);
  const s: DemoState = {
    patient: {
      firstName: "Alex",
      phone: null,
      timezone: tz,
      reminderTime: "10:00",
      channel: "app",
      consentVoice: true,
      consentPracticeShare: true,
      employer: "Demo Employer",
      practice: "Demo Spine Practice",
    },
    case: { procedure: "fusion", region: "lumbar", surgery_date: surgery, surgeon_name: "Dr. Rivera", facility: "Lakeside Hospital", enrolled_on: addDays(surgery, 1), milestones_na: [] },
    checkins: schedule(surgery, addDays(surgery, 1)),
    milestones: {},
    steps: {},
  };
  const pains = [8, 8, 7, 7, 7, 6, 6, 5, 6, 5, 5, 4, 4, 4, 3, 3];
  const skipped = new Set(["d6", "d11"]);
  let n = 0;
  for (const c of s.checkins) {
    if (compareDays(c.date, day) >= 0) break;
    if (skipped.has(c.key)) continue;
    const pod = c.postOpDay;
    const a: CheckinAnswers = {
      ...emptyAnswers(),
      pain: pains[Math.min(n++, pains.length - 1)]!,
    };
    for (const m of MILESTONES) a[m] = { answer: "no", days_ago: null };
    if (pod >= 9) a.pain_meds_stopped = { answer: "yes", days_ago: 0 };
    if (pod >= 14) a.independent_adl = { answer: "yes", days_ago: 1 };
    a.return_to_work = { answer: "not_applicable", days_ago: null };
    if (c.promis) {
      a.promis_chores = 2;
      a.promis_stairs = 2;
      a.promis_walk15 = 3;
      a.promis_errands = 2;
    }
    const qs = questionsFor(s, c);
    const asked = new Set(qs.map((q) => q.id));
    for (const m of MILESTONES) if (!asked.has(m)) a[m] = null;
    record(s, c, a, c.date, `${c.date}T15:30:00Z`);
  }
  for (let i = 20; i >= 1; i--) s.steps[addDays(day, -i)] = Math.round(900 + (20 - i) * 260 + ((i * 37) % 400));
  save(s);
  return "demo-token";
}

export async function demoRequest(method: string, path: string, body: unknown): Promise<unknown> {
  await new Promise((r) => setTimeout(r, 150));
  if (path === "/api/meta") return { features: { transcription: false, claudeExtraction: false, phoneCalls: false } };
  if (path === "/api/patient/enroll") {
    save(enroll(body as EnrollBody));
    return { token: "demo-token" };
  }
  const s = load();
  if (!s) throw new DemoError(401, "Please sign up first.");
  const day = today(s);
  const p = path.replace("/api/patient", "");

  if (p === "/me" && method === "DELETE") {
    globalThis.localStorage?.removeItem(KEY);
    return { deleted: true };
  }
  if (p === "/me")
    return {
      patient: { ...s.patient, practice: s.patient.consentPracticeShare ? s.patient.practice : null },
      case: s.case,
      today: day,
    };
  if (p === "/schedule")
    return { today: day, checkins: s.checkins.map((c) => ({ id: c.id, label: c.label, kind: c.kind, date: c.date, postOpDay: c.postOpDay, state: stateOf(c, day) })) };
  if (p === "/checkins/current") {
    const current = s.checkins.find((c) => !c.completedAt && compareDays(c.date, day) <= 0 && stateOf(c, day) === "open");
    if (!current) {
      const next = s.checkins.find((c) => !c.completedAt && compareDays(c.date, day) > 0);
      return { checkin: null, next: next ? { date: next.date, label: next.label } : null };
    }
    return {
      checkin: { id: current.id, label: current.label, kind: current.kind, date: current.date, postOpDay: current.postOpDay },
      questions: questionsFor(s, current),
    };
  }
  const m = p.match(/^\/checkins\/([^/]+)\/(transcribe|interpret|complete)$/);
  if (m) {
    const c = s.checkins.find((x) => x.id === m[1]);
    if (!c) throw new DemoError(404, "Check in not found.");
    if (m[2] === "transcribe") throw new DemoError(503, "Voice answers need the live server. In this preview, please tap or type your answers.");
    const qs = questionsFor(s, c);
    const b = body as { responses: { questionId: string; text: string }[]; answers?: CheckinAnswers };
    if (m[2] === "interpret") {
      const answers = parseResponses(qs, b.responses);
      return { answers, method: "rules", missing: missingAnswers(qs, answers) };
    }
    if (stateOf(c, day) !== "open") throw new DemoError(409, "This check in is not open.");
    const missing = missingAnswers(qs, b.answers!);
    if (missing.length) throw new DemoError(400, `Please answer every question before saving (${missing.join(", ")}).`);
    const recorded = record(s, c, b.answers!, day, new Date().toISOString());
    save(s);
    return { milestonesRecorded: recorded, scorecard: scorecard(s) };
  }
  if (p === "/scorecard") return scorecard(s);
  if (p === "/activity") {
    const days = (body as { days: { date: string; steps: number }[] }).days;
    for (const d of days) s.steps[d.date] = d.steps;
    save(s);
    return { saved: days.length };
  }
  if (p === "/settings") {
    const b = body as Partial<DemoState["patient"]>;
    const channel = b.channel ?? s.patient.channel;
    const phone = b.phone === undefined ? s.patient.phone : b.phone;
    if (channel === "phone" && !phone) throw new DemoError(400, "A phone number is needed for phone check ins.");
    if (channel === "phone" && !s.patient.consentVoice) throw new DemoError(400, "Phone check ins need voice consent.");
    Object.assign(s.patient, { ...b, channel, phone });
    save(s);
    return { ok: true };
  }
  if (p === "/consent") {
    const b = body as { voice?: boolean; practiceShare?: boolean };
    if (b.voice !== undefined) s.patient.consentVoice = b.voice;
    if (b.practiceShare !== undefined) s.patient.consentPracticeShare = b.practiceShare;
    save(s);
    return { ok: true };
  }
  throw new DemoError(404, "Not available in the preview.");
}
