import { Text, View } from "react-native";
import { useColors } from "../lib/theme";

/**
 * Pain score per check in as simple bars on a 0 to 10 scale. Single series in
 * one hue; the latest value is printed so the reading never depends on color.
 */
export function PainBars({ points, height = 120 }: { points: { postOpDay: number; value: number }[]; height?: number }) {
  const c = useColors();
  if (points.length === 0) return null;
  const last = points[points.length - 1]!;
  return (
    <View accessible accessibilityLabel={`Pain scores from day ${points[0]!.postOpDay} to day ${last.postOpDay}. Latest ${last.value} out of 10.`}>
      <View style={{ flexDirection: "row", alignItems: "flex-end", height, gap: 3, borderBottomWidth: 1, borderBottomColor: c.border }}>
        {points.map((p, i) => (
          <View key={`${p.postOpDay}-${i}`} style={{ flex: 1, maxWidth: 28, height: "100%", justifyContent: "flex-end" }}>
            <View
              style={{
                height: `${Math.max(3, p.value * 10)}%`,
                backgroundColor: c.accent,
                opacity: i === points.length - 1 ? 1 : 0.55,
                borderTopLeftRadius: 4,
                borderTopRightRadius: 4,
              }}
            />
          </View>
        ))}
      </View>
      <View style={{ flexDirection: "row", justifyContent: "space-between", marginTop: 4 }}>
        <Text style={{ color: c.text2, fontSize: 12 }}>Day {points[0]!.postOpDay}</Text>
        <Text style={{ color: c.text, fontSize: 12, fontWeight: "700" }}>Latest: {last.value} of 10</Text>
        <Text style={{ color: c.text2, fontSize: 12 }}>{points.length > 1 ? `Day ${last.postOpDay}` : ""}</Text>
      </View>
    </View>
  );
}

export function StepBars({ points, height = 100 }: { points: { day: string; steps: number }[]; height?: number }) {
  const c = useColors();
  if (points.length === 0) return null;
  const max = Math.max(1000, ...points.map((p) => p.steps));
  const last = points[points.length - 1]!;
  return (
    <View accessible accessibilityLabel={`Daily steps for the last ${points.length} days. Latest ${last.steps.toLocaleString()}.`}>
      <View style={{ flexDirection: "row", alignItems: "flex-end", height, gap: 3, borderBottomWidth: 1, borderBottomColor: c.border }}>
        {points.map((p) => (
          <View key={p.day} style={{ flex: 1, maxWidth: 28, height: "100%", justifyContent: "flex-end" }}>
            <View style={{ height: `${Math.max(2, (100 * p.steps) / max)}%`, backgroundColor: c.accent, opacity: 0.75, borderTopLeftRadius: 4, borderTopRightRadius: 4 }} />
          </View>
        ))}
      </View>
      <Text style={{ color: c.text, fontSize: 12, fontWeight: "700", textAlign: "right", marginTop: 4 }}>Latest: {last.steps.toLocaleString()} steps</Text>
    </View>
  );
}
