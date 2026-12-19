import { useCallback, useRef, useState } from "react";
import { Redirect, router, useFocusEffect } from "expo-router";
import { Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Button, Card, Loading, Notice, P } from "../components/ui";
import { PainBars } from "../components/charts";
import { api, type CurrentCheckin, type Scorecard } from "../lib/api";
import { friendlyDate } from "../lib/format";
import { scheduleReminders } from "../lib/reminders";
import { useSession } from "../lib/session";
import { syncSteps } from "../lib/steps";
import { radius, space, type, useColors } from "../lib/theme";

export default function Home() {
  const { ready, token, me } = useSession();
  const c = useColors();
  const [current, setCurrent] = useState<CurrentCheckin | null>(null);
  const [card, setCard] = useState<Scorecard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const backgroundDone = useRef(false);

  const load = useCallback(async () => {
    try {
      setError(null);
      const [cur, sc] = await Promise.all([api.current(), api.scorecard()]);
      setCurrent(cur);
      setCard(sc);
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (!token) return;
      void load();
      // Once per app open: refresh reminders and send recent steps.
      if (!backgroundDone.current && me) {
        backgroundDone.current = true;
        void (async () => {
          try {
            if (me.patient.channel === "app") {
              const { checkins } = await api.schedule();
              await scheduleReminders(checkins, me.patient.reminderTime, me.patient.firstName);
            }
            await syncSteps(me.case.surgery_date);
          } catch {
            // Background work never interrupts the home screen.
          }
        })();
      }
    }, [token, me, load]),
  );

  if (!ready) return <Loading />;
  if (!token) return <Redirect href="/welcome" />;
  if (!me || !card) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
        {error ? (
          <View style={{ padding: space.xl, gap: space.m }}>
            <Notice tone="bad">{error}</Notice>
            <Button title="Try again" onPress={load} />
          </View>
        ) : (
          <Loading />
        )}
      </SafeAreaView>
    );
  }

  const postOpDay = Math.round((Date.parse(`${card.today}T00:00:00Z`) - Date.parse(`${me.case.surgery_date}T00:00:00Z`)) / 86_400_000);
  const reached = card.milestones.filter((m) => m.achieved).length;
  const applicable = card.milestones.filter((m) => !m.notApplicable).length;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView
        contentContainerStyle={{ padding: space.xl, gap: space.l, paddingBottom: space.xxl * 2, maxWidth: 640, width: "100%", alignSelf: "center" }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => (setRefreshing(true), await load(), setRefreshing(false))} />}
      >
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: type.small, color: c.text2 }}>{postOpDay >= 0 ? `Day ${postOpDay} after surgery` : `Surgery in ${-postOpDay} days`}</Text>
            <Text accessibilityRole="header" style={{ fontSize: type.title, fontWeight: "700", color: c.text }}>
              Hi {me.patient.firstName}
            </Text>
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel="Settings" onPress={() => router.push("/settings")} hitSlop={12} style={{ padding: space.s }}>
            <Text style={{ fontSize: 26 }}>⚙️</Text>
          </Pressable>
        </View>

        {error ? <Notice tone="bad">{error}</Notice> : null}

        {current?.checkin ? (
          <Card tone="accent" style={{ padding: space.xl, gap: space.m }}>
            <Text style={{ fontSize: type.small, fontWeight: "700", color: c.accent, letterSpacing: 0.5 }}>READY NOW</Text>
            <Text style={{ fontSize: type.large, fontWeight: "700", color: c.text }}>{current.checkin.label} check in</Text>
            <P muted>
              {current.questions?.length ?? 0} short questions, about {Math.max(1, Math.round((current.questions?.length ?? 5) / 5))} minute
              {(current.questions?.length ?? 5) > 7 ? "s" : ""}.
            </P>
            {me.patient.consentVoice ? (
              <>
                <Button title="🎙️  Answer out loud" onPress={() => router.push({ pathname: "/checkin", params: { voice: "1" } })} />
                <Button title="Type my answers" variant="secondary" onPress={() => router.push({ pathname: "/checkin", params: { voice: "0" } })} />
              </>
            ) : (
              <Button title="Start check in" onPress={() => router.push({ pathname: "/checkin", params: { voice: "0" } })} />
            )}
          </Card>
        ) : (
          <Card tone="good" style={{ padding: space.xl }}>
            <Text style={{ fontSize: type.large, fontWeight: "700", color: c.good }}>✓ You're all caught up</Text>
            <P>
              {current?.next
                ? `Next check in: ${current.next.label}, ${friendlyDate(current.next.date)}.${me.patient.channel === "phone" ? " We'll call you." : " We'll remind you."}`
                : "Your 12 months of check ins are complete. Thank you!"}
            </P>
          </Card>
        )}

        <View style={{ flexDirection: "row", gap: space.m }}>
          <Tile label="Streak" value={`${card.compliance.streak}`} note={card.compliance.streak === 1 ? "check in" : "in a row"} />
          <Tile label="Done" value={`${card.compliance.completed}`} note={`of ${card.compliance.due + card.compliance.openNow} so far`} />
          <Tile label="Milestones" value={`${reached}/${applicable}`} note="reached" />
        </View>

        <Pressable accessibilityRole="button" onPress={() => router.push("/scorecard")}>
          <Card>
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
              <Text style={{ fontSize: type.body, fontWeight: "700", color: c.text }}>Your pain over time</Text>
              <Text style={{ color: c.accent, fontSize: type.small, fontWeight: "600" }}>Full scorecard ›</Text>
            </View>
            {card.pain.length ? <PainBars points={card.pain.slice(-14)} height={90} /> : <P muted>Your pain scores will show here after your first check in.</P>}
          </Card>
        </Pressable>

        <Card>
          <Text style={{ fontSize: type.body, fontWeight: "700", color: c.text }}>Recovery milestones</Text>
          {card.milestones.map((m) => (
            <View key={m.type} style={{ flexDirection: "row", alignItems: "center", gap: space.m, paddingVertical: 6 }}>
              <View
                style={{
                  width: 26,
                  height: 26,
                  borderRadius: radius.pill,
                  backgroundColor: m.achieved ? c.good : c.cardAlt,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Text style={{ color: "#fff", fontWeight: "800" }}>{m.achieved ? "✓" : ""}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <P>{m.label}</P>
                <P small muted>
                  {m.achieved ? `Day ${m.postOpDay} after surgery` : m.notApplicable ? "Does not apply" : "Not yet"}
                </P>
              </View>
            </View>
          ))}
        </Card>
        <P small muted center>
          Project X is not medical care. Contact your care team with any concern about your recovery. In an emergency, call 911.
        </P>
      </ScrollView>
    </SafeAreaView>
  );
}

function Tile({ label, value, note }: { label: string; value: string; note: string }) {
  const c = useColors();
  return (
    <View style={{ flex: 1, backgroundColor: c.card, borderRadius: radius.l, padding: space.m, borderWidth: 1, borderColor: c.border }}>
      <Text style={{ color: c.text2, fontSize: type.small }}>{label}</Text>
      <Text style={{ color: c.text, fontSize: type.hero, fontWeight: "700" }}>{value}</Text>
      <Text style={{ color: c.text2, fontSize: 12 }}>{note}</Text>
    </View>
  );
}
