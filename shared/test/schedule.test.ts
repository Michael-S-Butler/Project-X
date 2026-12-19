import { describe, expect, it } from "vitest";
import { addMonths, buildCaseSchedule, buildSchedule, checkinState, daysBetween, todayIn } from "../src/index.js";

describe("dates", () => {
  it("clamps month ends", () => {
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2027-11-30", 3)).toBe("2028-02-29");
  });
  it("counts days across DST", () => {
    expect(daysBetween("2026-03-07", "2026-03-09")).toBe(2);
  });
  it("finds today in a time zone", () => {
    const now = new Date("2026-12-20T03:00:00Z");
    expect(todayIn("America/Chicago", now)).toBe("2026-12-19");
    expect(todayIn("UTC", now)).toBe("2026-12-20");
  });
});

describe("schedule", () => {
  const s = buildSchedule("2026-12-01");
  it("tapers daily, weekly, monthly", () => {
    expect(s.filter((c) => c.kind === "daily")).toHaveLength(14);
    expect(s.filter((c) => c.kind === "weekly")).toHaveLength(11);
    expect(s.filter((c) => c.kind === "monthly")).toHaveLength(9);
    expect(s[0]!.date).toBe("2026-12-02");
    expect(s.at(-1)!.date).toBe("2027-12-01");
  });
  it("places PROMIS at 6 weeks, 3, 6, 12 months and satisfaction at 3 and 12 months", () => {
    expect(s.filter((c) => c.promis).map((c) => c.key)).toEqual(["w6", "w13", "m6", "m12"]);
    expect(s.filter((c) => c.satisfaction).map((c) => c.key)).toEqual(["w13", "m12"]);
  });
  it("keys are unique and dates ascend", () => {
    expect(new Set(s.map((c) => c.key)).size).toBe(s.length);
    for (let i = 1; i < s.length; i++) expect(s[i]!.date > s[i - 1]!.date).toBe(true);
  });
  it("drops windows that closed before enrollment and adds a baseline", () => {
    const cs = buildCaseSchedule("2026-12-01", "2026-12-10");
    expect(cs[0]!.key).toBe("enroll");
    expect(cs[0]!.promis).toBe(true);
    // Day 8 (Dec 9) is still open on Dec 10 with 1 grace day; day 7 (Dec 8) closed.
    expect(cs.find((c) => c.key === "d7")).toBeUndefined();
    expect(cs.find((c) => c.key === "d8")).toBeDefined();
    // Day 9 opens on the enrollment day, so the baseline replaces it.
    expect(cs.find((c) => c.key === "d9")).toBeUndefined();
  });
  it("computes states with grace", () => {
    const c = { kind: "daily" as const, date: "2026-12-05", completedAt: null };
    expect(checkinState(c, "2026-12-04")).toBe("upcoming");
    expect(checkinState(c, "2026-12-05")).toBe("open");
    expect(checkinState(c, "2026-12-06")).toBe("open");
    expect(checkinState(c, "2026-12-07")).toBe("missed");
    expect(checkinState({ ...c, completedAt: "x" }, "2026-12-09")).toBe("completed");
  });
});
