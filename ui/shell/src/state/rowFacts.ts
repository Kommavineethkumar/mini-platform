// A sidebar row as a view over a fixed fact model. `rowFacts` turns one published entry into a closed record, the person's
// "show" toggles (Settings › Appearance › Sidebar › Row details) are a flat record of booleans, and `rowView` / `rowLabel` are pure
// functions of the two: what a row draws and what it says. The toggles are an argument to the view, never part of the facts, and
// no transient UI state (drag, fold, hover) lives here. Pure: no signals, no DOM. The preference itself is in state/sidebar.ts.
import { domainOf, keyOf, pinnedRow, type SbEntry } from "./sidebarModel";
import { rowSubtitle } from "./rowTime";
import type { PaneName } from "./threadModel";

const BROWSER = "dev.mini.browser";

/** Fact model major. Additions keep 1; a stored toggle that is missing reads as its default. */
export const ROW_FACTS_VERSION = 1;

/** Everything a row style may read about one entry. Closed: every field is always present. */
export interface RowFacts {
  /** `keyOf(entry)`. */
  key: string;
  appId: string;
  kind: SbEntry["kind"];
  title: string;
  /** A tab's site (`domainOf(url)`), else the subtitle, after when it takes place (`rowSubtitle`); "" when neither, and always "" for a redacted row. */
  detail: string;
  /** The engine that draws a Browser tab, when it is not the one new tabs open in (`SbEntry.badge`); else null. */
  engine: string | null;
  /** The open tabs use two or more engines, so which one this is can matter (state/sidebar.ts `enginesMixed`). */
  enginesMixed: boolean;
  agent: boolean;
  loading: boolean;
  audible: boolean;
  /** The page shares the screen (`state.sharing`). A safety signal: no Row details toggle hides it. */
  sharing: boolean;
  unread: boolean;
  /** The person pinned it in its app (`pinnedRow`); a pinned tab has its tile instead. */
  pinned: boolean;
  /** `state.badge`; null when there is none to draw (absent, 0 or ""). */
  badge: string | number | null;
  /** The sentence of a waiting permission card (`askPulse.askingOf`), passed in by the caller; null when none. */
  asking: string | null;
  spark: NonNullable<SbEntry["spark"]> | null;
  /** Number of nested child rows (lineage) under this row. */
  children: number;
  selected: boolean;
  redacted: boolean;
}

export type RowProp = "detail" | "engineDot" | "agent" | "activity" | "audio" | "badge" | "unread" | "spark" | "pane";

/** The properties a person can turn on or off, in the order Settings lists them. */
export const ROW_PROPS: readonly { id: RowProp; label: string; hint: string; default: boolean }[] = [
  { id: "detail", label: "Detail", hint: "The site, folder or chat beside the name", default: false },
  { id: "unread", label: "Unread dot", hint: "A dot on rows with something new", default: true },
  { id: "badge", label: "Badge", hint: "The count or word an app puts on a row", default: true },
  { id: "activity", label: "Activity", hint: "A spinner while a row is working", default: true },
  { id: "audio", label: "Audio", hint: "A speaker on rows playing sound", default: true },
  { id: "agent", label: "Agent mark", hint: "A mark on rows the Agent is using", default: true },
  // A new id, not the old "engine": that one put the engine's name on the tab at all times, and a choice saved for it (often only
  // because another detail was changed) must neither bring the name back nor hide the dot. An unknown stored key is dropped.
  { id: "engineDot", label: "Browser engine dot", hint: "Only while open tabs use two engines", default: true },
  { id: "spark", label: "Live chart", hint: "The small chart an app draws on a row", default: false },
  { id: "pane", label: "Pane mark", hint: "Which pane shows a row when split", default: true },
];

export type RowShow = Readonly<Record<RowProp, boolean>>;

const build = (pick: (p: (typeof ROW_PROPS)[number]) => boolean): RowShow =>
  Object.freeze(Object.fromEntries(ROW_PROPS.map((p) => [p.id, pick(p)])) as Record<RowProp, boolean>);

