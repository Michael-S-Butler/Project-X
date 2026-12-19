import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays, CONSENT_VERSION } from "@projectx/shared";
import { enroll, enrollBody, setup, teardown, today, type TestCtx } from "./helpers.js";

let ctx: TestCtx;
beforeAll(async () => {
  ctx = await setup();
});
afterAll(async () => teardown(ctx));

describe("enrollment", () => {
  it("rejects a phone channel without a phone number", async () => {
    const res = await ctx.app.inject({ method: "POST", url: "/api/patient/enroll", payload: enrollBody({ channel: "phone", phone: null }) });
    expect(res.statusCode).toBe(400);
    expect(res.json().issues[0].path).toBe("phone");
  });

  it("requires consent to be agreed with the current version", async () => {
    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/patient/enroll",
      payload: enrollBody({ consent: { version: "old", agreed: true, voice: true, practiceShare: false, employerAggregate: false } }),
    });
    expect(res.statusCode).toBe(400);
  });

  it("requires practice share consent when a practice code is given", async () => {
    const res = await ctx.app.inject({ method: "POST", url: "/api/patient/enroll", payload: enrollBody({ practiceCode: "ANY" }) });
    expect(res.statusCode).toBe(400);
    expect(JSON.stringify(res.json())).toContain("practiceShare");
  });

  it("rejects an unknown employer code with a clear message", async () => {
    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/patient/enroll",
      payload: enrollBody({ employerCode: "NOPE", consent: { version: CONSENT_VERSION, agreed: true, voice: true, practiceShare: false, employerAggregate: true } }),
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toContain("employer code");
  });

  it("rejects surgery dates outside the tracking window", async () => {
    const old = await ctx.app.inject({ method: "POST", url: "/api/patient/enroll", payload: enrollBody({}, { surgeryDate: addDays(today(), -400) }) });
    expect(old.statusCode).toBe(400);
    const bad = await ctx.app.inject({ method: "POST", url: "/api/patient/enroll", payload: enrollBody({}, { surgeryDate: "2026-02-30" }) });
    expect(bad.statusCode).toBe(400);
  });

  it("normalizes phone numbers and builds the schedule", async () => {
    const { auth } = await enroll(ctx.app);
    const me = await ctx.app.inject({ method: "GET", url: "/api/patient/me", headers: auth });
    expect(me.statusCode).toBe(200);
    expect(me.json().patient.phone).toBe("+13125550100");
    expect(me.json().case.level_count).toBe(1);
    const sched = await ctx.app.inject({ method: "GET", url: "/api/patient/schedule", headers: auth });
    const items = sched.json().checkins as { label: string; state: string }[];
    expect(items.map((i) => i.label).slice(0, 2)).toEqual(["Day 2", "Enrollment"]);
    expect(items.length).toBeGreaterThan(30);
    expect(items.some((i) => i.state === "missed")).toBe(false);
  });

  it("refuses requests without a valid token", async () => {
    const res = await ctx.app.inject({ method: "GET", url: "/api/patient/me", headers: { authorization: "Bearer nope" } });
    expect(res.statusCode).toBe(401);
  });
});

