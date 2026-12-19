import { useEffect, useRef, useState } from "react";
import { Animated, Easing, Platform, Pressable, Text, View } from "react-native";
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from "expo-audio";
import * as Haptics from "expo-haptics";
import { space, type, useColors } from "../lib/theme";

const MAX_SECONDS = 45;

export type VoiceResult = { uri: string; mimeType: string; blob?: Blob };

/**
 * Big tap to talk button. Tap once to start, tap again to stop. Stops by itself
 * after 45 seconds. Returns the recording for upload.
 */
export function VoiceAnswer({ disabled, onRecorded, onStart, onError }: { disabled?: boolean; onRecorded: (r: VoiceResult) => void; onStart?: () => void; onError: (message: string) => void }) {
  const c = useColors();
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const state = useAudioRecorderState(recorder, 250);
  const pulse = useRef(new Animated.Value(0)).current;
  const [starting, setStarting] = useState(false);
  const recording = state.isRecording;
  const seconds = Math.floor((state.durationMillis ?? 0) / 1000);

  useEffect(() => {
    if (!recording) {
      pulse.stopAnimation();
      pulse.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 700, easing: Easing.out(Easing.quad), useNativeDriver: Platform.OS !== "web" }),
        Animated.timing(pulse, { toValue: 0, duration: 700, easing: Easing.in(Easing.quad), useNativeDriver: Platform.OS !== "web" }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [recording, pulse]);

  useEffect(() => {
    if (recording && seconds >= MAX_SECONDS) void stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recording, seconds]);

  async function start() {
    setStarting(true);
    try {
      const perm = await requestRecordingPermissionsAsync();
      if (!perm.granted) {
        onError("Microphone access is off. You can type your answer, or allow the microphone in your phone's Settings.");
        return;
      }
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      onStart?.();
      await recorder.prepareToRecordAsync();
      recorder.record();
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
    } catch {
      onError("The microphone could not start. Please type your answer instead.");
    } finally {
      setStarting(false);
    }
  }

  async function stop() {
    try {
      await recorder.stop();
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
      const uri = recorder.uri;
      if (!uri) {
        onError("Nothing was recorded. Please try again.");
        return;
      }
      if (Platform.OS === "web") {
        const blob = await (await fetch(uri)).blob();
        onRecorded({ uri, mimeType: blob.type || "audio/webm", blob });
      } else {
        onRecorded({ uri, mimeType: "audio/m4a" });
      }
    } catch {
      onError("The recording could not be saved. Please try again.");
    }
  }

  const scale = pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.12] });
  return (
    <View style={{ alignItems: "center", gap: space.m, paddingVertical: space.l }}>
      <Animated.View style={{ transform: [{ scale }] }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={recording ? "Stop recording" : "Tap to talk"}
          accessibilityHint={recording ? "Stops recording and sends your answer" : "Starts recording your answer"}
          disabled={disabled || starting}
          onPress={recording ? stop : start}
          style={({ pressed }) => ({
            width: 128,
            height: 128,
            borderRadius: 64,
            backgroundColor: recording ? c.record : c.accent,
            alignItems: "center",
            justifyContent: "center",
            opacity: disabled ? 0.45 : pressed ? 0.85 : 1,
            shadowColor: "#000",
            shadowOpacity: 0.18,
            shadowRadius: 12,
            shadowOffset: { width: 0, height: 4 },
            elevation: 4,
          })}
        >
          <Text style={{ fontSize: recording ? 36 : 48, color: "#fff" }}>{recording ? "■" : "🎙️"}</Text>
        </Pressable>
      </Animated.View>
      <Text style={{ fontSize: type.body, color: recording ? c.record : c.text2, fontWeight: recording ? "700" : "400" }} accessibilityLiveRegion="polite">
        {recording ? `Listening… ${seconds}s · tap when done` : "Tap to talk"}
      </Text>
    </View>
  );
}
