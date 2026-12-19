import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import {
  CheckinAnswersSchema,
  parseResponses,
  type CheckinAnswers,
  type Question,
  type QuestionResponse,
} from "@projectx/shared";

export interface Extractor {
  extract(questions: Question[], responses: QuestionResponse[]): Promise<{ answers: CheckinAnswers; method: "claude" | "rules" }>;
}

/** Deterministic parser. Works with no API key; also the fallback when Claude fails. */
export const rulesExtractor: Extractor = {
  async extract(questions, responses) {
    return { answers: parseResponses(questions, responses), method: "rules" };
  },
};

const SYSTEM_PROMPT = `You convert a spine surgery patient's spoken or typed check in answers into structured data for an outcome tracking app.

The app records what the patient reports. It never diagnoses or gives advice, and neither do you: only transcribe the patient's answers into the fields.

Rules:
- Use only what the patient said. If an answer is missing, off topic or ambiguous, use null for scores, or "unclear" for milestone answers. Do not guess.
- Speech transcripts can contain recognition errors ("for" may mean "four", "ate" may mean "eight"). Resolve them only when the meaning is clear from the question.
- pain, satisfaction_surgeon, satisfaction_facility: whole numbers 0 to 10. Round a half point to the nearest whole number (round 6.5 to 7). A range like "5 or 6" rounds to the higher value.
- Milestones (pain_meds_stopped, independent_adl, return_to_work, return_to_driving): answer is "yes" when the patient has reached it, "no" when not yet, "not_applicable" only for return_to_work when the patient does not work (retired, not employed, homemaker, student), "unclear" otherwise. For pain_meds_stopped, still taking prescription pain medication means "no"; only over the counter medicine like Tylenol or ibuprofen still counts as stopped prescription medication, so "yes".
- days_ago: how many days before today the milestone happened, from phrases like "yesterday" (1), "three days ago" (3), "last week" (7), "a couple of weeks" (14). Use 0 for "today". Use null if the patient gave no timing, or for "no", "not_applicable" or "unclear".
- PROMIS items (promis_chores, promis_stairs, promis_walk15, promis_errands): 5 = without any difficulty, 4 = with a little difficulty, 3 = with some difficulty, 2 = with much difficulty, 1 = unable to do.
- Leave every field null whose question was not asked.`;

export function createClaudeExtractor(
  apiKey: string,
  model: string,
  fallback: Extractor = rulesExtractor,
  clientOptions: { fetch?: typeof fetch; maxRetries?: number } = {},
): Extractor {
  const client = new Anthropic({ apiKey, maxRetries: 2, timeout: 45_000, ...clientOptions });
  return {
    async extract(questions, responses) {
      const asked = new Map(responses.map((r) => [r.questionId, r.text]));
      const transcript = questions
        .map((q) => `Question (field "${q.id}"): ${q.prompt}\nPatient: ${asked.get(q.id)?.trim() || "(no answer)"}`)
        .join("\n\n");
      try {
        const response = await client.beta.messages.parse({
          model,
          max_tokens: 4000,
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
          output_config: { effort: "low", format: betaZodOutputFormat(CheckinAnswersSchema) },
          system: SYSTEM_PROMPT,
          messages: [
            {
              role: "user",
              content: `Fields asked in this check in: ${questions.map((q) => q.id).join(", ")}.\n\n<check_in>\n${transcript}\n</check_in>`,
            },
          ],
        });
        if (response.stop_reason === "refusal" || !response.parsed_output) {
          return fallback.extract(questions, responses);
        }
        // Keep only fields that were asked, so a stray value can never create data.
        const askedIds = new Set(questions.map((q) => q.id));
        const parsed = CheckinAnswersSchema.parse(response.parsed_output);
        const answers = Object.fromEntries(
          Object.entries(parsed).map(([k, v]) => [k, askedIds.has(k) ? v : null]),
        ) as CheckinAnswers;
        return { answers, method: "claude" };
      } catch (err) {
        if (err instanceof Anthropic.APIError || err instanceof Error) {
          console.warn(`Claude extraction failed, using rules: ${err.message}`);
        }
        return fallback.extract(questions, responses);
      }
    },
  };
}
