import { describe, expect, it } from "vitest";
import { buildQuestions, parseDaysAgo, parseMilestone, parsePromis, parseResponses, parseScale, promisRawScore, missingAnswers } from "../src/index.js";

describe("parseScale", () => {
  it.each([
    ["seven", 7], ["about a 6", 6], ["6 out of 10", 6], ["4/10", 4], ["no pain at all", 0],
    ["its like a three today", 3], ["10", 10], ["2.6", 3], ["I dont know", null],
  ])("%s -> %s", (t, v) => expect(parseScale(t)).toBe(v));
});

describe("parseDaysAgo", () => {
  it.each([
    ["yesterday", 1], ["three days ago", 3], ["a week ago", 7], ["two weeks ago", 14], ["today", 0], ["since monday", null],
  ])("%s -> %s", (t, v) => expect(parseDaysAgo(t)).toBe(v));
});

describe("parseMilestone", () => {
  it("handles yes with timing", () => expect(parseMilestone("Yes, I stopped three days ago", false)).toEqual({ answer: "yes", days_ago: 3 }));
  it("handles still taking", () => expect(parseMilestone("I'm still taking them at night", false, "pain_meds_stopped").answer).toBe("no"));
  it("handles not yet", () => expect(parseMilestone("not yet", false).answer).toBe("no"));
  it("handles can't", () => expect(parseMilestone("I can't drive yet", false).answer).toBe("no"));
  it("handles not applicable", () => expect(parseMilestone("I'm retired", true).answer).toBe("not_applicable"));
  it("timing alone implies yes", () => expect(parseMilestone("since last week", false)).toEqual({ answer: "yes", days_ago: 7 }));
  it("empty is unclear", () => expect(parseMilestone("", false).answer).toBe("unclear"));
});

describe("parsePromis", () => {
  it.each([
    ["without any difficulty", 5], ["a little difficulty", 4], ["with some difficulty", 3],
    ["with much difficulty", 2], ["I'm unable to do that", 1], ["can't do it", 1], ["hmm", null],
  ])("%s -> %s", (t, v) => expect(parsePromis(t)).toBe(v));
});

describe("parseResponses", () => {
  const questions = buildQuestions({ promis: true, satisfaction: true, achieved: new Set(["return_to_driving"]), notApplicable: new Set() });
  it("does not ask achieved milestones", () => {
    expect(questions.find((q) => q.id === "return_to_driving")).toBeUndefined();
  });
  it("parses a full check in", () => {
    const a = parseResponses(questions, [
      { questionId: "pain", text: "four" },
      { questionId: "pain_meds_stopped", text: "yes yesterday" },
      { questionId: "independent_adl", text: "no" },
      { questionId: "return_to_work", text: "not applicable, I'm retired" },
      { questionId: "promis_chores", text: "with some difficulty" },
      { questionId: "promis_stairs", text: "a little" },
      { questionId: "promis_walk15", text: "without any difficulty" },
      { questionId: "promis_errands", text: "much difficulty" },
      { questionId: "satisfaction_surgeon", text: "nine" },
      { questionId: "satisfaction_facility", text: "8" },
    ]);
    expect(a.pain).toBe(4);
    expect(a.pain_meds_stopped).toEqual({ answer: "yes", days_ago: 1 });
    expect(a.return_to_work?.answer).toBe("not_applicable");
    expect(promisRawScore(a)).toBe(3 + 4 + 5 + 2);
    expect(missingAnswers(questions, a)).toEqual([]);
  });
});
