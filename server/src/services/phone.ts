import twilio from "twilio";
import { todayIn } from "@projectx/shared";
import type { Config } from "../config.js";
import { many, type Db } from "../db.js";
import { signValue } from "../lib/crypto.js";
import { stateOf, type CheckinRow } from "./checkins.js";

export interface PhoneDialer {
  readonly enabled: boolean;
  /** Places an outbound call that fetches TwiML from url. Returns the call id. */
  placeCall(to: string, url: string): Promise<string>;
}

export const disabledDialer: PhoneDialer = {
  enabled: false,
  async placeCall() {
    throw new Error("Phone calls are not configured.");
  },
};

export function createTwilioDialer(cfg: Config): PhoneDialer {
  if (!cfg.TWILIO_ACCOUNT_SID || !cfg.TWILIO_AUTH_TOKEN || !cfg.TWILIO_FROM_NUMBER) return disabledDialer;
  const client = twilio(cfg.TWILIO_ACCOUNT_SID, cfg.TWILIO_AUTH_TOKEN);
  const from = cfg.TWILIO_FROM_NUMBER;
  return {
    enabled: true,
    async placeCall(to, url) {
      const call = await client.calls.create({ to, from, url, method: "POST", machineDetection: "Enable", timeout: 30 });
      return call.sid;
    },
  };
}

/** Local wall clock minutes since midnight in a time zone. */
export function localMinutes(timeZone: string, now: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const h = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
  const m = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  return h * 60 + m;
}

export const CALL_WINDOW = { startMinutes: 8 * 60, endMinutes: 20 * 60 };
export const RETRY_AFTER_MS = 3 * 60 * 60 * 1000;
export const MAX_CALL_ATTEMPTS = 2;

export function callUrl(cfg: Config, checkinId: string): string {
  const u = new URL("/twilio/voice/checkin", cfg.PUBLIC_URL);
  u.searchParams.set("c", checkinId);
  u.searchParams.set("s", signValue(checkinId, cfg.SESSION_SECRET));
  return u.toString();
}

type DueRow = CheckinRow & { timezone: string; reminder_time: string; phone: string };

/**
 * Decides which phone check ins to call now. Pure apart from the inputs, so it
 * is unit tested without Twilio. First call at the patient's reminder time, one
 * retry 3 hours later, only between 8 AM and 8 PM local time.
 */
export function shouldCall(row: DueRow, now: Date): boolean {
  const today = todayIn(row.timezone, now);
  if (stateOf(row, today) !== "open") return false;
  if (row.call_attempts >= MAX_CALL_ATTEMPTS) return false;
  const minutes = localMinutes(row.timezone, now);
  if (minutes < CALL_WINDOW.startMinutes || minutes >= CALL_WINDOW.endMinutes) return false;
  const [rh = "10", rm = "0"] = row.reminder_time.split(":");
  const reminder = Number(rh) * 60 + Number(rm);
  if (row.call_attempts === 0) {
    // On the check in's own day wait for the reminder time; on a grace day call in the window.
    return row.scheduled_date !== today || minutes >= reminder;
  }
  return row.last_call_at !== null && now.getTime() - row.last_call_at.getTime() >= RETRY_AFTER_MS;
}

export async function runPhoneTick(db: Db, cfg: Config, dialer: PhoneDialer, now = new Date(), log: (m: string) => void = () => {}): Promise<number> {
  if (!dialer.enabled) return 0;
  const rows = await many<DueRow>(
    db,
    `SELECT c.*, p.timezone, p.reminder_time::text AS reminder_time, p.phone
       FROM checkins c JOIN cases k ON k.id = c.case_id JOIN patients p ON p.id = k.patient_id
      WHERE c.completed_at IS NULL AND p.channel = 'phone' AND p.phone IS NOT NULL AND p.withdrawn_at IS NULL
        AND p.is_synthetic = false
        AND c.scheduled_date BETWEEN ($1::date - 8) AND ($1::date + 1)
        AND c.call_attempts < $2`,
    [now.toISOString().slice(0, 10), MAX_CALL_ATTEMPTS],
  );
  let placed = 0;
  for (const row of rows) {
    if (!shouldCall(row, now)) continue;
    // Claim the attempt first so two server instances never call twice.
    const claimed = await db.query(
      "UPDATE checkins SET call_attempts = call_attempts + 1, last_call_at = $2 WHERE id = $1 AND call_attempts = $3 AND completed_at IS NULL",
      [row.id, now, row.call_attempts],
    );
    if (claimed.rowCount !== 1) continue;
    try {
      await dialer.placeCall(row.phone, callUrl(cfg, row.id));
      placed++;
    } catch (err) {
      log(`call failed for check in ${row.id}: ${(err as Error).message}`);
    }
  }
  return placed;
}
