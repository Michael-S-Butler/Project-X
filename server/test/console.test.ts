import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays, CONSENT_VERSION } from "@projectx/shared";
import { adminToken, enroll, setup, teardown, today, type TestCtx } from "./helpers.js";
import { seedDemoCohort } from "../src/services/demoCohort.js";

let ctx: TestCtx;
let admin: { authorization: string };
const orgs: Record<string, { id: string; code: string; accessCode: string }> = {};

beforeAll(async () => {
  ctx = await setup();
  admin = await adminToken(ctx);
  for (const [kind, name, code] of [["practices", "Lakeside Spine", "LAKE"], ["employers", "Acme Corp", "ACME"], ["employers", "Small Co", "SMALL"]] as const) {
    const res = await ctx.app.inject({ method: "POST", url: `/api/admin/${kind}`, headers: admin, payload: { name, code } });
    expect(res.statusCode).toBe(201);
    orgs[code] = res.json();
  }
});
afterAll(async () => teardown(ctx));

const consent = (practiceShare: boolean, employerAggregate: boolean) => ({ version: CONSENT_VERSION, agreed: true, voice: true, practiceShare, employerAggregate });

describe("admin", () => {
  it("rejects a wrong password and duplicate codes", async () => {
    const bad = await ctx.app.inject({ method: "POST", url: "/api/admin/login", payload: { password: "wrong-password" } });
    expect(bad.statusCode).toBe(401);
    const dup = await ctx.app.inject({ method: "POST", url: "/api/admin/practices", headers: admin, payload: { name: "Other", code: "lake" } });
    expect(dup.statusCode).toBe(409);
  });

  it("keeps admin routes closed to other roles", async () => {
    const login = await ctx.app.inject({ method: "POST", url: "/api/practice/login", payload: { code: "LAKE", accessCode: orgs.LAKE!.accessCode } });
    const res = await ctx.app.inject({ method: "GET", url: "/api/admin/cases", headers: { authorization: `Bearer ${login.json().token}` } });
    expect(res.statusCode).toBe(401);
  });
});

describe("practice console", () => {
  it("lists only patients who shared with this practice, with compliance status", async () => {
    await enroll(ctx.app, { firstName: "Shared", practiceCode: "lake", consent: consent(true, false) });
    await enroll(ctx.app, { firstName: "Private", consent: consent(false, false) });
    // Surgery 20 days ago, enrolled 20 days ago is not possible; simulate a lapsed patient by enrolling with surgery 3 days ago and backdating.
    const lapsed = await enroll(ctx.app, { firstName: "Lapsed", practiceCode: "LAKE", consent: consent(true, false) });
    await ctx.db.query(
      `UPDATE checkins SET scheduled_date = scheduled_date - 10 WHERE case_id = (SELECT k.id FROM cases k JOIN patients p ON p.id = k.patient_id WHERE p.first_name = 'Lapsed')`,
    );
    void lapsed;

    const bad = await ctx.app.inject({ method: "POST", url: "/api/practice/login", payload: { code: "LAKE", accessCode: "wrong" } });
    expect(bad.statusCode).toBe(401);
    const login = await ctx.app.inject({ method: "POST", url: "/api/practice/login", payload: { code: "lake", accessCode: orgs.LAKE!.accessCode } });
    expect(login.statusCode).toBe(200);
    const auth = { authorization: `Bearer ${login.json().token}` };

    const list = await ctx.app.inject({ method: "GET", url: "/api/practice/patients", headers: auth });
    const names = list.json().patients.map((p: { firstName: string }) => p.firstName);
    expect(names).toEqual(["Lapsed", "Shared"]);
    expect(list.json().patients[0].status).toBe("inactive");
    expect(list.json().counts).toEqual({ inactive: 1, new: 1 });

    const id = list.json().patients[0].patientId;
    const detail = await ctx.app.inject({ method: "GET", url: `/api/practice/patients/${id}`, headers: auth });
    expect(detail.statusCode).toBe(200);
    expect(detail.json().timeline[0].state).toBe("missed");
    // Compliance only: no answers leak to the practice.
    expect(JSON.stringify(detail.json())).not.toContain("answers");

    const fu = await ctx.app.inject({ method: "POST", url: `/api/practice/patients/${id}/followups`, headers: auth, payload: { note: "Called, left voicemail" } });
    expect(fu.statusCode).toBe(201);
    const list2 = await ctx.app.inject({ method: "GET", url: "/api/practice/patients", headers: auth });
    expect(list2.json().patients[0].lastFollowupNote).toBe("Called, left voicemail");
  });

  it("hides a patient once they withdraw practice sharing", async () => {
    const { auth: pAuth } = await enroll(ctx.app, { firstName: "Changed", practiceCode: "LAKE", consent: consent(true, false) });
    await ctx.app.inject({ method: "PATCH", url: "/api/patient/consent", headers: pAuth, payload: { practiceShare: false } });
    const login = await ctx.app.inject({ method: "POST", url: "/api/practice/login", payload: { code: "LAKE", accessCode: orgs.LAKE!.accessCode } });
    const list = await ctx.app.inject({ method: "GET", url: "/api/practice/patients", headers: { authorization: `Bearer ${login.json().token}` } });
    expect(list.json().patients.map((p: { firstName: string }) => p.firstName)).not.toContain("Changed");
  });
});

