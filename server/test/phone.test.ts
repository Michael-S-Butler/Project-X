import { afterAll, beforeAll, describe, expect, it } from "vitest";
import twilio from "twilio";
import { addDays, CONSENT_VERSION } from "@projectx/shared";
import { enroll, setup, teardown, today, type TestCtx } from "./helpers.js";
import { callUrl, runPhoneTick, shouldCall } from "../src/services/phone.js";

const TOKEN = "test-twilio-token";
let ctx: TestCtx;
beforeAll(async () => {
  ctx = await setup({ twilioToken: TOKEN });
});
afterAll(async () => teardown(ctx));

/** Posts to a Twilio webhook the way Twilio does, with a valid signature. */
async function twilioPost(pathAndQuery: string, params: Record<string, string> = {}, sign = true) {
  const url = new URL(pathAndQuery, ctx.cfg.PUBLIC_URL).toString();
  const signature = twilio.getExpectedTwilioSignature(TOKEN, url, params);
  return ctx.app.inject({
    method: "POST",
    url: pathAndQuery,
    headers: { "content-type": "application/x-www-form-urlencoded", ...(sign ? { "x-twilio-signature": signature } : {}) },
    payload: new URLSearchParams(params).toString(),
  });
}

function nextRedirect(xml: string): string {
  const m = xml.match(/<Redirect[^>]*>([^<]+)<\/Redirect>/);
  if (!m) throw new Error(`no redirect in ${xml}`);
  return m[1]!.replace(/&amp;/g, "&");
}
function gatherAction(xml: string): string {
  const m = xml.match(/<Gather[^>]*action="([^"]+)"/);
  if (!m) throw new Error(`no gather in ${xml}`);
  return m[1]!.replace(/&amp;/g, "&");
}

const phoneConsent = { version: CONSENT_VERSION, agreed: true, voice: true, practiceShare: false, employerAggregate: false };

describe("phone channel", () => {
  it("refuses unsigned webhook requests", async () => {
    const res = await twilioPost("/twilio/voice/checkin?c=x&s=y", {}, false);
    expect(res.statusCode).toBe(403);
  });

  it("runs a whole check in by phone and saves it", async () => {
    await enroll(ctx.app, { channel: "phone", phone: "+13125550142", consent: phoneConsent }, { surgeryDate: addDays(today(), -1) });
    const checkin = (await ctx.db.query("SELECT c.id, c.label FROM checkins c JOIN cases k ON k.id = c.case_id JOIN patients p ON p.id = k.patient_id WHERE p.phone = '+13125550142' AND c.key = 'enroll'")).rows[0];
    const start = new URL(callUrl(ctx.cfg, checkin.id));

    let res = await twilioPost(start.pathname + start.search, { AnsweredBy: "human" });
    expect(res.body).toContain("Hi Alex");
    let next = nextRedirect(res.body);

    const spoken: Record<string, string> = {
      pain: "seven",
      pain_meds_stopped: "no still taking them",
      independent_adl: "yes since this morning",
      return_to_work: "not yet",
      return_to_driving: "no",
      promis_chores: "unable to do",
      promis_stairs: "with much difficulty",
      promis_walk15: "some difficulty",
      promis_errands: "unable",
    };
    const order = Object.keys(spoken);
    for (let i = 0; i < order.length; i++) {
      res = await twilioPost(next);
      expect(res.body).toContain("<Gather");
      const action = gatherAction(res.body);
      // Pain goes in on the keypad to cover DTMF.
      res = await twilioPost(action, i === 0 ? { Digits: "7" } : { SpeechResult: spoken[order[i]!]! });
      next = nextRedirect(res.body);
    }
    res = await twilioPost(next);
    expect(res.body).toContain("Your check in is saved");

    const row = (await ctx.db.query("SELECT completed_at, channel, answers, promis_raw FROM checkins WHERE id = $1", [checkin.id])).rows[0];
    expect(row.completed_at).not.toBeNull();
    expect(row.channel).toBe("phone");
    expect(row.answers.pain).toBe(7);
    expect(row.answers.independent_adl).toEqual({ answer: "yes", days_ago: 0 });
    expect(row.promis_raw).toBe(1 + 2 + 3 + 1);
  });

  it("asks once more after silence, then moves on", async () => {
    await enroll(ctx.app, { channel: "phone", phone: "+13125550143", consent: phoneConsent }, { surgeryDate: addDays(today(), -1) });
    const checkin = (await ctx.db.query("SELECT c.id FROM checkins c JOIN cases k ON k.id = c.case_id JOIN patients p ON p.id = k.patient_id WHERE p.phone = '+13125550143' AND c.key = 'enroll'")).rows[0];
    const start = new URL(callUrl(ctx.cfg, checkin.id));
    const first = await twilioPost(start.pathname + start.search);
    const q0 = await twilioPost(nextRedirect(first.body));
    // Silence: Twilio falls through to the redirect after the Gather.
    const retry = nextRedirect(q0.body);
    expect(retry).toContain("i=0");
    expect(retry).toContain("a=1");
    const q0b = await twilioPost(retry);
    expect(nextRedirect(q0b.body)).toContain("i=1");
  });

  it("leaves a short message for voicemail", async () => {
    await enroll(ctx.app, { channel: "phone", phone: "+13125550144", consent: phoneConsent }, { surgeryDate: addDays(today(), -1) });
    const checkin = (await ctx.db.query("SELECT c.id FROM checkins c JOIN cases k ON k.id = c.case_id JOIN patients p ON p.id = k.patient_id WHERE p.phone = '+13125550144' AND c.key = 'enroll'")).rows[0];
    const start = new URL(callUrl(ctx.cfg, checkin.id));
    const res = await twilioPost(start.pathname + start.search, { AnsweredBy: "machine_end_beep" });
    expect(res.body).toContain("try again later");
    expect(res.body).toContain("<Hangup");
  });

  it("routes an inbound call from a known number to the open check in", async () => {
    const res = await twilioPost("/twilio/voice/inbound", { From: "+13125550144" });
    expect(nextRedirect(res.body)).toContain("/twilio/voice/checkin");
    const unknown = await twilioPost("/twilio/voice/inbound", { From: "+15555550000" });
    expect(unknown.body).toContain("could not find");
  });
});

