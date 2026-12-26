// The Activity page from the command bar: one day, one week beside the last, and each saved view (pages/activity/savedViews.ts), the
// person's own under the names they gave. Spread into frame/commands.ts, which hands names starting `activity.` to `runActivityCommand`.
import { READY_VIEWS, savedViews, viewById } from "../pages/activity/savedViews";
import { numbersMasked } from "../state/stainNumber";
import { openCore, paletteOpen } from "../state/store";

export const ACTIVITY_PREFIX = "activity.";
const DAY = "activity.day", WEEK = "activity.week", VIEW = "activity.view:";

type Row = { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean };
const always = () => true;
const WORDS = ["activity", "log", "history", "what happened"];
const READY_TITLES: Record<string, string> = { "not-allowed": "What was not allowed", failed: "What failed", "agent-changes": "Changes by agents" };

export function activityPagePaletteCommands(): Row[] {
  return [
    { name: DAY, title: "Your day in Mini", sub: "What you, agents and apps did today, hour by hour", keywords: [...WORDS, "today", "day", "hours", "timeline", "story"], icon: "history", available: always },
    { name: WEEK, title: "This week against last week", sub: "Who and which apps did more or less, in Activity", keywords: [...WORDS, "week", "compare", "trend", "trends", "stats"], icon: "chart", available: always },
    ...READY_VIEWS.map((v) => ({ name: `${VIEW}${v.id}`, title: READY_TITLES[v.id] ?? v.name, sub: "In Activity, the last 30 days", keywords: [...WORDS, "view", "filter", v.name.toLowerCase(), "denied", "error", "agent"], icon: "history", available: always })),
    ...savedViews.value.views.map((v) => ({ name: `${VIEW}${v.id}`, title: `Activity: ${numbersMasked(v.name)}`, sub: "A view you saved", keywords: [...WORDS, "view", "saved", "filter"], icon: "history", available: () => !!viewById(v.id) })),
  ];
}

export function runActivityCommand(name: string): boolean {
  const params = name === DAY ? { day: "today" } : name === WEEK ? { week: true } : name.startsWith(VIEW) && viewById(name.slice(VIEW.length)) ? { saved: name.slice(VIEW.length) } : null;
  if (!params) return false;
  paletteOpen.value = false;
  // `ask`: the same row pressed again brings the page back to it, whatever was filtered since.
  openCore("activity", "", { ...params, ask: Date.now() });
  return true;
}
