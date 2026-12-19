import { checkinState, type CheckinKind } from "./schedule.js";
import { compareDays } from "./dates.js";

export interface CheckinRecord {
  kind: CheckinKind;
  date: string;
  completedAt: string | null;
}

export type ActivityStatus = "active" | "inactive" | "new" | "finished";

export interface ComplianceSummary {
  /** Check ins whose window has closed or that were completed early. */
  due: number;
  completed: number;
  missed: number;
  /** completed / due, or null when nothing is due yet. */
  rate: number | null;
  /** Missed check ins in a row, counting back from the most recent closed one. */
  consecutiveMissed: number;
  status: ActivityStatus;
  lastCompletedAt: string | null;
  openNow: number;
}

/** A patient is inactive after this many missed check ins in a row. */
export const INACTIVE_AFTER_MISSED = 2;

/**
 * Compliance for one case on a given patient local day.
 * Due = completed + missed; open and upcoming check ins do not count yet.
 */
export function summarizeCompliance(checkins: CheckinRecord[], today: string): ComplianceSummary {
  const sorted = [...checkins].sort((a, b) => compareDays(a.date, b.date));
  let completed = 0;
  let missed = 0;
  let openNow = 0;
  let lastCompletedAt: string | null = null;
  const closedStates: ("completed" | "missed")[] = [];

  for (const c of sorted) {
    const state = checkinState(c, today);
    if (state === "completed") {
      completed++;
      closedStates.push("completed");
      if (!lastCompletedAt || (c.completedAt && c.completedAt > lastCompletedAt)) lastCompletedAt = c.completedAt;
    } else if (state === "missed") {
      missed++;
      closedStates.push("missed");
    } else if (state === "open") {
      openNow++;
    }
  }

  let consecutiveMissed = 0;
  for (let i = closedStates.length - 1; i >= 0 && closedStates[i] === "missed"; i--) consecutiveMissed++;

  const due = completed + missed;
  const remaining = sorted.filter((c) => {
    const s = checkinState(c, today);
    return s === "open" || s === "upcoming";
  }).length;

  let status: ActivityStatus;
  if (remaining === 0 && sorted.length > 0) status = "finished";
  else if (due === 0) status = "new";
  else if (consecutiveMissed >= INACTIVE_AFTER_MISSED) status = "inactive";
  else status = "active";

  return {
    due,
    completed,
    missed,
    rate: due === 0 ? null : completed / due,
    consecutiveMissed,
    status,
    lastCompletedAt,
    openNow,
  };
}

/** Completion rate for the check ins that fall within the first N post op days. */
export function complianceWithin(
  checkins: (CheckinRecord & { postOpDay: number })[],
  maxPostOpDay: number,
  today: string,
): ComplianceSummary {
  return summarizeCompliance(
    checkins.filter((c) => c.postOpDay <= maxPostOpDay),
    today,
  );
}