describe("employer dashboard and endpoint reports", () => {
  it("withholds the whole dashboard under 10 members", async () => {
    await enroll(ctx.app, { employerCode: "SMALL", consent: consent(false, true) });
    const login = await ctx.app.inject({ method: "POST", url: "/api/employer/login", payload: { code: "SMALL", accessCode: orgs.SMALL!.accessCode } });
    const dash = await ctx.app.inject({ method: "GET", url: "/api/employer/dashboard", headers: { authorization: `Bearer ${login.json().token}` } });
    expect(dash.json().suppressed).toBe(true);
    expect(JSON.stringify(dash.json())).not.toMatch(/pain|procedure/i);
  });

  it("shows aggregates with small cells withheld once the cohort is 10 or more", async () => {
    await seedDemoCohort(ctx.db, { count: 40, employerId: orgs.ACME!.id, practiceId: null, today: today(), seed: 7 });
    const login = await ctx.app.inject({ method: "POST", url: "/api/employer/login", payload: { code: "ACME", accessCode: orgs.ACME!.accessCode } });
    const dash = (await ctx.app.inject({ method: "GET", url: "/api/employer/dashboard", headers: { authorization: `Bearer ${login.json().token}` } })).json();
    expect(dash.suppressed).toBe(false);
    expect(dash.demo).toBe(true);
    expect(dash.enrollment.total).toBe(40);
    for (const row of dash.enrollment.byMonth) expect(row.enrolled === null || row.enrolled >= 10).toBe(true);
    for (const g of dash.recovery.byProcedure) expect(g.suppressed ? g.n === null : g.n >= 10).toBe(true);
    expect(dash.compliance.window14.ratePct).toBeGreaterThan(0);
    // No individual level fields.
    expect(JSON.stringify(dash)).not.toMatch(/firstName|patientId|caseId|Demo \d/);
  });

  it("answers the endpoint questions in the admin report", async () => {
    const res = await ctx.app.inject({ method: "GET", url: "/api/admin/reports/endpoints?includeSynthetic=true", headers: admin });
    expect(res.statusCode).toBe(200);
    const r = res.json();
    expect(r.cohort.synthetic).toBe(40);
    expect(r.overall.milestones.pain_meds_stopped.reached).toBeGreaterThan(0);
    expect(r.complianceVsOutcome.bands).toHaveLength(3);
    expect(r.onTrack.assessed).toBeGreaterThan(0);
    const keys = r.dimensions.map((d: { key: string }) => d.key);
    expect(keys).toEqual(["procedure", "region", "extent", "technique", "approach", "levels", "surgeon", "facility", "hardware"]);
    const surgeons = r.dimensions.find((d: { key: string }) => d.key === "surgeon").groups;
    expect(surgeons.reduce((s: number, g: { n: number }) => s + g.n, 0)).toBe(r.cohort.cases);

    const real = (await ctx.app.inject({ method: "GET", url: "/api/admin/reports/endpoints?includeSynthetic=false&verifiedOnly=true", headers: admin })).json();
    expect(real.cohort.cases).toBe(0);
  });

  it("exports de-identified rows as CSV", async () => {
    const res = await ctx.app.inject({ method: "GET", url: "/api/admin/reports/cases.csv?includeSynthetic=true", headers: admin });
    expect(res.headers["content-type"]).toContain("text/csv");
    const lines = res.body.trim().split("\n");
    expect(lines[0]).toContain("day_pain_meds_stopped");
    expect(res.body).not.toMatch(/Demo \d|\+1312/);
  });

  it("lets an admin mark a case non concordant, which drops it from analysis", async () => {
    const cases = (await ctx.app.inject({ method: "GET", url: "/api/admin/cases?includeSynthetic=false", headers: admin })).json();
    const before = (await ctx.app.inject({ method: "GET", url: "/api/admin/reports/endpoints?includeSynthetic=false", headers: admin })).json().cohort.cases;
    const patch = await ctx.app.inject({ method: "PATCH", url: `/api/admin/cases/${cases[0].id}`, headers: admin, payload: { verification: "non_concordant" } });
    expect(patch.statusCode).toBe(200);
    const after = (await ctx.app.inject({ method: "GET", url: "/api/admin/reports/endpoints?includeSynthetic=false", headers: admin })).json().cohort.cases;
    expect(after).toBe(before - 1);
  });
});

describe("surgery dates in the future", () => {
  it("starts the schedule after surgery", async () => {
    const { auth } = await enroll(ctx.app, {}, { surgeryDate: addDays(today(), 5) });
    const sched = (await ctx.app.inject({ method: "GET", url: "/api/patient/schedule", headers: auth })).json();
    expect(sched.checkins[0].label).toBe("Enrollment");
    expect(sched.checkins[1].date).toBe(addDays(today(), 6));
  });
});
