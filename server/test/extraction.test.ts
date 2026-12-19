import { describe, expect, it } from "vitest";
import { buildQuestions, emptyAnswers } from "@projectx/shared";
import { createClaudeExtractor } from "../src/services/extraction.js";

const questions = buildQuestions({ promis: false, satisfaction: false, achieved: new Set(), notApplicable: new Set() });
const responses = [
  { questionId: "pain", text: "maybe a for" },
  { questionId: "pain_meds_stopped", text: "just Tylenol now, stopped the oxy Monday" },
];

function fakeFetch(reply: (body: Record<string, unknown>) => Response, seen: Record<string, unknown>[]): typeof fetch {
  return (async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    seen.push(body);
    return reply(body);
  }) as typeof fetch;
}

function message(text: string, stop_reason = "end_turn") {
  return new Response(
    JSON.stringify({
      id: "msg_1", type: "message", role: "assistant", model: "claude-sonnet-5-5",
      content: [{ type: "text", text }], stop_reason, stop_sequence: null,
      usage: { input_tokens: 10, output_tokens: 10 },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

describe("Claude extractor", () => {
  it("sends a structured output request and drops fields that were not asked", async () => {
    const seen: Record<string, unknown>[] = [];
    const out = { ...emptyAnswers(), pain: 4, pain_meds_stopped: { answer: "yes", days_ago: 3 }, satisfaction_surgeon: 9 };
    const ex = createClaudeExtractor("sk-test", "claude-sonnet-5-5", undefined, { fetch: fakeFetch(() => message(JSON.stringify(out)), seen), maxRetries: 0 });
    const { answers, method } = await ex.extract(questions, responses);
    expect(method).toBe("claude");
    expect(answers.pain).toBe(4);
    expect(answers.pain_meds_stopped).toEqual({ answer: "yes", days_ago: 3 });
    // Satisfaction was not asked in this check in, so it is discarded.
    expect(answers.satisfaction_surgeon).toBeNull();
    const req = seen[0]!;
    expect(req.model).toBe("claude-sonnet-5-5");
    expect(req.fallbacks).toBe("default");
    expect((req.output_config as { format: { type: string } }).format.type).toBe("json_schema");
    expect(JSON.stringify(req.messages)).toContain("maybe a for");
  });

  it("falls back to the rule parser on an API error", async () => {
    const ex = createClaudeExtractor("sk-test", "claude-sonnet-5-5", undefined, {
      fetch: fakeFetch(() => new Response(JSON.stringify({ type: "error", error: { type: "overloaded_error", message: "busy" } }), { status: 529 }), []),
      maxRetries: 0,
    });
    const { method, answers } = await ex.extract(questions, [{ questionId: "pain", text: "six" }]);
    expect(method).toBe("rules");
    expect(answers.pain).toBe(6);
  });

  it("falls back on a refusal", async () => {
    const ex = createClaudeExtractor("sk-test", "claude-sonnet-5-5", undefined, { fetch: fakeFetch(() => message("", "refusal"), []), maxRetries: 0 });
    expect((await ex.extract(questions, [{ questionId: "pain", text: "two" }])).method).toBe("rules");
  });
});