describe("check in flow", () => {
  it("interprets, confirms, records milestones and updates the scorecard", async () => {
    const { auth } = await enroll(ctx.app);

    // Surgery 3 days ago, enrolled today: day 2 is still in its grace day, so it comes first.
    const cur = await ctx.app.inject({ method: "GET", url: "/api/patient/checkins/current", headers: auth });
    const { checkin, questions } = cur.json();
    expect(checkin.label).toBe("Day 2");
    expect(questions.map((q: { id: string }) => q.id)).toEqual(["pain", "pain_meds_stopped", "independent_adl", "return_to_work", "return_to_driving"]);

    // Voice answer through the transcriber.
    const boundary = "----px";
    const payload =
      `--${boundary}\r\nContent-Disposition: form-data; name="questionId"\r\n\r\npain\r\n` +
      `--${boundary}\r\nContent-Disposition: form-data; name="audio"; filename="a.m4a"\r\nContent-Type: audio/m4a\r\n\r\nabout a six today\r\n--${boundary}--\r\n`;
    const tr = await ctx.app.inject({
      method: "POST",
      url: `/api/patient/checkins/${checkin.id}/transcribe`,
      headers: { ...auth, "content-type": `multipart/form-data; boundary=${boundary}` },
      payload,
    });
    expect(tr.statusCode).toBe(200);
    expect(tr.json().text).toBe("about a six today");

    const responses = [
      { questionId: "pain", text: tr.json().text, inputMode: "voice" },
      { questionId: "pain_meds_stopped", text: "yes I stopped yesterday", inputMode: "voice" },
      { questionId: "independent_adl", text: "not yet", inputMode: "voice" },
      { questionId: "return_to_work", text: "I'm retired", inputMode: "voice" },
      { questionId: "return_to_driving", text: "hmm", inputMode: "voice" },
    ];
    const interp = await ctx.app.inject({ method: "POST", url: `/api/patient/checkins/${checkin.id}/interpret`, headers: auth, payload: { responses } });
    expect(interp.statusCode).toBe(200);
    const { answers, missing, method } = interp.json();
    expect(method).toBe("rules");
    expect(answers.pain).toBe(6);
    expect(answers.pain_meds_stopped).toEqual({ answer: "yes", days_ago: 1 });
    expect(missing).toEqual(["return_to_driving"]);

    // Saving with an unclear answer is refused.
    const early = await ctx.app.inject({ method: "POST", url: `/api/patient/checkins/${checkin.id}/complete`, headers: auth, payload: { responses, answers } });
    expect(early.statusCode).toBe(400);

    // The patient fixes it on the confirmation screen.
    answers.return_to_driving = { answer: "no", days_ago: null };
    const done = await ctx.app.inject({
      method: "POST",
      url: `/api/patient/checkins/${checkin.id}/complete`,
      headers: auth,
      payload: { responses, answers, extractionMethod: "rules" },
    });
    expect(done.statusCode).toBe(200);
    expect(done.json().milestonesRecorded).toEqual(["pain_meds_stopped"]);
    const sc = done.json().scorecard;
    expect(sc.compliance.completed).toBe(1);
    expect(sc.pain).toHaveLength(1);
    const meds = sc.milestones.find((m: { type: string }) => m.type === "pain_meds_stopped");
    // Day 2 answered today (day 3), stopped "yesterday" = day 2.
    expect(meds.postOpDay).toBe(2);
    expect(sc.milestones.find((m: { type: string }) => m.type === "return_to_work").notApplicable).toBe(true);

    // Completing again conflicts.
    const again = await ctx.app.inject({ method: "POST", url: `/api/patient/checkins/${checkin.id}/complete`, headers: auth, payload: { responses, answers } });
    expect(again.statusCode).toBe(409);

    // Next is the enrollment baseline with PROMIS; reached and not applicable milestones are not asked again.
    const next = await ctx.app.inject({ method: "GET", url: "/api/patient/checkins/current", headers: auth });
    expect(next.json().checkin.label).toBe("Enrollment");
    const ids = next.json().questions.map((q: { id: string }) => q.id);
    expect(ids).toContain("promis_chores");
    expect(ids).not.toContain("pain_meds_stopped");
    expect(ids).not.toContain("return_to_work");
  });

  it("accepts passive step data inside the tracking window only", async () => {
    const { auth } = await enroll(ctx.app);
    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/patient/activity",
      headers: auth,
      payload: {
        days: [
          { date: addDays(today(), -1), steps: 1200, source: "pedometer" },
          { date: addDays(today(), -10), steps: 9000, source: "pedometer" },
          { date: addDays(today(), 1), steps: 9000, source: "pedometer" },
        ],
      },
    });
    expect(res.json().saved).toBe(1);
    const again = await ctx.app.inject({ method: "POST", url: "/api/patient/activity", headers: auth, payload: { days: [{ date: addDays(today(), -1), steps: 1500, source: "pedometer" }] } });
    expect(again.json().saved).toBe(1);
    const sc = await ctx.app.inject({ method: "GET", url: "/api/patient/scorecard", headers: auth });
    expect(sc.json().steps).toEqual([{ day: addDays(today(), -1), steps: 1500 }]);
  });

  it("will not let one patient touch another patient's check in", async () => {
    const a = await enroll(ctx.app);
    const b = await enroll(ctx.app);
    const cur = await ctx.app.inject({ method: "GET", url: "/api/patient/checkins/current", headers: a.auth });
    const res = await ctx.app.inject({
      method: "POST",
      url: `/api/patient/checkins/${cur.json().checkin.id}/interpret`,
      headers: b.auth,
      payload: { responses: [] },
    });
    expect(res.statusCode).toBe(404);
  });

  it("updates settings and blocks a phone channel without voice consent", async () => {
    const { auth } = await enroll(ctx.app, { consent: { version: CONSENT_VERSION, agreed: true, voice: false, practiceShare: false, employerAggregate: false } });
    const bad = await ctx.app.inject({ method: "PATCH", url: "/api/patient/settings", headers: auth, payload: { channel: "phone" } });
    expect(bad.statusCode).toBe(400);
    const ok = await ctx.app.inject({ method: "PATCH", url: "/api/patient/settings", headers: auth, payload: { reminderTime: "18:30" } });
    expect(ok.statusCode).toBe(200);
    const me = await ctx.app.inject({ method: "GET", url: "/api/patient/me", headers: auth });
    expect(me.json().patient.reminderTime).toBe("18:30");
    const voice = await ctx.app.inject({ method: "POST", url: `/api/patient/checkins/${"0".repeat(8)}-0000-0000-0000-000000000000/transcribe`, headers: auth });
    expect(voice.statusCode).toBe(403);
  });

  it("deletes every record when the patient leaves", async () => {
    const { auth } = await enroll(ctx.app);
    const del = await ctx.app.inject({ method: "DELETE", url: "/api/patient/me", headers: auth });
    expect(del.json().deleted).toBe(true);
    const me = await ctx.app.inject({ method: "GET", url: "/api/patient/me", headers: auth });
    expect(me.statusCode).toBe(401);
  });
});
