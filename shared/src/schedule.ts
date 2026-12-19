import { addDays, addMonths, compareDays, daysBetween } from "./dates.js";

/**
 * Tapered check in schedule from the spec:
 *   daily for the first 2 weeks, weekly until 3 months, monthly until 12 months.
 * PROMIS Physical Function at enrollment, 6 weeks, 3, 6 and 12 months.
 * Surgeon and facility satisfaction at 3 and 12 months.
 */

export type CheckinKind = "enrollment" | "daily" | "weekly" | "monthly";

export interface ScheduledCheckin {
  /** Stable key per case, such as "d3", "w6", "m6". Used to make scheduling idempotent. */
  key: string;
  kind: CheckinKind;
  /** Calendar day the check in opens (patient local day). */
  date: string;
  /** Days since surgery on that date. */
  postOpDay: number;
  promis: boolean;
  satisfaction: boolean;
  /** Human label, such as "Day 3" or "Week 6" or "Month 6". */
  label: string;
}

/** How many days after its date a check in can still be completed before it counts as missed. */
export const GRACE_DAYS: Record<CheckinKind, number> = {
  enrollment: 3,
  daily: 1,
  weekly: 3,
  monthly: 7,
};

export const TRACKING_MONTHS = 12;

export function buildSchedule(surgeryDate: string): ScheduledCheckin[] {
  const items: ScheduledCheckin[] = [];

  for (let day = 1; day <= 14; day++) {
    items.push({
      key: `d${day}`,
      kind: "daily",
      date: addDays(surgeryDate, day),
      postOpDay: day,
      promis: false,
      satisfaction: false,
      label: `Day ${day}`,
    });
  }

  // Weekly from week 3 through week 13 (day 91, about 3 months).
  for (let week = 3; week <= 13; week++) {
    const day = week * 7;
    items.push({
      key: `w${week}`,
      kind: "weekly",
      date: addDays(surgeryDate, day),
      postOpDay: day,
      promis: week === 6 || week === 13,
      satisfaction: week === 13,
      label: week === 13 ? "3 months" : `Week ${week}`,
    });
  }

  // Monthly from month 4 through month 12, on the calendar anniversary.
  for (let month = 4; month <= TRACKING_MONTHS; month++) {
    const date = addMonths(surgeryDate, month);
    items.push({
      key: `m${month}`,
      kind: "monthly",
      date,
      postOpDay: daysBetween(surgeryDate, date),
      promis: month === 6 || month === 12,
      satisfaction: month === 12,
      label: `Month ${month}`,
    });
  }

  return items;
}

/**
 * Schedule for one case given the day the patient enrolled. Check ins whose
 * window closed before enrollment are dropped, since the patient never had a
 * chance to answer them; they must not count as missed. An enrollment check in
 * (baseline PROMIS) is added on the enrollment day.
 */
export function buildCaseSchedule(surgeryDate: string, enrolledOn: string): ScheduledCheckin[] {
  const regular = buildSchedule(surgeryDate).filter(
    (c) => compareDays(addDays(c.date, GRACE_DAYS[c.kind]), enrolledOn) >= 0,
  );
  // A regular check in that opens on the enrollment day would duplicate the
  // baseline, so the baseline takes its place for that day.
  const sameDay = regular.find((c) => c.date === enrolledOn);
  const baseline: ScheduledCheckin = {
    key: "enroll",
    kind: "enrollment",
    date: enrolledOn,
    postOpDay: daysBetween(surgeryDate, enrolledOn),
    promis: true,
    satisfaction: sameDay?.satisfaction ?? false,
    label: "Enrollment",
  };
  return [baseline, ...regular.filter((c) => c !== sameDay)];
}

export type CheckinState = "upcoming" | "open" | "completed" | "missed";

export function checkinState(
  c: { kind: CheckinKind; date: string; completedAt: string | null },
  today: string,
): CheckinState {
  if (c.completedAt) return "completed";
  if (compareDays(today, c.date) < 0) return "upcoming";
  if (compareDays(today, addDays(c.date, GRACE_DAYS[c.kind])) <= 0) return "open";
  return "missed";
}

/** The last day a check in can be answered. */
export function closesOn(c: { kind: CheckinKind; date: string }): string {
  return addDays(c.date, GRACE_DAYS[c.kind]);
}