export const DEFAULT_ROW_SHOW: RowShow = build((p) => p.default);

/** Any value to a full RowShow: a non-object gives the defaults; unknown keys are dropped; a non-boolean reads as the default. */
export function parseRowShow(raw: unknown): RowShow {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return DEFAULT_ROW_SHOW;
  const stored = raw as Record<string, unknown>;
  return build((p) => {
    const v = stored[p.id];
    return typeof v === "boolean" ? v : p.default;
  });
}

export function sameRowShow(a: RowShow, b: RowShow): boolean {
  return ROW_PROPS.every((p) => a[p.id] === b[p.id]);
}

/** The engine a Browser tab says it uses when that is not the usual one; null for every other row. */
const engineOf = (e: SbEntry): string | null => (e.kind === "tab" && e.appId === BROWSER && !e.redacted ? e.badge || null : null);

/** Do these rows' open Browser tabs use two or more engines? A tab in the engine new tabs open in names none, and counts as that one. */
export function usesTwoEngines(rows: readonly SbEntry[]): boolean {
  let first: string | null | undefined;
  for (const e of rows) {
    if (e.kind !== "tab" || e.appId !== BROWSER || e.redacted || e.snoozedUntil) continue;
    const engine = engineOf(e);
    if (first === undefined) first = engine;
    else if (engine !== first) return true;
  }
  return false;
}

/** The tooltip's line on a tab's engine ("Opened in Chromium"), there whenever it is not the usual one, dot or no dot; else "". */
export const engineLine = (e: SbEntry): string => { const engine = engineOf(e); return engine ? `Opened in ${engine}` : ""; };

/**
 * The facts of one entry. `asking`, `children` and `enginesMixed` come from the caller: they need askPulse, the row's node and the
 * whole list. So does `clock` (the sidebar's `now`), read only for a row with a `time`; without it the detail leaves the time out.
 */
export function rowFacts(e: SbEntry, ctx: { asking?: string | null; children?: number; enginesMixed?: boolean; clock?: { readonly value: number } } = {}): RowFacts {
  const s = e.state ?? {};
  const badge = s.badge;
  return {
    key: keyOf(e),
    appId: e.appId,
    kind: e.kind,
    title: e.title,
    detail: e.redacted ? "" : ((e.kind === "tab" ? domainOf(e.url) : ctx.clock ? rowSubtitle(e, ctx.clock) : e.subtitle) ?? ""),
    engine: engineOf(e),
    enginesMixed: !!ctx.enginesMixed,
    agent: !!s.agent,
    loading: !!s.loading,
    audible: !!s.audible,
    sharing: !!s.sharing,
    unread: !!s.unread,
    pinned: pinnedRow(e),
    badge: badge === undefined || badge === null || badge === 0 || badge === "" ? null : badge,
    asking: ctx.asking ?? null,
    spark: e.spark ?? null,
    children: ctx.children ?? 0,
    selected: !!e.selected,
    redacted: !!e.redacted,
  };
}

/** What is drawn. Each field is ready to render; nothing here needs another look at the entry or the toggles. */
export interface RowView {
  /** "" = not drawn. */
  detail: string;
  /** The engine whose dot is drawn; null while every open tab uses one engine. */
  engine: string | null;
  agentMark: boolean;
  spinner: boolean;
  /** The spinner takes the agent colour; follows the fact, not the Agent mark toggle. */
  spinnerAgent: boolean;
  audible: boolean;
  /** Drawn whatever the toggles say, like the Ask mark. */
  sharing: boolean;
  /** The Ask mark's sentence; null when none or when the row is selected. Never hidden by a toggle. */
  ask: string | null;
  badge: string | number | null;
  unreadDot: boolean;
  /** No Row details toggle hides it: it says why the row is in sight. */
  pin: boolean;
  spark: NonNullable<SbEntry["spark"]> | null;
  pane: PaneName | null;
}

