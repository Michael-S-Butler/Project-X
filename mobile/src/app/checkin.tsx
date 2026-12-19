import { useCallback, useEffect, useMemo, useState } from "react";
import { router, useLocalSearchParams } from "expo-router";
import { Pressable, Text, View } from "react-native";
import * as Speech from "expo-speech";
import { emptyAnswers, MILESTONE_LABELS, type CheckinAnswers, type MilestoneType, type Question } from "@projectx/shared";
import { AnswerPicker, asResponseText, describe, getAnswer, isAnswered, setAnswer, type AnswerValue } from "../components/AnswerPicker";
import { Button, Card, H1, Loading, Notice, P, Progress, Screen } from "../components/ui";
import { VoiceAnswer, type VoiceResult } from "../components/VoiceAnswer";
import { api, ApiError, type CurrentCheckin, type ResponseItem } from "../lib/api";
import { useSession } from "../lib/session";
import { radius, space, type, useColors } from "../lib/theme";

type Phase = "loading" | "none" | "asking" | "interpreting" | "confirm" | "saving" | "done" | "error";

interface Entry {
  text: string;
  inputMode: "voice" | "text";
  /** Set when the patient tapped an answer, so it needs no interpretation. */
  direct?: AnswerValue;
}

export default function Checkin() {
  const c = useColors();
  const { me } = useSession();
  const params = useLocalSearchParams<{ voice?: string }>();
  const voiceAllowed = me?.patient.consentVoice ?? false;

  const [phase, setPhase] = useState<Phase>("loading");
  const [data, setData] = useState<CurrentCheckin | null>(null);
  const [index, setIndex] = useState(0);
  const [entries, setEntries] = useState<Record<string, Entry>>({});
  const [voiceMode, setVoiceMode] = useState(params.voice !== "0" && voiceAllowed);
  const [speak, setSpeak] = useState(true);
  const [transcribing, setTranscribing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [answers, setAnswers] = useState<CheckinAnswers>(emptyAnswers());
  const [method, setMethod] = useState<string>("direct");
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [recorded, setRecorded] = useState<MilestoneType[]>([]);

  const questions: Question[] = useMemo(() => data?.questions ?? [], [data]);
  const q = questions[index];

  useEffect(() => {
    (async () => {
      try {
        const cur = await api.current();
        setData(cur);
        setPhase(cur.checkin ? "asking" : "none");
      } catch (err) {
        setError((err as Error).message);
        setPhase("error");
      }
    })();
    return () => {
      void Speech.stop();
    };
  }, []);

  // Read each question aloud in voice mode.
  useEffect(() => {
    if (phase !== "asking" || !q || !voiceMode || !speak) return;
    void Speech.stop();
    Speech.speak(q.prompt, { language: "en-US", rate: 0.95 });
  }, [phase, q, voiceMode, speak]);

  const record = useCallback((id: string, entry: Entry) => setEntries((e) => ({ ...e, [id]: entry })), []);

  async function onVoice(r: VoiceResult) {
    if (!q || !data?.checkin) return;
    setTranscribing(true);
    setNotice(null);
    try {
      const { text } = await api.transcribe(data.checkin.id, q.id, r.uri, r.mimeType, r.blob);
      if (!text.trim()) {
        setNotice("We didn't catch that. Please try again, a little closer to the phone.");
      } else {
        record(q.id, { text, inputMode: "voice" });
      }
    } catch (err) {
      const e = err as ApiError;
      if (e.status === 503) {
        setVoiceMode(false);
        setNotice("Voice answers aren't available right now, so please tap your answers.");
      } else {
        setNotice(e.message);
      }
    } finally {
      setTranscribing(false);
    }
  }

  function goNext() {
    setNotice(null);
    if (index < questions.length - 1) setIndex(index + 1);
    else void interpret();
  }

  async function interpret() {
    if (!data?.checkin) return;
    void Speech.stop();
    const responses: ResponseItem[] = questions.filter((qq) => entries[qq.id]?.text).map((qq) => ({ questionId: qq.id, text: entries[qq.id]!.text, inputMode: entries[qq.id]!.inputMode }));
    const anyVoice = responses.some((r) => r.inputMode === "voice");
    let base = emptyAnswers();
    let how = "direct";
    if (anyVoice) {
      setPhase("interpreting");
      try {
        const r = await api.interpret(data.checkin.id, responses);
        base = r.answers;
        how = r.method;
      } catch (err) {
        setNotice((err as Error).message);
      }
    }
    // Tapped answers are exact; they override anything interpreted.
    for (const qq of questions) {
      const d = entries[qq.id]?.direct;
      if (d !== undefined) base = setAnswer(qq, base, d);
    }
    setAnswers(base);
    setMethod(how);
    setEditing(null);
    setPhase("confirm");
  }

  async function save() {
    if (!data?.checkin) return;
    const missing = questions.filter((qq) => !isAnswered(qq, answers));
    if (missing.length) {
      setEditing(missing[0]!.id);
      setNotice("Please answer the highlighted question.");
      return;
    }
    setPhase("saving");
    setNotice(null);
    try {
      const responses: ResponseItem[] = questions.map((qq) => ({
        questionId: qq.id,
        text: entries[qq.id]?.text || asResponseText(qq, getAnswer(qq, answers)),
        inputMode: entries[qq.id]?.inputMode ?? "text",
      }));
      const r = await api.complete(data.checkin.id, responses, answers, method);
      setRecorded(r.milestonesRecorded as MilestoneType[]);
      setPhase("done");
    } catch (err) {
      setNotice((err as Error).message);
      setPhase("confirm");
    }
  }

  if (phase === "loading") return <Loading />;
  if (phase === "error")
    return (
      <Screen footer={<Button title="Back" onPress={() => router.back()} />}>
        <Notice tone="bad">{error}</Notice>
      </Screen>
    );
  if (phase === "none")
    return (
      <Screen footer={<Button title="Back to home" onPress={() => router.dismissTo("/")} />}>
        <H1>No check in right now</H1>
        <P muted>{data?.next ? `Your next one is ${data.next.label}. We'll remind you.` : "You're all done."}</P>
      </Screen>
    );
  if (phase === "interpreting" || phase === "saving") return <Loading label={phase === "saving" ? "Saving" : "Reading your answers"} />;

  if (phase === "done") {
    return (
      <Screen footer={<Button title="Back to home" onPress={() => router.dismissTo("/")} />}>
        <View style={{ alignItems: "center", gap: space.m, marginTop: space.xxl }}>
          <Text style={{ fontSize: 64 }}>✅</Text>
          <H1>Check in saved</H1>
          <P muted center>
            Thank you, {me?.patient.firstName}. Every check in adds to your recovery record.
          </P>
        </View>
        {recorded.length ? (
          <Card tone="good">
            <Text style={{ fontSize: type.large, fontWeight: "700", color: c.good }}>🎉 Milestone{recorded.length > 1 ? "s" : ""} reached</Text>
            {recorded.map((m) => (
              <P key={m}>{MILESTONE_LABELS[m]}</P>
            ))}
          </Card>
        ) : null}
      </Screen>
    );
  }

  if (phase === "confirm") {
    return (
      <Screen
        footer={
          <>
            {notice ? <Notice tone="bad">{notice}</Notice> : null}
            <Button title="Save check in" onPress={save} />
          </>
        }
      >
        <H1>Is this right?</H1>
        <P muted>Tap any answer to change it.</P>
        {questions.map((qq) => {
          const ok = isAnswered(qq, answers);
          const open = editing === qq.id;
          return (
            <Card key={qq.id} tone={!ok ? "warn" : undefined}>
              <Pressable accessibilityRole="button" accessibilityLabel={`${qq.prompt} Answer: ${describe(qq, getAnswer(qq, answers))}. Tap to change.`} onPress={() => setEditing(open ? null : qq.id)}>
                <P small muted>
                  {shortLabel(qq)}
                </P>
                <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: space.s }}>
                  <Text style={{ fontSize: type.large, fontWeight: "700", color: ok ? c.text : c.warn, flex: 1 }}>{ok ? describe(qq, getAnswer(qq, answers)) : "Needs an answer"}</Text>
                  <Text style={{ color: c.accent, fontWeight: "600" }}>{open ? "Done" : "Change"}</Text>
                </View>
                {entries[qq.id]?.inputMode === "voice" ? (
                  <P small muted>
                    You said: “{entries[qq.id]!.text}”
                  </P>
                ) : null}
              </Pressable>
              {open ? (
                <View style={{ marginTop: space.s }}>
                  <AnswerPicker question={qq} value={getAnswer(qq, answers)} onChange={(v) => setAnswers((a) => setAnswer(qq, a, v))} />
                </View>
              ) : null}
            </Card>
          );
        })}
      </Screen>
    );
  }

  // Asking
  if (!q) return <Loading />;
  const entry = entries[q.id];
  return (
    <Screen
      footer={
        <>
          {notice ? <Notice>{notice}</Notice> : null}
          <View style={{ flexDirection: "row", gap: space.s }}>
            <View style={{ flex: 1 }}>
              <Button title={index === 0 ? "Cancel" : "Back"} variant="secondary" onPress={() => (index === 0 ? router.back() : (setNotice(null), setIndex(index - 1)))} />
            </View>
            <View style={{ flex: 2 }}>
              <Button title={entry ? (index === questions.length - 1 ? "Review answers" : "Next") : "Skip for now"} variant={entry ? "primary" : "ghost"} onPress={goNext} disabled={transcribing} />
            </View>
          </View>
        </>
      }
    >
      <View style={{ gap: space.s }}>
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
          <P small muted>
            {data?.checkin?.label} · question {index + 1} of {questions.length}
          </P>
          {voiceMode ? (
            <Pressable
              accessibilityRole="switch"
              accessibilityState={{ checked: speak }}
              accessibilityLabel="Read questions aloud"
              onPress={() => {
                if (speak) void Speech.stop();
                setSpeak(!speak);
              }}
              hitSlop={10}
            >
              <Text style={{ fontSize: type.small, color: c.accent, fontWeight: "600" }}>{speak ? "🔊 Reading aloud" : "🔈 Read aloud off"}</Text>
            </Pressable>
          ) : null}
        </View>
        <Progress step={index + 1} total={questions.length} />
      </View>

      <Text style={{ fontSize: type.title - 2, fontWeight: "700", color: c.text, lineHeight: (type.title - 2) * 1.3 }} accessibilityRole="header">
        {q.prompt}
      </Text>

      {voiceMode ? (
        <>
          <VoiceAnswer disabled={transcribing} onStart={() => void Speech.stop()} onRecorded={onVoice} onError={setNotice} />
          {transcribing ? <P muted center>Listening back…</P> : null}
          {entry?.inputMode === "voice" ? (
            <Card style={{ backgroundColor: c.cardAlt, borderRadius: radius.l }}>
              <P small muted>
                We heard
              </P>
              <Text style={{ fontSize: type.large, color: c.text }}>“{entry.text}”</Text>
              <P small muted>
                Not right? Tap the microphone to say it again.
              </P>
            </Card>
          ) : null}
          <Button
            title="Tap an answer instead"
            variant="ghost"
            onPress={() => {
              void Speech.stop();
              setVoiceMode(false);
            }}
          />
        </>
      ) : (
        <>
          <AnswerPicker
            question={q}
            value={entry?.direct ?? null}
            onChange={(v) => {
              record(q.id, { text: asResponseText(q, v), inputMode: "text", direct: v });
            }}
          />
          {voiceAllowed ? <Button title="🎙️ Answer out loud instead" variant="ghost" onPress={() => setVoiceMode(true)} /> : null}
        </>
      )}
    </Screen>
  );
}

function shortLabel(q: Question): string {
  switch (q.id) {
    case "pain":
      return "Pain today";
    case "satisfaction_surgeon":
      return "Satisfaction with your surgeon";
    case "satisfaction_facility":
      return "Satisfaction with the hospital or center";
    default:
      if (q.milestone) return MILESTONE_LABELS[q.milestone];
      if (q.type === "promis") return q.prompt.split("?")[0] + "?";
      return q.prompt;
  }
}
