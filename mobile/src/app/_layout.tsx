import { useEffect } from "react";
import { Platform } from "react-native";
import { Stack } from "expo-router/stack";
import { router } from "expo-router";
import { StatusBar } from "expo-status-bar";
import * as Notifications from "expo-notifications";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { SessionProvider } from "../lib/session";
import { configureNotifications } from "../lib/reminders";
import { useColors } from "../lib/theme";

configureNotifications();

/** Opens the check in when the patient taps a reminder, whether the app was closed or not. */
function useReminderTaps() {
  useEffect(() => {
    if (Platform.OS === "web") return;
    let handled: string | null = null;
    const open = (r: Notifications.NotificationResponse | null) => {
      if (!r || handled === r.notification.request.identifier) return;
      handled = r.notification.request.identifier;
      router.push({ pathname: "/checkin", params: { voice: "1" } });
    };
    Notifications.getLastNotificationResponseAsync().then(open);
    const sub = Notifications.addNotificationResponseReceivedListener(open);
    return () => sub.remove();
  }, []);
}

export default function RootLayout() {
  const c = useColors();
  useReminderTaps();
  return (
    <SafeAreaProvider>
      <SessionProvider>
        <StatusBar style="auto" />
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: c.bg },
          }}
        >
          <Stack.Screen name="index" />
          <Stack.Screen name="welcome" />
          <Stack.Screen name="enroll" />
          <Stack.Screen name="checkin" options={{ gestureEnabled: false }} />
          <Stack.Screen name="scorecard" />
          <Stack.Screen name="settings" />
        </Stack>
      </SessionProvider>
    </SafeAreaProvider>
  );
}
