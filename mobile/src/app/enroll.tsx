import { useMemo, useState } from "react";
import { router } from "expo-router";
import { Pressable, Switch, Text, View } from "react-native";
import { getCalendars } from "expo-localization";
import { APPROACHES, CONSENT_VERSION, EXTENT, label, PROCEDURES, REGIONS, SPINE_LEVELS, TECHNIQUE } from "@projectx/shared";
import { Button, Card, Chips, Field, H1, H2, Notice, P, Progress, Screen } from "../components/ui";
import { api, ApiError } from "../lib/api";
import { deviceTimeZone, friendlyTime, isoToUs, localToday, maskDate, parseUsDate, shiftDay } from "../lib/format";
import { ensurePermission } from "../lib/reminders";
import { useSession } from "../lib/session";
import { space, type, useColors } from "../lib/theme";

const STEPS = ["About you", "Your surgery", "Surgery details", "Care team", "Check ins", "Connect", "Consent"] as const;
const REMINDER_TIMES = ["08:00", "10:00", "12:00", "15:00", "18:00", "20:00"];

const REGION_LEVELS: Record<string, readonly string[]> = {
  cervical: SPINE_LEVELS.filter((l) => l.startsWith("C") || l === "T1"),
  thoracic: SPINE_LEVELS.filter((l) => l.startsWith("T") || l === "L1"),
  lumbar: SPINE_LEVELS.filter((l) => l.startsWith("L") || l === "S1" || l === "T12"),
};

const opts = <T extends string>(values: readonly T[]) => values.map((v) => ({ value: v, label: label(v) }));

