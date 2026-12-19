import { router } from "expo-router";
import { DEMO } from "../lib/api";
import { createSamplePatient } from "../lib/demoBackend";
import { useSession } from "../lib/session";
import { Text, View } from "react-native";
import { Button, Card, H1, P, Screen } from "../components/ui";
import { space, type, useColors } from "../lib/theme";

const POINTS = [
  ["🎙️", "Answer out loud", "A reminder pops up, you answer a few short questions by talking. Typing works too."],
  ["⏱️", "About a minute", "Daily for 2 weeks, then weekly until 3 months, then monthly until a year."],
  ["📈", "See your recovery", "Your own scorecard shows pain, milestones and activity over time."],
  ["🤝", "Help others", "Your answers, combined with others, show which spine treatments work best."],
] as const;

export default function Welcome() {
  const c = useColors();
  const { signIn } = useSession();
  return (
    <Screen
      footer={
        <>
          <Button title="Get started" onPress={() => router.push("/enroll")} />
          {DEMO ? (
            <Button
              title="Preview with a sample patient"
              variant="secondary"
              onPress={async () => {
                await signIn(createSamplePatient());
                router.replace("/");
              }}
            />
          ) : null}
          <P small muted center>
            Free for patients. Takes about 3 minutes to set up.
          </P>
        </>
      }
    >
      <View style={{ gap: space.s, marginTop: space.xl }}>
        <Text style={{ fontSize: type.small, fontWeight: "700", color: c.accent, letterSpacing: 1 }}>PROJECT X · TEST VERSION</Text>
        <H1>Track your recovery after spine surgery</H1>
        <P muted>Project X keeps a simple record of how you are doing after surgery, in your own words.</P>
        {DEMO ? (
          <P small muted>
            This is a preview. Everything you enter stays in this browser. Voice answers need the live server, so tap or type here.
          </P>
        ) : null}
      </View>
      {POINTS.map(([icon, title, body]) => (
        <Card key={title} style={{ flexDirection: "row", gap: space.m, alignItems: "flex-start" }}>
          <Text style={{ fontSize: 28 }} accessibilityElementsHidden>
            {icon}
          </Text>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ fontSize: type.body, fontWeight: "700", color: c.text }}>{title}</Text>
            <P muted>{body}</P>
          </View>
        </Card>
      ))}
      <Card tone="warn">
        <P>
          Project X is not medical care and does not give medical advice. It does not watch your answers for problems. If you have a concern about your recovery,
          contact your care team. In an emergency, call 911.
        </P>
      </Card>
    </Screen>
  );
}
