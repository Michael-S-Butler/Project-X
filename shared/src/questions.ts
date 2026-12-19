/**
 * Check in questions. Every question is short enough to answer by voice.
 * Wording only records what the patient reports. Nothing here diagnoses,
 * advises or interprets (see the compliance section of the spec).
 */

export const MILESTONES = [
  "pain_meds_stopped",
  "independent_adl",
  "return_to_work",
  "return_to_driving",
] as const;
export type MilestoneType = (typeof MILESTONES)[number];

export const MILESTONE_LABELS: Record<MilestoneType, string> = {
  pain_meds_stopped: "Stopped prescription pain medication",
  independent_adl: "Managing daily activities alone",
  return_to_work: "Back at work",
  return_to_driving: "Driving again",
};

/**
 * PROMIS Physical Function Short Form 4a items. Licensing for commercial use is
 * an open question in the spec (HealthMeasures); confirm before any real pilot.
 * Raw score is stored; T score conversion uses the official HealthMeasures
 * scoring table, which must be loaded from the licensed manual, not guessed.
 */
export const PROMIS_PF_4A = {
  instrument: "PROMIS Physical Function Short Form 4a",
  items: [
    { id: "chores", text: "Are you able to do chores such as vacuuming or yard work?" },
    { id: "stairs", text: "Are you able to go up and down stairs at a normal pace?" },
    { id: "walk15", text: "Are you able to go for a walk of at least 15 minutes?" },
    { id: "errands", text: "Are you able to run errands and shop?" },
  ],
  options: [
    { value: 5, label: "Without any difficulty" },
    { value: 4, label: "With a little difficulty" },
    { value: 3, label: "With some difficulty" },
    { value: 2, label: "With much difficulty" },
    { value: 1, label: "Unable to do" },
  ],
} as const;
export type PromisItemId = (typeof PROMIS_PF_4A.items)[number]["id"];

export type QuestionType = "scale0to10" | "milestone" | "promis";

export interface Question {
  id: string;
  type: QuestionType;
  /** What the app reads aloud and shows. */
  prompt: string;
  /** Short hint shown under the prompt for typed answers. */
  hint?: string;
  milestone?: MilestoneType;
  promisItem?: PromisItemId;
  /** For milestone questions: whether "not applicable" is a valid answer. */
  allowNotApplicable?: boolean;
}

export interface QuestionContext {
  promis: boolean;
  satisfaction: boolean;
  /** Milestones already reached; those questions are not asked again. */
  achieved: ReadonlySet<MilestoneType>;
  /** Milestones the patient said do not apply (for example, does not work). */
  notApplicable: ReadonlySet<MilestoneType>;
}

const MILESTONE_PROMPTS: Record<MilestoneType, { prompt: string; allowNotApplicable?: boolean }> = {
  pain_meds_stopped: {
    prompt: "Have you stopped taking prescription pain medication? If yes, about when did you stop?",
  },
  independent_adl: {
    prompt:
      "Can you manage daily activities on your own, like dressing, bathing and getting around the house? If yes, since about when?",
  },
  return_to_work: {
    prompt: "Are you back at work? If yes, since about when? Say not applicable if you do not work.",
    allowNotApplicable: true,
  },
  return_to_driving: {
    prompt: "Are you driving again? If yes, since about when?",
  },
};

export function buildQuestions(ctx: QuestionContext): Question[] {
  const qs: Question[] = [
    {
      id: "pain",
      type: "scale0to10",
      prompt: "On a scale from 0 to 10, where 0 is no pain and 10 is the worst pain imaginable, what is your pain today?",
      hint: "0 to 10",
    },
  ];

  for (const m of MILESTONES) {
    if (ctx.achieved.has(m) || ctx.notApplicable.has(m)) continue;
    const def = MILESTONE_PROMPTS[m];
    qs.push({
      id: m,
      type: "milestone",
      milestone: m,
      prompt: def.prompt,
      hint: def.allowNotApplicable ? "Yes, no, or not applicable" : "Yes or no",
      allowNotApplicable: def.allowNotApplicable ?? false,
    });
  }

  if (ctx.promis) {
    for (const item of PROMIS_PF_4A.items) {
      qs.push({
        id: `promis_${item.id}`,
        type: "promis",
        promisItem: item.id,
        prompt: `${item.text} Without any difficulty, with a little, some, or much difficulty, or unable to do?`,
        hint: "Without any difficulty, a little, some, much difficulty, or unable",
      });
    }
  }

  if (ctx.satisfaction) {
    qs.push(
      {
        id: "satisfaction_surgeon",
        type: "scale0to10",
        prompt: "From 0 to 10, how satisfied are you with your surgeon?",
        hint: "0 to 10",
      },
      {
        id: "satisfaction_facility",
        type: "scale0to10",
        prompt: "From 0 to 10, how satisfied are you with the hospital or surgery center?",
        hint: "0 to 10",
      },
    );
  }

  return qs;
}
