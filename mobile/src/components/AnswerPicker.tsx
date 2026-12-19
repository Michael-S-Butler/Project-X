import { View } from "react-native";
import { PROMIS_PF_4A, type CheckinAnswers, type MilestoneAnswer, type Question } from "@projectx/shared";
import { Chips, P } from "./ui";
import { space } from "../lib/theme";

/** Structured value for one question, as stored in CheckinAnswers. */
export type AnswerValue = number | MilestoneAnswer | null;

export function getAnswer(q: Question, a: CheckinAnswers): AnswerValue {
  if (q.type === "milestone" && q.milestone) return a[q.milestone];
  if (q.type === "promis" && q.promisItem) return a[`promis_${q.promisItem}` as const];
  return (a as Record<string, AnswerValue>)[q.id] ?? null;
}

export function setAnswer(q: Question, a: CheckinAnswers, v: AnswerValue): CheckinAnswers {
  const next = { ...a } as Record<string, unknown>;
  if (q.type === "milestone" && q.milestone) next[q.milestone] = v;
  else if (q.type === "promis" && q.promisItem) next[`promis_${q.promisItem}`] = v;
  else next[q.id] = v;
  return next as CheckinAnswers;
}

export function isAnswered(q: Question, a: CheckinAnswers): boolean {
  const v = getAnswer(q, a);
  if (v === null || v === undefined) return false;
  if (typeof v === "object") return v.answer !== "unclear";
  return true;
}

const TIMING: { value: number; label: string }[] = [
  { value: 0, label: "Today" },
  { value: 1, label: "Yesterday" },
  { value: 2, label: "2 days ago" },
  { value: 3, label: "3 days ago" },
  { value: 7, label: "About a week ago" },
  { value: 14, label: "About 2 weeks ago" },
  { value: 30, label: "About a month ago" },
];

/** Plain words for an answer, used on the confirmation screen and as typed response text. */
export function describe(q: Question, v: AnswerValue): string {
  if (v === null || v === undefined) return "Not answered";
  if (q.type === "scale0to10" && typeof v === "number") return `${v} out of 10`;
  if (q.type === "promis" && typeof v === "number") return PROMIS_PF_4A.options.find((o) => o.value === v)?.label ?? String(v);
  if (typeof v === "object") {
    if (v.answer === "unclear") return "Not clear, please choose";
    if (v.answer === "no") return "Not yet";
    if (v.answer === "not_applicable") return "Does not apply";
    const when = v.days_ago === null ? "" : `, ${TIMING.find((t) => t.value === v.days_ago)?.label.toLowerCase() ?? `${v.days_ago} days ago`}`;
    return `Yes${when}`;
  }
  return String(v);
}

/** Canonical text for a tapped answer, so typed and spoken answers are stored the same way. */
export function asResponseText(q: Question, v: AnswerValue): string {
  if (v === null) return "";
  if (typeof v === "number") return q.type === "promis" ? describe(q, v).toLowerCase() : String(v);
  if (v.answer === "yes") return v.days_ago === null ? "yes" : `yes, ${v.days_ago === 0 ? "today" : v.days_ago === 1 ? "yesterday" : `${v.days_ago} days ago`}`;
  if (v.answer === "no") return "no, not yet";
  if (v.answer === "not_applicable") return "not applicable";
  return "";
}

export function AnswerPicker({ question, value, onChange }: { question: Question; value: AnswerValue; onChange: (v: AnswerValue) => void }) {
  if (question.type === "scale0to10") {
    return (
      <Chips
        label={question.prompt}
        options={Array.from({ length: 11 }, (_, i) => ({ value: i, label: String(i) }))}
        value={typeof value === "number" ? value : null}
        onChange={(v) => onChange(v)}
        columns={6}
      />
    );
  }
  if (question.type === "promis") {
    return (
      <Chips
        label={question.prompt}
        options={PROMIS_PF_4A.options.map((o) => ({ value: o.value, label: o.label }))}
        value={typeof value === "number" ? value : null}
        onChange={(v) => onChange(v)}
        columns={1}
      />
    );
  }
  const m = value && typeof value === "object" ? value : null;
  const base = [
    { value: "yes" as const, label: "Yes" },
    { value: "no" as const, label: "Not yet" },
    ...(question.allowNotApplicable ? [{ value: "not_applicable" as const, label: "Does not apply" }] : []),
  ];
  return (
    <View style={{ gap: space.m }}>
      <Chips
        label={question.prompt}
        options={base}
        value={m && m.answer !== "unclear" ? m.answer : null}
        onChange={(answer) => onChange({ answer, days_ago: answer === "yes" ? (m?.answer === "yes" ? m.days_ago : null) : null })}
        columns={base.length}
      />
      {m?.answer === "yes" ? (
        <>
          <P muted>About when? (optional)</P>
          <Chips label="When" options={TIMING} value={m.days_ago} onChange={(d) => onChange({ answer: "yes", days_ago: d })} columns={2} />
        </>
      ) : null}
    </View>
  );
}
