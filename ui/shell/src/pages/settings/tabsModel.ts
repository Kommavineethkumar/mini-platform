// Settings › General › Tabs: the pure part. What the card reads from the Browser's saved settings and how a typed number is checked.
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

/** The most a person can type in each number field (the Browser clamps as well; these keep the field honest). */
export const TAB_LIMITS: Readonly<Record<TabNumberKey, number>> = { sleepAfterMinutes: 1440, tidyAfterDays: 365, maxLiveTabs: 200 };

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

export type WholeCheck = { ok: true; value: number } | { ok: false; message: string };

/** A typed count: whole, not negative, no more than `max`. An empty field is not a number (`undefined`): the caller leaves the saved value. */
export function checkWhole(raw: string | number | null | undefined, max: number): WholeCheck | undefined {
  if (raw === null || raw === undefined) return undefined;
  const text = typeof raw === "string" ? raw.trim() : String(raw);
  if (text === "") return undefined;
  // Digits only: Number() would also take "1e2", "0x10" and "1_0" for whole numbers.
  const n = /^\d+$/.test(text) ? Number(text) : Number.NaN;
  if (!Number.isInteger(n) || n < 0 || n > max) return { ok: false, message: `Enter a whole number from 0 to ${max}.` };
  return { ok: true, value: n };
}
