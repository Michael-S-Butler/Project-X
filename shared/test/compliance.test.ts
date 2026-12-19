import { describe, expect, it } from "vitest";
import { buildCaseSchedule, summarizeCompliance, spearman, median } from "../src/index.js";

describe("summarizeCompliance", () => {
  const sched = buildCaseSchedule("2026-12-01", "2026-12-01").map((c) => ({ kind: c.kind, date: c.date, completedAt: null as string | null }));
  it("is new before anything is due", () => {
    expect(summarizeCompliance(sched, "2026-12-01").status).toBe("new");
  });
  it("goes inactive after 2 misses in a row", () => {
    const s = summarizeCompliance(sched, "2026-12-06");
    // enroll (closes 12-04) missed, d1 (12-03) missed, d2 (12-04) missed, d3 (12-05 closes) missed
    expect(s.status).toBe("inactive");
    expect(s.rate).toBe(0);
  });
  it("stays active with completions", () => {
    const done = sched.map((c) => (c.date <= "2026-12-05" ? { ...c, completedAt: `${c.date}T15:00:00Z` } : c));
    const s = summarizeCompliance(done, "2026-12-06");
    expect(s.status).toBe("active");
    expect(s.rate).toBe(1);
    expect(s.openNow).toBe(1);
  });
  it("is finished after 12 months", () => {
    expect(summarizeCompliance(sched, "2028-01-01").status).toBe("finished");
  });
});

describe("stats", () => {
  it("median", () => { expect(median([3, 1, 2])).toBe(2); expect(median([1, 2, 3, 4])).toBe(2.5); expect(median([])).toBeNull(); });
  it("spearman", () => {
    expect(spearman([1, 2, 3, 4], [10, 20, 30, 40])).toBeCloseTo(1);
    expect(spearman([1, 2, 3, 4], [4, 3, 2, 1])).toBeCloseTo(-1);
  });
});