describe("call scheduling", () => {
  const base = {
    id: "x", case_id: "y", key: "d1", kind: "daily" as const, label: "Day 1", post_op_day: 1, promis: false, satisfaction: false,
    completed_at: null, channel: null, answers: null, timezone: "America/Chicago", reminder_time: "10:00:00", phone: "+1",
  };
  // 2026-12-19 16:30 UTC is 10:30 AM in Chicago.
  const at1030 = new Date("2026-12-19T16:30:00Z");
  it("calls at the reminder time on the day", () => {
    expect(shouldCall({ ...base, scheduled_date: "2026-12-19", call_attempts: 0, last_call_at: null }, at1030)).toBe(true);
    expect(shouldCall({ ...base, scheduled_date: "2026-12-19", call_attempts: 0, last_call_at: null }, new Date("2026-12-19T15:30:00Z"))).toBe(false);
  });
  it("retries once after 3 hours, never at night", () => {
    const row = { ...base, scheduled_date: "2026-12-19", call_attempts: 1, last_call_at: new Date("2026-12-19T16:30:00Z") };
    expect(shouldCall(row, new Date("2026-12-19T18:00:00Z"))).toBe(false);
    expect(shouldCall(row, new Date("2026-12-19T19:31:00Z"))).toBe(true);
    expect(shouldCall(row, new Date("2026-12-20T03:00:00Z"))).toBe(false); // 9 PM Chicago
    expect(shouldCall({ ...row, call_attempts: 2 }, new Date("2026-12-19T20:00:00Z"))).toBe(false);
  });
  it("places due calls once and claims them", async () => {
    await enroll(ctx.app, { channel: "phone", phone: "+13125550150", timezone: "UTC", reminderTime: "00:00", consent: phoneConsent }, { surgeryDate: addDays(today(), -1) });
    const now = new Date(`${today()}T12:00:00Z`);
    const before = ctx.calls.length;
    const placed = await runPhoneTick(ctx.db, ctx.cfg, { enabled: true, placeCall: async (to, url) => (ctx.calls.push({ to, url }), "CA") }, now);
    expect(placed).toBeGreaterThan(0);
    expect(ctx.calls.slice(before).some((c) => c.to === "+13125550150")).toBe(true);
    const again = await runPhoneTick(ctx.db, ctx.cfg, { enabled: true, placeCall: async () => "CA" }, now);
    expect(again).toBe(0);
  });
});
