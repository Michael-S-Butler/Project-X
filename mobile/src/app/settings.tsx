import { useState } from "react";
import { Alert, Platform, Switch, View } from "react-native";
import { router } from "expo-router";
import { label } from "@projectx/shared";
import { Button, Card, Chips, Field, H1, H2, Notice, P, Screen } from "../components/ui";
import { api } from "../lib/api";
import { friendlyDate, friendlyTime } from "../lib/format";
import { cancelReminders, ensurePermission, scheduleReminders } from "../lib/reminders";
import { useSession } from "../lib/session";
import { stepHistorySupported, syncSteps } from "../lib/steps";
import { space } from "../lib/theme";

const REMINDER_TIMES = ["08:00", "10:00", "12:00", "15:00", "18:00", "20:00"];

function confirm(title: string, message: string, action: string): Promise<boolean> {
  if (Platform.OS === "web") return Promise.resolve(globalThis.confirm?.(`${title}\n\n${message}`) ?? false);
  return new Promise((resolve) =>
    Alert.alert(title, message, [
      { text: "Cancel", style: "cancel", onPress: () => resolve(false) },
      { text: action, style: "destructive", onPress: () => resolve(true) },
    ]),
  );
}

export default function Settings() {
  const { me, refresh, signOut } = useSession();
  const [phone, setPhone] = useState(me?.patient.phone ?? "");
  const [msg, setMsg] = useState<{ tone: "good" | "bad"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  if (!me) return null;
  const p = me.patient;

  async function run(fn: () => Promise<unknown>, ok: string) {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      await refresh();
      setMsg({ tone: "good", text: ok });
    } catch (err) {
      setMsg({ tone: "bad", text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function rescheduleFor(time: string) {
    if (p.channel !== "app") return;
    if (!(await ensurePermission())) return;
    const { checkins } = await api.schedule();
    await scheduleReminders(checkins, time, p.firstName);
  }

  return (
    <Screen footer={<Button title="Back" variant="secondary" onPress={() => router.back()} />}>
      <H1>Settings</H1>
      {msg ? <Notice tone={msg.tone}>{msg.text}</Notice> : null}

      <Card>
        <H2>Your surgery</H2>
        <P>
          {label(me.case.procedure)}, {label(me.case.region).toLowerCase()} · {friendlyDate(me.case.surgery_date)}
        </P>
        {me.case.surgeon_name ? <P muted>{me.case.surgeon_name}</P> : null}
        {p.practice ? <P muted>Sharing check in activity with {p.practice}</P> : null}
        {p.employer ? <P muted>Employer plan: {p.employer}</P> : null}
      </Card>

      <Card>
        <H2>Check ins</H2>
        <Chips
          label="Check in channel"
          options={[
            { value: "app", label: "In this app" },
            { value: "phone", label: "Phone call" },
          ]}
          value={p.channel}
          onChange={(channel) =>
            run(async () => {
              await api.settings({ channel, phone: phone.trim() || null });
              if (channel === "phone") await cancelReminders();
              else await rescheduleFor(p.reminderTime);
            }, channel === "phone" ? "We'll call you for check ins." : "We'll remind you in the app.")
          }
        />
        <Field label="Phone number" keyboardType="phone-pad" value={phone} onChangeText={setPhone} maxLength={20} />
        <Button title="Save phone number" variant="secondary" loading={busy} onPress={() => run(() => api.settings({ phone: phone.trim() || null }), "Phone number saved.")} />
        <P small muted>Reminder time</P>
        <Chips
          label="Reminder time"
          options={REMINDER_TIMES.map((t) => ({ value: t, label: friendlyTime(t) }))}
          value={p.reminderTime}
          onChange={(t) =>
            run(async () => {
              await api.settings({ reminderTime: t });
              await rescheduleFor(t);
            }, `Reminders moved to ${friendlyTime(t)}.`)
          }
          columns={3}
        />
      </Card>

      <Card>
        <H2>Privacy</H2>
        <View style={{ flexDirection: "row", alignItems: "center", gap: space.m }}>
          <View style={{ flex: 1 }}>
            <P>Record and transcribe my spoken answers</P>
          </View>
          <Switch value={p.consentVoice} onValueChange={(voice) => run(() => api.consent({ voice }), voice ? "Voice answers on." : "Voice answers off. You'll type answers.")} />
        </View>
        {p.practice ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: space.m }}>
            <View style={{ flex: 1 }}>
              <P>Share check in activity with {p.practice}</P>
            </View>
            <Switch value onValueChange={() => run(() => api.consent({ practiceShare: false }), "Your practice no longer sees your check in activity.")} />
          </View>
        ) : null}
      </Card>

      <Card>
        <H2>Steps</H2>
        <P muted>{stepHistorySupported() ? "Your phone's step count shows activity even on days you don't check in." : "Step history comes to Android in a later test version."}</P>
        {stepHistorySupported() ? (
          <Button
            title="Sync steps now"
            variant="secondary"
            onPress={() =>
              run(async () => {
                const r = await syncSteps(me.case.surgery_date);
                if (r.reason) throw new Error(r.reason);
              }, "Steps synced.")
            }
          />
        ) : null}
      </Card>

      <Card tone="bad">
        <H2>Leave Project X</H2>
        <P>This stops all reminders and calls and permanently deletes everything you have shared.</P>
        <Button
          title="Delete my data and leave"
          variant="danger"
          onPress={async () => {
            if (!(await confirm("Delete everything?", "Your check ins and recovery record will be permanently deleted. This cannot be undone.", "Delete"))) return;
            try {
              await api.deleteAccount();
              await cancelReminders();
              await signOut();
              router.replace("/welcome");
            } catch (err) {
              setMsg({ tone: "bad", text: (err as Error).message });
            }
          }}
        />
      </Card>
    </Screen>
  );
}
