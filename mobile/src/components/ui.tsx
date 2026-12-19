import type { ReactNode } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type TextInputProps, type ViewStyle } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { radius, space, type, useColors } from "../lib/theme";

export function Screen({ children, scroll = true, footer }: { children: ReactNode; scroll?: boolean; footer?: ReactNode }) {
  const c = useColors();
  const body = scroll ? (
    <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
      {children}
    </ScrollView>
  ) : (
    <View style={[styles.scroll, { flex: 1 }]}>{children}</View>
  );
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }} edges={["top", "bottom", "left", "right"]}>
      <View style={{ flex: 1, width: "100%", maxWidth: 640, alignSelf: "center" }}>
        {body}
        {footer ? <View style={[styles.footer, { borderTopColor: c.border, backgroundColor: c.bg }]}>{footer}</View> : null}
      </View>
    </SafeAreaView>
  );
}

export function H1({ children }: { children: ReactNode }) {
  const c = useColors();
  return (
    <Text accessibilityRole="header" style={{ fontSize: type.title, fontWeight: "700", color: c.text, letterSpacing: -0.3 }}>
      {children}
    </Text>
  );
}

export function H2({ children }: { children: ReactNode }) {
  const c = useColors();
  return (
    <Text accessibilityRole="header" style={{ fontSize: type.large, fontWeight: "700", color: c.text }}>
      {children}
    </Text>
  );
}

export function P({ children, muted, small, center }: { children: ReactNode; muted?: boolean; small?: boolean; center?: boolean }) {
  const c = useColors();
  return (
    <Text style={{ fontSize: small ? type.small : type.body, color: muted ? c.text2 : c.text, lineHeight: (small ? type.small : type.body) * 1.4, textAlign: center ? "center" : "left" }}>
      {children}
    </Text>
  );
}

export function Card({ children, style, tone }: { children: ReactNode; style?: ViewStyle; tone?: "accent" | "good" | "warn" | "bad" }) {
  const c = useColors();
  const bg = tone === "accent" ? c.accentSoft : tone === "good" ? c.goodSoft : tone === "warn" ? c.warnSoft : tone === "bad" ? c.badSoft : c.card;
  return <View style={[{ backgroundColor: bg, borderRadius: radius.l, padding: space.l, borderWidth: tone ? 0 : 1, borderColor: c.border, gap: space.s }, style]}>{children}</View>;
}

export function Button({
  title,
  onPress,
  variant = "primary",
  disabled,
  loading,
  accessibilityHint,
}: {
  title: string;
  onPress: () => void;
  variant?: "primary" | "secondary" | "ghost" | "danger";
  disabled?: boolean;
  loading?: boolean;
  accessibilityHint?: string;
}) {
  const c = useColors();
  const bg = variant === "primary" ? c.accent : variant === "danger" ? c.bad : variant === "secondary" ? c.card : "transparent";
  const fg = variant === "primary" ? c.accentText : variant === "danger" ? "#fff" : c.accent;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled || !!loading, busy: !!loading }}
      accessibilityHint={accessibilityHint}
      disabled={disabled || loading}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: bg, borderColor: variant === "secondary" ? c.border : "transparent", opacity: disabled ? 0.45 : pressed ? 0.85 : 1 },
      ]}
    >
      {loading ? <ActivityIndicator color={fg} /> : <Text style={{ color: fg, fontSize: type.body, fontWeight: "600" }}>{title}</Text>}
    </Pressable>
  );
}

/** Pill options. Selected state is shown by fill and a check mark, not color alone. */
export function Chips<T extends string | number>({
  options,
  value,
  onChange,
  columns,
  label,
}: {
  options: readonly { value: T; label: string }[];
  value: T | null | undefined;
  onChange: (v: T) => void;
  columns?: number;
  label?: string;
}) {
  const c = useColors();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={{ flexDirection: "row", flexWrap: "wrap", gap: space.s }}>
      {options.map((o) => {
        const selected = o.value === value;
        return (
          <Pressable
            key={String(o.value)}
            accessibilityRole="radio"
            accessibilityState={{ selected }}
            onPress={() => onChange(o.value)}
            style={({ pressed }) => [
              styles.chip,
              {
                backgroundColor: selected ? c.accent : c.card,
                borderColor: selected ? c.accent : c.border,
                opacity: pressed ? 0.85 : 1,
                ...(columns ? { flexBasis: `${100 / columns - 3}%`, flexGrow: 1 } : {}),
              },
            ]}
          >
            <Text style={{ color: selected ? c.accentText : c.text, fontSize: type.body, fontWeight: selected ? "700" : "500", textAlign: "center" }}>
              {selected ? "✓ " : ""}
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Field({ label, hint, error, ...props }: TextInputProps & { label: string; hint?: string; error?: string | null }) {
  const c = useColors();
  return (
    <View style={{ gap: space.xs }}>
      <Text style={{ fontSize: type.small, fontWeight: "600", color: c.text2 }}>{label}</Text>
      <TextInput
        placeholderTextColor={c.text2}
        accessibilityLabel={label}
        {...props}
        style={[styles.input, { borderColor: error ? c.bad : c.border, color: c.text, backgroundColor: c.card }]}
      />
      {error ? <Text style={{ color: c.bad, fontSize: type.small }}>{error}</Text> : hint ? <Text style={{ color: c.text2, fontSize: type.small }}>{hint}</Text> : null}
    </View>
  );
}

export function Notice({ children, tone = "warn" }: { children: ReactNode; tone?: "warn" | "bad" | "good" | "accent" }) {
  const c = useColors();
  const fg = tone === "bad" ? c.bad : tone === "good" ? c.good : tone === "accent" ? c.accent : c.warn;
  return (
    <Card tone={tone}>
      <Text style={{ color: fg, fontSize: type.body }} accessibilityLiveRegion="polite">
        {children}
      </Text>
    </Card>
  );
}

export function Loading({ label = "Loading" }: { label?: string }) {
  const c = useColors();
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: space.xxl, gap: space.m }}>
      <ActivityIndicator size="large" color={c.accent} />
      <Text style={{ color: c.text2, fontSize: type.body }}>{label}…</Text>
    </View>
  );
}

export function Progress({ step, total }: { step: number; total: number }) {
  const c = useColors();
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: total, now: step }}
      accessibilityLabel={`Question ${step} of ${total}`}
      style={{ height: 6, backgroundColor: c.cardAlt, borderRadius: 3, overflow: "hidden" }}
    >
      <View style={{ width: `${(100 * step) / total}%`, height: "100%", backgroundColor: c.accent, borderRadius: 3 }} />
    </View>
  );
}

const styles = StyleSheet.create({
  scroll: { padding: space.xl, gap: space.l, paddingBottom: space.xxl * 2 },
  footer: { padding: space.l, gap: space.s, borderTopWidth: StyleSheet.hairlineWidth },
  button: { minHeight: 52, borderRadius: radius.m, alignItems: "center", justifyContent: "center", paddingHorizontal: space.l, borderWidth: 1 },
  chip: { minHeight: 48, paddingHorizontal: space.l, paddingVertical: space.s, borderRadius: radius.m, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  input: { minHeight: 50, borderWidth: 1, borderRadius: radius.m, paddingHorizontal: space.m, fontSize: type.body },
});
