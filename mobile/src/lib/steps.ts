import { Platform } from "react-native";
import { Pedometer } from "expo-sensors";
import { api } from "./api";

/**
 * Passive step data from the phone's own motion sensor (build step 5).
 * iOS keeps a step history the app can read for past days. Android only reports
 * steps while the app is open, so Android history needs Health Connect, which
 * requires a development build (planned next).
 */
export function stepHistorySupported(): boolean {
  return Platform.OS === "ios";
}

function dayString(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** Sends the last N full days plus today so far. iOS keeps about 7 days of history. */
export async function syncSteps(surgeryDate: string, days = 7): Promise<{ synced: number; reason?: string }> {
  if (!stepHistorySupported()) return { synced: 0, reason: "Step history is available on iPhone in this test version." };
  if (!(await Pedometer.isAvailableAsync())) return { synced: 0, reason: "This phone does not report steps." };
  const perm = await Pedometer.requestPermissionsAsync();
  if (!perm.granted) return { synced: 0, reason: "Motion access is off. You can turn it on in Settings." };

  const out: { date: string; steps: number; source: string }[] = [];
  const now = new Date();
  for (let i = 0; i < days; i++) {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const end = i === 0 ? now : new Date(now.getFullYear(), now.getMonth(), now.getDate() - i + 1);
    const date = dayString(start);
    if (date < surgeryDate) break;
    try {
      const r = await Pedometer.getStepCountAsync(start, end);
      out.push({ date, steps: Math.max(0, Math.round(r.steps)), source: "phone" });
    } catch {
      // A day the phone has no data for is skipped, not sent as zero.
    }
  }
  if (out.length === 0) return { synced: 0 };
  const r = await api.activity(out);
  return { synced: r.saved };
}
