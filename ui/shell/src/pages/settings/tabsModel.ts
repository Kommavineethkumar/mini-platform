// Settings › General › Tabs: the pure part. What the card reads from the Browser's saved settings and the choices it offers.
// No I/O and no DOM. The keys and defaults mirror apps/browser/manifest.json (a test holds the two together).

export type TabStrip = "auto" | "always" | "never";

export interface TabValues {
  tabStrip: TabStrip;
  newTabsOnTop: boolean;
  newTabsInGroup: boolean;
  sleepAfterMinutes: number;
  tidyAfterDays: number;
  autoTidy: boolean;
  maxLiveTabs: number;
}

export type TabKey = keyof TabValues;
export type TabNumberKey = "sleepAfterMinutes" | "tidyAfterDays" | "maxLiveTabs";

export const TAB_KEYS: readonly TabKey[] = ["tabStrip", "newTabsOnTop", "newTabsInGroup", "sleepAfterMinutes", "tidyAfterDays", "autoTidy", "maxLiveTabs"];

export const TAB_DEFAULTS: Readonly<TabValues> = {
  tabStrip: "auto",
  newTabsOnTop: false,
  newTabsInGroup: false,
  sleepAfterMinutes: 3,
  tidyAfterDays: 0,
  autoTidy: false,
  maxLiveTabs: 8,
};

/** What each count offers, 0 last because it means never (or no limit). The Browser takes any whole number, so one set elsewhere stays in the list. */
export const COUNT_CHOICES: Readonly<Record<TabNumberKey, readonly number[]>> = {
  sleepAfterMinutes: [3, 5, 15, 30, 60, 0],
  tidyAfterDays: [7, 14, 30, 90, 0],
  maxLiveTabs: [4, 8, 16, 32, 0],
};
const COUNT_UNITS: Readonly<Record<TabNumberKey, readonly [string, string]>> = { sleepAfterMinutes: ["minute", "minutes"], tidyAfterDays: ["day", "days"], maxLiveTabs: ["tab", "tabs"] };

export const countLabel = (key: TabNumberKey, n: number): string =>
  n === 0 ? (key === "maxLiveTabs" ? "No limit" : "Never") : key === "sleepAfterMinutes" && n === 60 ? "1 hour" : `${n} ${COUNT_UNITS[key][n === 1 ? 0 : 1]}`;

/** The list for a count that is `now`: the choices, with a number set elsewhere in its place. */
export function countOptions(key: TabNumberKey, now: number): { value: string; label: string }[] {
  const all = COUNT_CHOICES[key];
  const list = all.includes(now) ? [...all] : [...all, now].sort((a, b) => (a || Infinity) - (b || Infinity));
  return list.map((n) => ({ value: String(n), label: countLabel(key, n) }));
}

export const STRIP_CHOICES: readonly { value: TabStrip; label: string }[] = [
  { value: "auto", label: "Automatic" },
  { value: "always", label: "Top bar" },
  { value: "never", label: "Sidebar" },
];

/** The line under Tab layout: it describes the option that is chosen, not the default. */
export const STRIP_HINTS: Readonly<Record<TabStrip, string>> = {
  auto: "Automatic moves tabs to the top when the sidebar is closed.",
  always: "Tabs stay in the top bar.",
  never: "Tabs stay in the sidebar.",
};

/** The counts the sidebar's Tidy line may wait for (state/tidyOffer.ts); Off keeps it away. */
export const OFFER_CHOICES: readonly { value: string; label: string }[] = [
  { value: "0", label: "Off" },
  { value: "10", label: "10 tabs" },
  { value: "20", label: "20 tabs" },
  { value: "30", label: "30 tabs" },
];

const isStrip = (v: unknown): v is TabStrip => v === "auto" || v === "always" || v === "never";
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;

/** The values to show: what is saved, else the default. A key of the wrong type (a hand-edited file) shows its default and is left alone. */
export function tabValues(saved: Record<string, unknown> | undefined): TabValues {
  const s = saved ?? {};
  const bool = (k: "newTabsOnTop" | "newTabsInGroup" | "autoTidy") => (typeof s[k] === "boolean" ? (s[k] as boolean) : TAB_DEFAULTS[k]);
  const count = (k: TabNumberKey) => (isCount(s[k]) ? (s[k] as number) : TAB_DEFAULTS[k]);
  return {
    tabStrip: isStrip(s.tabStrip) ? s.tabStrip : TAB_DEFAULTS.tabStrip,
    newTabsOnTop: bool("newTabsOnTop"),
    newTabsInGroup: bool("newTabsInGroup"),
    sleepAfterMinutes: count("sleepAfterMinutes"),
    tidyAfterDays: count("tidyAfterDays"),
    autoTidy: bool("autoTidy"),
    maxLiveTabs: count("maxLiveTabs"),
  };
}
