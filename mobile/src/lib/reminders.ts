import { Platform } from "react-native";
import * as Notifications from "expo-notifications";
import type { ScheduleItem } from "./api";

/**
 * Check in reminders are local notifications scheduled on the phone from the
 * server's schedule. They work offline and in Expo Go. iOS keeps at most 64
 * pending local notifications, so only the next 30 are scheduled; the list is
 * refreshed every time the app opens.
 */
const MAX_SCHEDULED = 30;
export const CHECKIN_CATEGORY = "checkin";

export function configureNotifications() {
  if (Platform.OS === "web") return;
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
  });
}

export async function ensurePermission(): Promise<boolean> {
  if (Platform.OS === "web") return false;
  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync("checkins", {
      name: "Check in reminders",
      importance: Notifications.AndroidImportance.HIGH,
    });
  }
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return true;
  const asked = await Notifications.requestPermissionsAsync();
  return asked.granted;
}

/** Local Date for a calendar day at HH:MM in the phone's own time zone. */
export function reminderDate(day: string, time: string): Date {
  const [y, m, d] = day.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  return new Date(y!, m! - 1, d!, hh ?? 10, mm ?? 0, 0, 0);
}

export async function scheduleReminders(items: ScheduleItem[], reminderTime: string, firstName: string): Promise<number> {
  if (Platform.OS === "web") return 0;
  const perm = await Notifications.getPermissionsAsync();
  if (!perm.granted) return 0;
  await Notifications.cancelAllScheduledNotificationsAsync();
  const now = Date.now();
  const due = items
    .filter((c) => c.state === "upcoming" || c.state === "open")
    .map((c) => ({ c, at: reminderDate(c.date, reminderTime) }))
    .filter(({ at }) => at.getTime() > now + 60_000)
    .slice(0, MAX_SCHEDULED);
  for (const { c, at } of due) {
    await Notifications.scheduleNotificationAsync({
      content: {
        title: `${c.label} check in`,
        body: `Hi ${firstName}, tap to answer out loud. It takes about a minute.`,
        data: { checkinId: c.id, url: "/checkin" },
        ...(Platform.OS === "android" ? { channelId: "checkins" } : {}),
      },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: at, ...(Platform.OS === "android" ? { channelId: "checkins" } : {}) },
    });
  }
  return due.length;
}

export async function cancelReminders() {
  if (Platform.OS === "web") return;
  await Notifications.cancelAllScheduledNotificationsAsync();
}
