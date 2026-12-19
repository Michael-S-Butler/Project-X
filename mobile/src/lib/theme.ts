import { useColorScheme } from "react-native";

const light = {
  bg: "#F6F7F9",
  card: "#FFFFFF",
  cardAlt: "#F1F3F6",
  border: "#E2E5EA",
  text: "#191919",
  text2: "#5F6670",
  accent: "#1B64BE",
  accentText: "#FFFFFF",
  accentSoft: "#E8F1FC",
  good: "#0A7D1C",
  goodSoft: "#E6F5E8",
  warn: "#9A6400",
  warnSoft: "#FDF3DC",
  bad: "#C0302F",
  badSoft: "#FBE9E9",
  record: "#D93636",
};

const dark: typeof light = {
  bg: "#111214",
  card: "#1C1D20",
  cardAlt: "#25272B",
  border: "#33363C",
  text: "#EFEFEF",
  text2: "#A0A4AB",
  accent: "#6AABF1",
  accentText: "#0B1B2E",
  accentSoft: "#1B2A3D",
  good: "#4CC760",
  goodSoft: "#15291A",
  warn: "#F0B440",
  warnSoft: "#2E2512",
  bad: "#F07A7A",
  badSoft: "#331B1B",
  record: "#F05252",
};

export type Colors = typeof light;

export function useColors(): Colors {
  return useColorScheme() === "dark" ? dark : light;
}

export const space = { xs: 4, s: 8, m: 12, l: 16, xl: 24, xxl: 32 };
export const radius = { s: 8, m: 12, l: 18, pill: 999 };
/** Larger than typical defaults: many users are recovering from surgery and reading on a phone. */
export const type = { small: 14, body: 17, large: 20, title: 26, hero: 32 };