export default function Enroll() {
  const c = useColors();
  const { signIn } = useSession();
  const [step, setStep] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [firstName, setFirstName] = useState("");
  const [surgeryText, setSurgeryText] = useState("");
  const [procedure, setProcedure] = useState<string | null>(null);
  const [procedureOther, setProcedureOther] = useState("");
  const [region, setRegion] = useState<string | null>(null);
  const [levelFrom, setLevelFrom] = useState<string | null>(null);
  const [levelTo, setLevelTo] = useState<string | null>(null);
  const [extent, setExtent] = useState<string>("unknown");
  const [technique, setTechnique] = useState<string>("unknown");
  const [approach, setApproach] = useState<string>("unknown");
  const [surgeonName, setSurgeonName] = useState("");
  const [facility, setFacility] = useState("");
  const [hasHardware, setHasHardware] = useState<"yes" | "no" | "unknown">("unknown");
  const [hardware, setHardware] = useState("");
  const [channel, setChannel] = useState<"app" | "phone">("app");
  const [phone, setPhone] = useState("");
  const [reminderTime, setReminderTime] = useState("10:00");
  const [practiceCode, setPracticeCode] = useState("");
  const [employerCode, setEmployerCode] = useState("");
  const [consentVoice, setConsentVoice] = useState(true);
  const [consentPractice, setConsentPractice] = useState(true);
  const [consentEmployer, setConsentEmployer] = useState(true);
  const [agreed, setAgreed] = useState(false);

  const today = localToday();
  const surgeryDate = parseUsDate(surgeryText);
  const levels = region ? REGION_LEVELS[region]! : [];

  const stepError = useMemo((): string | null => {
    switch (step) {
      case 0:
        return firstName.trim() ? null : "Please enter your first name.";
      case 1:
        if (!surgeryDate) return "Enter your surgery date as MM/DD/YYYY.";
        if (surgeryDate > shiftDay(today, 30)) return "Please come back within 30 days of your surgery.";
        if (surgeryDate < shiftDay(today, -365)) return "Tracking covers the first year after surgery.";
        if (!procedure) return "Choose the procedure. Pick Other if it is not listed.";
        if (procedure === "other" && !procedureOther.trim()) return "Tell us the name of the procedure.";
        if (!region) return "Choose where on your spine the surgery was.";
        return null;
      case 4:
        if (channel === "phone" && phone.replace(/\D/g, "").length < 10) return "Enter your phone number with area code.";
        if (channel === "phone" && !consentVoice) return "Phone check ins need permission to record your voice.";
        return null;
      case 6:
        return agreed ? null : "Please read and agree to continue.";
      default:
        return null;
    }
  }, [step, firstName, surgeryDate, today, procedure, procedureOther, region, channel, phone, consentVoice, agreed]);

  function next() {
    if (stepError) {
      setError(stepError);
      return;
    }
    setError(null);
    if (step < STEPS.length - 1) setStep(step + 1);
    else void submit();
  }

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const tz = getCalendars()[0]?.timeZone ?? deviceTimeZone();
      const { token } = await api.enroll({
        firstName: firstName.trim(),
        phone: phone.trim() ? phone.trim() : null,
        timezone: tz,
        reminderTime,
        channel,
        practiceCode: practiceCode.trim() || null,
        employerCode: employerCode.trim() || null,
        consent: {
          version: CONSENT_VERSION,
          agreed: true,
          voice: consentVoice,
          practiceShare: !!practiceCode.trim() && consentPractice,
          employerAggregate: !!employerCode.trim() && consentEmployer,
        },
        case: {
          procedure,
          procedureOther: procedure === "other" ? procedureOther.trim() : null,
          region,
          levelFrom: levelFrom ?? null,
          levelTo: levelTo ?? levelFrom ?? null,
          extent,
          technique,
          approach,
          surgeonName: surgeonName.trim() || null,
          facility: facility.trim() || null,
          hardware: hasHardware === "yes" ? hardware.trim() || "Yes, type not known" : null,
          surgeryDate,
        },
      });
      await signIn(token);
      if (channel === "app") await ensurePermission();
      router.replace("/");
    } catch (err) {
      const e = err as ApiError;
      setError(e.issues?.length ? `${e.message} ${e.issues.map((i) => i.message).join(" ")}` : e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen
      footer={
        <>
          {error ? <Notice tone="bad">{error}</Notice> : null}
          <View style={{ flexDirection: "row", gap: space.s }}>
            <View style={{ flex: 1 }}>
              <Button title="Back" variant="secondary" onPress={() => (step === 0 ? router.back() : (setError(null), setStep(step - 1)))} />
            </View>
            <View style={{ flex: 2 }}>
              <Button title={step === STEPS.length - 1 ? "Agree and start" : "Continue"} onPress={next} loading={busy} />
            </View>
          </View>
        </>
      }
    >
      <View style={{ gap: space.s }}>
        <P small muted>
          Step {step + 1} of {STEPS.length}: {STEPS[step]}
        </P>
        <Progress step={step + 1} total={STEPS.length} />
      </View>

      {step === 0 ? (
        <>
          <H1>What should we call you?</H1>
          <Field label="First name" value={firstName} onChangeText={setFirstName} autoComplete="given-name" textContentType="givenName" maxLength={60} autoFocus />
          <P muted small>Only your first name is used, to greet you in reminders and calls.</P>
        </>
      ) : null}

      {step === 1 ? (
        <>
          <H1>Your surgery</H1>
          <Field
            label="Surgery date"
            placeholder="MM/DD/YYYY"
            keyboardType="number-pad"
            value={surgeryText}
            onChangeText={(t) => setSurgeryText(maskDate(t))}
            maxLength={10}
          />
          <Chips
            label="Quick pick"
            options={[0, 1, 2, 3, 7].map((d) => ({ value: shiftDay(today, -d), label: d === 0 ? "Today" : d === 1 ? "Yesterday" : `${d} days ago` }))}
            value={surgeryDate}
            onChange={(v) => setSurgeryText(isoToUs(v))}
          />
          <H2>Procedure</H2>
          <Chips options={opts(PROCEDURES)} value={procedure} onChange={setProcedure} columns={2} label="Procedure" />
          {procedure === "other" ? <Field label="Procedure name" value={procedureOther} onChangeText={setProcedureOther} maxLength={120} /> : null}
          <H2>Where on your spine</H2>
          <Chips
            options={opts(REGIONS)}
            value={region}
            onChange={(r) => {
              setRegion(r);
              setLevelFrom(null);
              setLevelTo(null);
            }}
            label="Region"
          />
        </>
      ) : null}

      {step === 2 ? (
        <>
          <H1>Surgery details</H1>
          <P muted>Answer what you know. Your surgery paperwork or patient portal usually lists these. Not sure is fine.</P>
          <H2>Levels</H2>
          <P small muted>The top and bottom vertebrae involved, such as L4 to L5.</P>
          <Text style={{ color: c.text2, fontSize: type.small, fontWeight: "600" }}>From</Text>
          <Chips options={levels.map((l) => ({ value: l, label: l }))} value={levelFrom} onChange={setLevelFrom} label="Top level" />
          <Text style={{ color: c.text2, fontSize: type.small, fontWeight: "600" }}>To</Text>
          <Chips options={levels.map((l) => ({ value: l, label: l }))} value={levelTo} onChange={setLevelTo} label="Bottom level" />
          <H2>How much was done</H2>
          <Chips options={opts(EXTENT)} value={extent} onChange={setExtent} label="Total or partial" />
          <H2>Type of surgery</H2>
          <Chips options={opts(TECHNIQUE)} value={technique} onChange={setTechnique} label="Open or minimally invasive" />
          <H2>Approach</H2>
          <Chips options={opts(APPROACHES)} value={approach} onChange={setApproach} columns={2} label="Approach" />
        </>
      ) : null}

      {step === 3 ? (
        <>
          <H1>Your care team</H1>
          <P muted>This lets results be compared across surgeons and hospitals. It is never used to rate your own care to you.</P>
          <Field label="Surgeon's name (optional)" value={surgeonName} onChangeText={setSurgeonName} placeholder="Dr. …" maxLength={120} />
          <Field label="Hospital or surgery center (optional)" value={facility} onChangeText={setFacility} maxLength={160} />
          <H2>Were screws, rods, plates or an implant used?</H2>
          <Chips
            options={[
              { value: "yes", label: "Yes" },
              { value: "no", label: "No" },
              { value: "unknown", label: "Not sure" },
            ]}
            value={hasHardware}
            onChange={setHasHardware}
            label="Hardware"
          />
          {hasHardware === "yes" ? <Field label="Implant name or maker, if you know it" value={hardware} onChangeText={setHardware} maxLength={160} /> : null}
        </>
      ) : null}

      {step === 4 ? (
        <>
          <H1>How do you want to check in?</H1>
          <Chips
            options={[
              { value: "app", label: "In this app" },
              { value: "phone", label: "Phone call" },
            ]}
            value={channel}
            onChange={setChannel}
            label="Check in channel"
          />
          <P muted>
            {channel === "app"
              ? "You get a reminder on your phone. Tap it and answer out loud, or type."
              : "An automated call asks the questions and you answer out loud. No app needed after today."}
          </P>
          <Field
            label={channel === "phone" ? "Phone number for calls" : "Phone number (optional)"}
            hint={channel === "phone" ? undefined : "Lets your practice reach you if you stop checking in, and lets you check in by calling."}
            keyboardType="phone-pad"
            textContentType="telephoneNumber"
            autoComplete="tel"
            value={phone}
            onChangeText={setPhone}
            maxLength={20}
          />
          <H2>Reminder time</H2>
          <Chips options={REMINDER_TIMES.map((t) => ({ value: t, label: friendlyTime(t) }))} value={reminderTime} onChange={setReminderTime} columns={3} label="Reminder time" />
        </>
      ) : null}

      {step === 5 ? (
        <>
          <H1>Connect (optional)</H1>
          <P muted>If your surgeon's office or your employer gave you a code, enter it here. You can skip this.</P>
          <Field label="Practice code" value={practiceCode} onChangeText={setPracticeCode} autoCapitalize="characters" autoCorrect={false} maxLength={40} />
          <P small muted>Your practice will see whether you are keeping up with check ins, so staff can follow up. They will not see your answers.</P>
          <Field label="Employer plan code" value={employerCode} onChangeText={setEmployerCode} autoCapitalize="characters" autoCorrect={false} maxLength={40} />
          <P small muted>
            Your employer pays for Project X. It only sees combined, de-identified numbers for groups of 10 or more people, never anything about you.
          </P>
        </>
      ) : null}

      {step === 6 ? (
        <>
          <H1>Your data and consent</H1>
          <Card>
            <P>
              <Text style={{ fontWeight: "700" }}>What Project X does. </Text>It records your answers about recovery (pain, pain medication, daily activities, work,
              driving, a short physical function survey and satisfaction) and, if your phone allows, your daily step count, for 12 months after surgery.
            </P>
            <P>
              <Text style={{ fontWeight: "700" }}>Not medical care. </Text>Project X does not give medical advice, does not diagnose, and does not watch your
              answers for problems. Contact your care team with any concern. In an emergency, call 911.
            </P>
            <P>
              <Text style={{ fontWeight: "700" }}>Voice. </Text>Spoken answers are sent to a transcription service and turned into text; the audio is then deleted.
              Your voice can carry signs about health, such as sounding out of breath. This test version does not analyze voice tone. If that is ever added, you
              will be asked first.
            </P>
            <P>
              <Text style={{ fontWeight: "700" }}>Who sees what. </Text>A linked practice sees whether you check in, not your answers. A linked employer sees only
              combined, de-identified numbers for groups of 10 or more. Combined results help show which spine treatments work.
            </P>
            <P>
              <Text style={{ fontWeight: "700" }}>Test version. </Text>This is an early test with friendly test users. It is not yet run on systems certified for
              medical records. You can delete everything at any time in Settings.
            </P>
          </Card>
          <ConsentRow label="Record and transcribe my spoken answers" value={consentVoice} onChange={setConsentVoice} hint="Off means you type your answers." />
          {practiceCode.trim() ? (
            <ConsentRow label="Share my check in activity with my practice" value={consentPractice} onChange={setConsentPractice} />
          ) : null}
          {employerCode.trim() ? (
            <ConsentRow label="Include me in de-identified group numbers for my employer" value={consentEmployer} onChange={setConsentEmployer} />
          ) : null}
          <Pressable
            accessibilityRole="checkbox"
            accessibilityState={{ checked: agreed }}
            onPress={() => setAgreed(!agreed)}
            style={{ flexDirection: "row", gap: space.m, alignItems: "center", paddingVertical: space.s }}
          >
            <View
              style={{
                width: 28,
                height: 28,
                borderRadius: 6,
                borderWidth: 2,
                borderColor: c.accent,
                backgroundColor: agreed ? c.accent : "transparent",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              {agreed ? <Text style={{ color: c.accentText, fontWeight: "800" }}>✓</Text> : null}
            </View>
            <View style={{ flex: 1 }}>
              <P>I have read this and agree to take part.</P>
            </View>
          </Pressable>
          {(practiceCode.trim() && !consentPractice) || (employerCode.trim() && !consentEmployer) ? (
            <Notice>A code you entered will not be linked unless you allow sharing above.</Notice>
          ) : null}
        </>
      ) : null}
    </Screen>
  );
}

function ConsentRow({ label: text, value, onChange, hint }: { label: string; value: boolean; onChange: (v: boolean) => void; hint?: string }) {
  return (
    <Card style={{ flexDirection: "row", alignItems: "center", gap: space.m }}>
      <View style={{ flex: 1, gap: 2 }}>
        <P>{text}</P>
        {hint ? <P small muted>{hint}</P> : null}
      </View>
      <Switch value={value} onValueChange={onChange} accessibilityLabel={text} />
    </Card>
  );
}
