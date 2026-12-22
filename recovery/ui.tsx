import React, { type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { type LucideIcon } from "lucide-react-native";

export const C = {
  ink: "#122F3D", muted: "#48616D", line: "#D8E3E3", canvas: "#F2F6F6", white: "#FFFFFF",
  teal: "#00685C", tealDark: "#07564D", mint: "#E1F5EE", blue: "#2153D1", sky: "#E8F0FF",
  red: "#A53322", peach: "#FFF0E8", amber: "#864409", sand: "#FFF3D4", navy: "#163747",
};
export const s = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 9 },
  wrap: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 },
  fill: { flex: 1 },
  button: { minHeight: 46, borderRadius: 14, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 10,
    justifyContent: "center", alignItems: "center", flexDirection: "row", gap: 8 },
  heading: { fontSize: 19, lineHeight: 27, fontWeight: "800", color: C.ink },
  title: { fontSize: 16, lineHeight: 23, fontWeight: "700", color: C.ink },
  body: { fontSize: 16, lineHeight: 24, color: C.ink },
  caption: { fontSize: 14, lineHeight: 21, color: C.muted },
  eyebrow: { fontSize: 14, fontWeight: "700", color: C.teal, letterSpacing: 0.4, lineHeight: 20 },
  stack: { gap: 13 },
  group: { gap: 6 },
  border: { borderWidth: 1, borderColor: C.line, borderRadius: 16, padding: 13, gap: 7 },
  rule: { height: 1, backgroundColor: C.line },
  chip: { paddingHorizontal: 9, paddingVertical: 5, borderRadius: 12, backgroundColor: C.canvas },
  label: { fontWeight: "700", fontSize: 14, lineHeight: 20 },
});
const tones = {
  solid: [C.teal, C.white, C.teal],
  navy: [C.navy, C.white, C.navy],
  soft: [C.mint, C.tealDark, C.mint],
  outline: [C.white, C.ink, C.line],
  warning: [C.peach, C.red, "#F6C8B4"],
  bare: ["transparent", C.teal, "transparent"],
  disabled: [C.canvas, "#5D6D73", C.line],
} as const;

export function Button({ label, onPress, icon: Icon, tone = "solid", disabled = false, grow = false,
  small = false, selected, hint, testID }: {
    label: string; onPress: () => void; icon?: LucideIcon; tone?: keyof typeof tones;
    disabled?: boolean; grow?: boolean; small?: boolean;
    selected?: boolean; hint?: string; testID?: string;
  }) {
  const [backgroundColor, color, borderColor] = tones[disabled ? "disabled" : tone];
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityHint={hint}
    accessibilityState={{ disabled, selected }} onPress={onPress} disabled={disabled} testID={testID}
    style={({ pressed }) => [s.button, { backgroundColor, borderColor, opacity: pressed ? 0.74 : 1 },
      small && { paddingHorizontal: 10, minHeight: 44, paddingVertical: 8, gap: 5 }, grow && { flexGrow: 1, flexBasis: 0 }]}>
    {Icon && <Icon size={small ? 17 : 19} color={color} strokeWidth={2.25} />}
    <Text style={{ fontSize: small ? 14 : 16, lineHeight: small ? 21 : 23, fontWeight: "700",
      color, flexShrink: 1, textAlign: "center" }}>{label}</Text>
  </Pressable>;
}
export function CircleButton({ label, icon: Icon, onPress, active = false, disabled = false }: {
  label: string; icon: LucideIcon; onPress: () => void; active?: boolean; disabled?: boolean;
}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled}
    style={({ pressed }) => ({ height: 44, width: 44, borderRadius: 14, borderWidth: 1, borderColor: C.line,
      alignItems: "center", justifyContent: "center", backgroundColor: active ? C.navy : C.white,
      opacity: pressed || disabled ? 0.64 : 1 })} onPress={onPress}>
    <Icon size={21} color={active ? C.white : C.ink} strokeWidth={2.2} />
  </Pressable>;
}
export function Notice({ children, icon: Icon, tone = "muted" }: {
  children: ReactNode; icon?: LucideIcon; tone?: "warning" | "danger" | "good" | "muted";
}) {
  const [backgroundColor, color] = {
    warning: [C.sand, C.amber], danger: [C.peach, C.red], good: [C.mint, C.tealDark], muted: [C.canvas, C.muted],
  }[tone];
  return <View style={[s.row, { backgroundColor, padding: 12, borderRadius: 13, alignItems: "flex-start" }]}>
    {Icon && <Icon size={19} color={color} />}
    <Text style={{ color, fontSize: 14, lineHeight: 21, fontWeight: "500", flex: 1 }}>{children}</Text>
  </View>;
}