export function rowView(f: RowFacts, show: RowShow, pane?: PaneName | null): RowView {
  return {
    // A detail that only repeats the title is not drawn twice.
    detail: show.detail && !f.redacted && f.detail.toLowerCase() !== f.title.toLowerCase() ? f.detail : "",
    engine: show.engineDot && f.enginesMixed ? f.engine : null,
    agentMark: show.agent && f.agent,
    // The Browser shows page progress above the webview. Keep agent activity distinct.
    spinner: show.activity && f.loading && (f.agent || f.kind !== "tab" || f.appId !== BROWSER),
    spinnerAgent: f.agent,
    audible: show.audio && f.audible,
    sharing: f.sharing,
    // A waiting permission stays visible whatever the toggles say; only the tab in front (its card is in view) has no mark.
    ask: f.selected ? null : f.asking,
    badge: show.badge && f.asking === null ? f.badge : null,
    // The dot yields to a badge. With Badge off, an unread row that has a badge shows the dot instead of nothing.
    unreadDot: show.unread && f.unread && (f.badge === null || (!show.badge && f.asking === null)),
    pin: f.pinned,
    spark: show.spark ? f.spark : null,
    pane: show.pane ? (pane ?? null) : null,
  };
}

/** The marks a row can carry on its right, from the one that matters most. */
export type RowMark = "needs" | "activity" | "unread" | "audio" | "badge" | "engine" | "pin";
const MARKS: readonly RowMark[] = ["needs", "activity", "unread", "audio", "badge", "engine", "pin"];

const hasMark = (v: RowView, m: RowMark): boolean =>
  m === "needs" ? v.ask !== null : m === "activity" ? v.spinner : m === "unread" ? v.unreadDot : m === "audio" ? v.audible : m === "badge" ? v.badge !== null : m === "pin" ? v.pin : v.engine !== null;

/**
 * The one mark a row draws at rest (docs/dev/SIMPLE_FIRST.md): a waiting permission, then work under way, then something new
 * (the dot), then sound, then the app's badge, then the engine's dot, then the pin. Null when the view has none of them.
 */
export function primaryMark(v: RowView): RowMark | null {
  return MARKS.find((m) => hasMark(v, m)) ?? null;
}

/** The words of the marks the view has but does not draw at rest, most important first, for the row's tooltip. The engine is not among them: the tooltip has a line for it either way (`engineLine`). */
export function otherMarks(v: RowView): string[] {
  const first = primaryMark(v);
  const words = (m: RowMark) => (m === "needs" ? v.ask ?? "" : m === "activity" ? "Working" : m === "unread" ? "Unread" : m === "audio" ? "Playing audio" : m === "pin" ? "Pinned" : `Badge ${v.badge}`);
  return MARKS.filter((m) => m !== "engine" && m !== first && hasMark(v, m)).map(words);
}

/**
 * The row's accessible name. A property the person turned off is not announced either, so the spoken row matches the drawn one.
 * The detail is the exception: it has always been part of the name and tells same-titled rows apart.
 */
export function rowLabel(f: RowFacts, show: RowShow, extra: { pane?: string; meta?: string } = {}): string {
  return [
    f.title,
    f.detail,
    show.engineDot && f.enginesMixed && f.engine ? `opened in ${f.engine}` : "",
    f.pinned ? "pinned" : "",
    f.selected ? "" : f.asking,
    show.agent && f.agent ? "agent" : "",
    f.sharing ? "sharing your screen" : "",
    show.audio && f.audible ? "playing audio" : "",
    show.activity && f.loading ? "loading" : "",
    show.unread && f.unread ? "unread" : "",
    show.badge && f.badge !== null && f.asking === null ? `badge ${f.badge}` : "",
    show.pane ? extra.pane : "",
    extra.meta,
  ].filter(Boolean).join(", ");
}
