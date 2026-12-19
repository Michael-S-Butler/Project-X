import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import twilio from "twilio";
import { missingAnswers, todayIn, type Question } from "@projectx/shared";
import { one, tx } from "../db.js";
import { safeEqual, signValue } from "../lib/crypto.js";
import { completeCheckin, currentCheckin, questionsFor, stateOf, type CaseRow, type CheckinRow, type StoredResponse } from "../services/checkins.js";

const { VoiceResponse } = twilio.twiml;
type Twiml = InstanceType<typeof VoiceResponse>;
const VOICE = { voice: "Polly.Joanna-Neural" as const, language: "en-US" as const };

type Params = Record<string, string | undefined>;

/**
 * Automated phone call channel (build step 4). Each question is one <Gather>,
 * so Twilio transcribes one short answer at a time, which is what the rule
 * parser and Claude handle best. Partial answers are saved as the call goes,
 * so a dropped call loses at most one answer.
 */
export async function twilioRoutes(app: FastifyInstance): Promise<void> {
  const { db, cfg, extractor } = app.deps;

  function send(reply: FastifyReply, vr: Twiml) {
    return reply.header("Content-Type", "text/xml").send(vr.toString());
  }

  function link(pathname: string, checkinId: string, extra: Record<string, string | number> = {}) {
    const u = new URL(pathname, cfg.PUBLIC_URL);
    u.searchParams.set("c", checkinId);
    u.searchParams.set("s", signValue(checkinId, cfg.SESSION_SECRET));
    for (const [k, v] of Object.entries(extra)) u.searchParams.set(k, String(v));
    return u.pathname + u.search;
  }

  /** Twilio request signature check, plus our own signed check in id. */
  function authorized(req: FastifyRequest): boolean {
    if (cfg.TWILIO_AUTH_TOKEN) {
      const signature = req.headers["x-twilio-signature"];
      const url = new URL(req.url, cfg.PUBLIC_URL).toString();
      if (typeof signature !== "string" || !twilio.validateRequest(cfg.TWILIO_AUTH_TOKEN, signature, url, (req.body ?? {}) as Params)) return false;
    } else if (cfg.NODE_ENV === "production") {
      return false;
    }
    return true;
  }

  async function loadCall(req: FastifyRequest) {
    const q = req.query as Params;
    if (!q.c || !q.s || !safeEqual(q.s, signValue(q.c, cfg.SESSION_SECRET))) return null;
    const checkin = await one<CheckinRow & { responses: StoredResponse[] | null }>(db, "SELECT * FROM checkins WHERE id = $1", [q.c]);
    if (!checkin) return null;
    const caseRow = await one<CaseRow>(db, "SELECT * FROM cases WHERE id = $1", [checkin.case_id]);
    const patient = await one<{ first_name: string; timezone: string; consent_voice: boolean; withdrawn_at: Date | null }>(
      db,
      "SELECT first_name, timezone, consent_voice, withdrawn_at FROM patients WHERE id = $1",
      [caseRow!.patient_id],
    );
    if (!caseRow || !patient || patient.withdrawn_at) return null;
    return { checkin, caseRow, patient, today: todayIn(patient.timezone) };
  }

  function goodbye(vr: Twiml, text: string) {
    vr.say(VOICE, text);
    vr.hangup();
  }

  function ask(vr: Twiml, q: Question, checkinId: string, index: number, attempt: number) {
    const gather = vr.gather({
      input: q.type === "scale0to10" ? ["speech", "dtmf"] : ["speech"],
      action: link("/twilio/voice/answer", checkinId, { i: index, a: attempt }),
      method: "POST",
      speechTimeout: "auto",
      timeout: 6,
      numDigits: q.type === "scale0to10" ? 2 : undefined,
      finishOnKey: "#",
      language: "en-US",
      speechModel: "phone_call",
      hints: q.type === "scale0to10" ? "zero, one, two, three, four, five, six, seven, eight, nine, ten" : undefined,
    });
    gather.say(VOICE, q.prompt + (q.type === "scale0to10" ? " You can also type the number on your keypad, then press pound." : ""));
    // No answer: ask once more, then move on.
    vr.redirect({ method: "POST" }, link("/twilio/voice/question", checkinId, { i: attempt === 0 ? index : index + 1, a: attempt === 0 ? 1 : 0 }));
  }

  async function finish(vr: Twiml, ctx: NonNullable<Awaited<ReturnType<typeof loadCall>>>, questions: Question[]) {
    const responses = ctx.checkin.responses ?? [];
    const { answers, method } = await extractor.extract(questions, responses);
    const missing = missingAnswers(questions, answers);
    if (answers.pain === null) {
      goodbye(vr, "Sorry, I could not get your answers this time. You can check in from the app, or we will call again later. Goodbye.");
      return;
    }
    await tx(db, (c) =>
      completeCheckin(c, { checkin: ctx.checkin, caseRow: ctx.caseRow, today: ctx.today, answers, responses, channel: "phone", extractionMethod: method }),
    );
    goodbye(
      vr,
      missing.length
        ? "Thank you. Your check in is saved, though a few answers were unclear. You can add them in the app. Goodbye."
        : "Thank you. Your check in is saved. Take care, and goodbye.",
    );
  }

  app.post("/voice/checkin", async (req, reply) => {
    const vr = new VoiceResponse();
    if (!authorized(req)) return reply.status(403).send("Forbidden");
    const ctx = await loadCall(req);
    if (!ctx) return send(reply, (goodbye(vr, "Sorry, this check in link is not valid. Goodbye."), vr));
    const body = (req.body ?? {}) as Params;
    if (body.AnsweredBy && body.AnsweredBy.startsWith("machine")) {
      goodbye(vr, `Hi, this is Project X with your recovery check in. We will try again later. You can also check in from the app.`);
      return send(reply, vr);
    }
    if (!ctx.patient.consent_voice || stateOf(ctx.checkin, ctx.today) !== "open") {
      goodbye(vr, "Hi, this is Project X. There is no check in to answer right now. Goodbye.");
      return send(reply, vr);
    }
    vr.say(VOICE, `Hi ${ctx.patient.first_name}, this is Project X with your ${ctx.checkin.label.toLowerCase()} recovery check in. It takes about a minute. Please answer each question out loud.`);
    vr.redirect({ method: "POST" }, link("/twilio/voice/question", ctx.checkin.id, { i: 0, a: 0 }));
    return send(reply, vr);
  });

  app.post("/voice/question", async (req, reply) => {
    const vr = new VoiceResponse();
    if (!authorized(req)) return reply.status(403).send("Forbidden");
    const ctx = await loadCall(req);
    if (!ctx || stateOf(ctx.checkin, ctx.today) !== "open") return send(reply, (goodbye(vr, "This check in is no longer open. Goodbye."), vr));
    const q = req.query as Params;
    const index = Number(q.i ?? 0);
    const attempt = Number(q.a ?? 0);
    const questions = await questionsFor(db, ctx.checkin, ctx.caseRow);
    if (index >= questions.length) {
      await finish(vr, ctx, questions);
      return send(reply, vr);
    }
    ask(vr, questions[index]!, ctx.checkin.id, index, attempt);
    return send(reply, vr);
  });

  app.post("/voice/answer", async (req, reply) => {
    const vr = new VoiceResponse();
    if (!authorized(req)) return reply.status(403).send("Forbidden");
    const ctx = await loadCall(req);
    if (!ctx || stateOf(ctx.checkin, ctx.today) !== "open") return send(reply, (goodbye(vr, "This check in is no longer open. Goodbye."), vr));
    const q = req.query as Params;
    const index = Number(q.i ?? 0);
    const body = (req.body ?? {}) as Params;
    const text = (body.SpeechResult ?? body.Digits ?? "").trim().slice(0, 1000);
    const questions = await questionsFor(db, ctx.checkin, ctx.caseRow);
    const question = questions[index];
    if (question && text) {
      const responses = (ctx.checkin.responses ?? []).filter((r) => r.questionId !== question.id);
      responses.push({ questionId: question.id, prompt: question.prompt, text, inputMode: body.Digits ? "text" : "voice" });
      await db.query("UPDATE checkins SET responses = $2 WHERE id = $1 AND completed_at IS NULL", [ctx.checkin.id, JSON.stringify(responses)]);
    }
    vr.redirect({ method: "POST" }, link("/twilio/voice/question", ctx.checkin.id, { i: index + 1, a: 0 }));
    return send(reply, vr);
  });

  /** A patient calls the Project X number: answer today's check in if one is open. */
  app.post("/voice/inbound", async (req, reply) => {
    const vr = new VoiceResponse();
    if (!authorized(req)) return reply.status(403).send("Forbidden");
    const from = ((req.body ?? {}) as Params).From ?? "";
    const patient = await one<{ id: string; timezone: string; consent_voice: boolean }>(
      db,
      "SELECT id, timezone, consent_voice FROM patients WHERE phone = $1 AND withdrawn_at IS NULL AND NOT is_synthetic ORDER BY created_at DESC LIMIT 1",
      [from],
    );
    const caseRow = patient ? await one<{ id: string }>(db, "SELECT id FROM cases WHERE patient_id = $1", [patient.id]) : null;
    const current = patient && caseRow && patient.consent_voice ? await currentCheckin(db, caseRow.id, todayIn(patient.timezone)) : null;
    if (!current) {
      goodbye(vr, "Hi, this is Project X. We could not find a check in for this phone number today. Goodbye.");
      return send(reply, vr);
    }
    vr.redirect({ method: "POST" }, link("/twilio/voice/checkin", current.id));
    return send(reply, vr);
  });
}
