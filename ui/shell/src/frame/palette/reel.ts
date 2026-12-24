// "Reel" (Labs: `labs.reel`). From a motion post (a search line whose one word rolls like a slot reel to pick where to
// look, turns into a "Searching…" pill, then lands its finds as cards that each name who they came from). Pure helpers
// for the palette: which places the reel can stop on, how it rolls, what the search phase is, and how each found thing
// is labelled. The palette only uses these while the lab is on; with it off the palette is exactly as before.
import type { ActionInfo } from "@mini/types";
import type { CrossHit, CrossKind } from "../../state/crossSearch";

export type ReelSource = "everywhere" | "tabs" | "notes" | "files" | "chats" | "tasks" | "events" | "recipes" | "themes";

export interface ReelStop {
  id: ReelSource;
  /** The word on the reel. */
  label: string;
  icon: string;
  /** The kinds of found thing this stop keeps; null for everywhere (the palette as it is today). */
  kinds: readonly CrossKind[] | null;
  /** The read actions that answer for it (any one is enough for the stop to show). */
  actions: readonly (string | RegExp)[];
  /** Answered by the shell itself (no app is asked): the Themes stop. */
  local?: true;
}

export const REEL_STOPS: readonly ReelStop[] = [
  { id: "everywhere", label: "Everywhere", icon: "search", kinds: null, actions: [] },
  { id: "tabs", label: "Tabs", icon: "globe", kinds: ["tab", "bookmark", "teampage", "history"], actions: ["browser.tabs.list.v1", "browser.bookmarks.list.v1", "browser.team.pages.v1", "browser.history.search.v1"] },
  { id: "notes", label: "Notes", icon: "note", kinds: ["note", "notebook"], actions: ["notes.search.v1", "moldable.pages.list.v1"] },
  { id: "files", label: "Files", icon: "file", kinds: ["file", "recent", "document"], actions: ["files.search.v1", "editor.files.recent.v1", "reader.library.list.v1"] },
  { id: "chats", label: "Chats", icon: "agent", kinds: ["chat", "bot"], actions: ["agent.conversations.list.v1", /^agent\.(conversations|chats)\.search(\.v\d+)?$/, "agent.bots.list.v1"] },
  { id: "tasks", label: "Tasks", icon: "kanban", kinds: ["task", "capital"], actions: ["teamboard.tasks.list.v1", "capital.backlog.list.v1", "capital.task.list.v1"] },
  { id: "events", label: "Events", icon: "cal", kinds: ["event"], actions: ["schedule.events.list.v1"] },
  { id: "recipes", label: "Recipes", icon: "wand", kinds: ["recipe", "routine"], actions: ["recipes.list.v1", "recipes.routines.list.v1"] },
  { id: "themes", label: "Themes", icon: "layers", kinds: [], actions: [], local: true },
];

const has = (actions: readonly Pick<ActionInfo, "id">[], want: string | RegExp) =>
  actions.some((a) => (typeof want === "string" ? a.id === want : want.test(a.id)));

/** The stops this Mini can search: Everywhere, then each place an installed app answers for, then Themes (always there). */
export function reelStops(actions: readonly Pick<ActionInfo, "id">[]): ReelStop[] {
  return REEL_STOPS.filter((s) => s.id === "everywhere" || s.local === true || s.actions.some((w) => has(actions, w)));
}

/** The stop after (`dir` 1) or before (-1) `current`, wrapping. A current stop that is gone rolls from Everywhere. */
export function rollReel(stops: readonly ReelStop[], current: ReelSource, dir: 1 | -1): ReelSource {
  if (!stops.length) return "everywhere";
  const i = stops.findIndex((s) => s.id === current);
  const from = Math.max(i, 0);
  return stops[(from + dir + stops.length) % stops.length]?.id ?? "everywhere";
}

const EVERYWHERE: ReelStop = { id: "everywhere", label: "Everywhere", icon: "search", kinds: null, actions: [] };

/** The stop on show and its neighbours, drawn blurred above and below it like a reel's window. */
export function reelWindow(stops: readonly ReelStop[], current: ReelSource): { above: ReelStop | null; on: ReelStop; below: ReelStop | null } {
  const n = stops.length;
  const found = stops.findIndex((s) => s.id === current);
  const i = Math.max(found, 0);
  const on = stops[i] ?? EVERYWHERE;
  if (n < 2) return { above: null, on, below: null };
  return { above: stops[(i - 1 + n) % n] ?? null, on, below: stops[(i + 1) % n] ?? null };
}

/** The kinds a stop keeps, for the search; undefined searches everything. */
export function reelKinds(stops: readonly ReelStop[], current: ReelSource): ReadonlySet<CrossKind> | undefined {
  const s = stops.find((x) => x.id === current);
  return s?.kinds ? new Set(s.kinds) : undefined;
}

export type ReelPhase = "idle" | "searching" | "found" | "none";

/**
 * Where the search stands for the pill: idle (too little typed), searching (the answer for this query and stop has not
 * landed), found or none.
 */
export function reelPhase(o: { query: string; minChars: number; answered: { q: string; source: ReelSource } | null; source: ReelSource; count: number }): ReelPhase {
  const q = o.query.trim();
  if (q.length < o.minChars) return "idle";
  if (!o.answered || o.answered.q !== q || o.answered.source !== o.source) return "searching";
  return o.count > 0 ? "found" : "none";
}

/** What the pill says (and what a screen reader hears). */
export function reelPillText(phase: ReelPhase, stop: Pick<ReelStop, "id" | "label">, count: number): string {
  if (phase === "searching") return stop.id === "everywhere" ? "Searching…" : `Searching ${stop.label}…`;
  if (phase === "none") return stop.id === "everywhere" ? "Nothing found" : `Nothing in ${stop.label}`;
  if (phase === "found") return `${count} found${stop.id === "everywhere" ? "" : ` in ${stop.label}`}`;
  return "";
}

/** The owner line over a found card: the app it came from, by the name the catalog gives it. */
export function reelOwner(h: Pick<CrossHit, "appId">, actions: readonly Pick<ActionInfo, "appId" | "appName">[]): string {
  const a = actions.find((x) => x.appId === h.appId && x.appName);
  return a?.appName || h.appId.replace(/^dev\.mini\./, "").replace(/^\w/, (c) => c.toUpperCase());
}

/** Cards land one after another; the delay stops growing after a few so a long list never waits. */
export const REEL_STAGGER_MS = 45;
export const REEL_STAGGER_MAX = 6;
export const reelDelay = (i: number) => `${Math.min(Math.max(0, i), REEL_STAGGER_MAX) * REEL_STAGGER_MS}ms`;
