import { useCallback, useState } from "react";
import { router, useFocusEffect } from "expo-router";
import { Text, View } from "react-native";
import { PainBars, StepBars } from "../components/charts";
import { Button, Card, H1, H2, Loading, Notice, P, Screen } from "../components/ui";
import { api, type Scorecard } from "../lib/api";
import { friendlyDate } from "../lib/format";
import { stepHistorySupported } from "../lib/steps";
import { space, type, useColors } from "../lib/theme";

export default function ScorecardScreen() {
  const c = useColors();
  const [card, setCard] = useState<Scorecard | null>(null);
  const [error, setError] = useState<string | null>(null);

  useFocusEffect(
    useCallback(() => {
      api.scorecard().then(setCard, (e: Error) => setError(e.message));
    }, []),
  );

  if (error) return <Screen footer={<Button title="Back" onPress={() => router.back()} />}><Notice tone="bad">{error}</Notice></Screen>;
  if (!card) return <Loading />;
  const rate = card.compliance.rate === null ? null : Math.round(100 * card.compliance.rate);

  return (
    <Screen footer={<Button title="Back" variant="secondary" onPress={() => router.back()} />}>
      <H1>Your scorecard</H1>
      <P muted>Your own record, in your own words. It is not compared with anyone else.</P>

      <Card>
        <H2>Check ins</H2>
        <View style={{ flexDirection: "row", gap: space.l }}>
          <Big value={`${card.compliance.completed}`} label="completed" />
          <Big value={rate === null ? "—" : `${rate}%`} label="of those due" />
          <Big value={`${card.compliance.streak}`} label="in a row" />
        </View>
        <P small muted>
          {card.next ? `Next: ${card.next.label}, ${friendlyDate(card.next.date)}.` : "No more check ins scheduled."} {card.compliance.totalScheduled} check ins over 12
          months in total.
        </P>
      </Card>

      <Card>
        <H2>Pain, 0 to 10</H2>
        {card.pain.length ? <PainBars points={card.pain} /> : <P muted>No pain scores yet.</P>}
      </Card>

      <Card>
        <H2>Milestones</H2>
        {card.milestones.map((m) => (
          <View key={m.type} style={{ flexDirection: "row", justifyContent: "space-between", paddingVertical: 6, gap: space.m }}>
            <View style={{ flex: 1 }}>
              <P>{m.label}</P>
            </View>
            <Text style={{ color: m.achieved ? c.good : c.text2, fontSize: type.body, fontWeight: m.achieved ? "700" : "400" }}>
              {m.achieved ? `✓ Day ${m.postOpDay}` : m.notApplicable ? "Does not apply" : "Not yet"}
            </Text>
          </View>
        ))}
      </Card>

      <Card>
        <H2>Physical function survey</H2>
        {card.promis.length ? (
          card.promis.map((p) => (
            <View key={p.date} style={{ flexDirection: "row", justifyContent: "space-between", paddingVertical: 4 }}>
              <P>{p.label}</P>
              <Text style={{ color: c.text, fontSize: type.body, fontWeight: "700" }}>{p.raw} of 20</Text>
            </View>
          ))
        ) : (
          <P muted>Asked at enrollment, 6 weeks, 3, 6 and 12 months.</P>
        )}
        <P small muted>Higher means you can do more of these everyday activities without difficulty.</P>
      </Card>

      <Card>
        <H2>Daily steps</H2>
        {card.steps.length ? (
          <StepBars points={card.steps} />
        ) : (
          <P muted>{stepHistorySupported() ? "Steps appear here after you allow Motion and Fitness access." : "Step history comes to Android in a later test version."}</P>
        )}
      </Card>
    </Screen>
  );
}

function Big({ value, label }: { value: string; label: string }) {
  const c = useColors();
  return (
    <View style={{ flex: 1 }}>
      <Text style={{ fontSize: type.hero, fontWeight: "700", color: c.text }}>{value}</Text>
      <Text style={{ fontSize: type.small, color: c.text2 }}>{label}</Text>
    </View>
  );
}
