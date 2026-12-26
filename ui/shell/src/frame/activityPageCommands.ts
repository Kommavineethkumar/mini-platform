// The Activity page from the command bar: one day, one week beside the last, what was not allowed, what did not work, changes by
// agents, and each saved view (pages/activity/views.ts) under the name the person gave it. Spread into frame/commands.ts, which
// hands names starting `activity.` to `runActivityCommand`.
import { loadSaved } from "../pages/activity/views";
import { numbersMasked } from "../state/stainNumber";
import { openCore, paletteOpen } from "../state/store";

export const ACTIVITY_PREFIX = "activity.";
const DAY = "activity.day", WEEK = "activity.week", VIEW = "activity.view:", ONLY = "activity.only:";

type Row = { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean };
const always = () => true;
const WORDS = ["activity", "log", "history", "what happened"];
/** The quick filters worth a row of their own. */
const READY = [
  { result: "denied", title: "What was not allowed", keywords: ["not allowed", "denied", "refused", "blocked"] },
  { result: "failed", title: "What did not work", keywords: ["failed", "error", "errors", "did not work"] },
  { result: "changes", title: "Changes by agents", keywords: ["agent", "agents", "changes", "changed"] },
] as const;

export function activityPagePaletteCommands(): Row[] {
  return [
    { name: DAY, title: "Your day in Mini", sub: "What you, agents and apps did today, hour by hour", keywords: [...WORDS, "today", "day", "hours", "timeline", "story"], icon: "history", available: always },
    { name: WEEK, title: "This week against last week", sub: "Who and which apps did more or less, in Activity", keywords: [...WORDS, "week", "compare", "trend", "trends", "stats"], icon: "chart", available: always },
    ...READY.map((r) => ({ name: `${ONLY}${r.result}`, title: r.title, sub: "In Activity, the last 30 days", keywords: [...WORDS, ...r.keywords], icon: "history", available: always })),
    ...loadSaved().map((v) => ({ name: `${VIEW}${v.id}`, title: `Activity: ${numbersMasked(v.name)}`, sub: "A view you saved", keywords: [...WORDS, "view", "saved", "filter"], icon: "history", available: always })),
  ];
}

export function runActivityCommand(name: string): boolean {
  const id = name.startsWith(VIEW) ? name.slice(VIEW.length) : "", only = READY.find((r) => name === `${ONLY}${r.result}`);
  const params = name === DAY ? { day: "today" } : name === WEEK ? { week: true } : only ? { result: only.result } : id && loadSaved().some((v) => v.id === id) ? { saved: id } : null;
  if (!params) return false;
  paletteOpen.value = false;
  // `ask`: the same row pressed again brings the page back to it, whatever was filtered since.
  openCore("activity", "", { ...params, ask: Date.now() });
  return true;
}
