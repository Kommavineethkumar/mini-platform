// A sidebar row as a view over a fixed fact model. `rowFacts` turns one published entry into a closed record, the person's
// "show" toggles (Settings › Appearance › Sidebar › Row details) are a flat record of booleans, and `rowView` / `rowLabel` are pure
// functions of the two: what a row draws and what it says. The toggles are an argument to the view, never part of the facts, and
// no transient UI state (drag, fold, hover) lives here. Pure: no signals, no DOM. The preference itself is in state/sidebar.ts.
import { domainOf, keyOf, type SbEntry } from "./sidebarModel";
import type { PaneName } from "./threadModel";

/** Fact model major. Additions keep 1; a stored toggle that is missing reads as its default. */
export const ROW_FACTS_VERSION = 1;

/** Everything a row style may read about one entry. Closed: every field is always present. */
export interface RowFacts {
  /** `keyOf(entry)`. */
  key: string;
  appId: string;
  kind: SbEntry["kind"];
  title: string;
  /** A tab's site (`domainOf(url)`), else the subtitle; "" when neither, and always "" for a redacted row. */
  detail: string;
  /** The engine chip text (`SbEntry.badge`); null when absent. */
  engine: string | null;
  agent: boolean;
  loading: boolean;
  audible: boolean;
  /** The page shares the screen (`state.sharing`). A safety signal: no Row details toggle hides it. */
  sharing: boolean;
  unread: boolean;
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

export type RowProp = "detail" | "engine" | "agent" | "activity" | "audio" | "badge" | "unread" | "spark" | "pane";

/** The properties a person can turn on or off, in the order Settings lists them. */
export const ROW_PROPS: readonly { id: RowProp; label: string; hint: string; default: boolean }[] = [
  { id: "detail", label: "Detail", hint: "The site, folder or chat beside the name", default: false },
  { id: "unread", label: "Unread dot", hint: "A dot on rows with something new", default: true },
  { id: "badge", label: "Badge", hint: "The count or word an app puts on a row", default: true },
  { id: "activity", label: "Activity", hint: "A spinner while a row is working", default: true },
  { id: "audio", label: "Audio", hint: "A speaker on rows playing sound", default: true },
  { id: "agent", label: "Agent mark", hint: "A mark on rows the Agent is using", default: true },
  { id: "engine", label: "Engine", hint: "The engine chip on a tab", default: false },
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

/** The facts of one entry. `asking` and `children` come from the caller: the first needs askPulse, the second the row's node. */
export function rowFacts(e: SbEntry, ctx: { asking?: string | null; children?: number } = {}): RowFacts {
  const s = e.state ?? {};
  const badge = s.badge;
  return {
    key: keyOf(e),
    appId: e.appId,
    kind: e.kind,
    title: e.title,
    detail: e.redacted ? "" : ((e.kind === "tab" ? domainOf(e.url) : e.subtitle) ?? ""),
    engine: e.badge || null,
    agent: !!s.agent,
    loading: !!s.loading,
    audible: !!s.audible,
    sharing: !!s.sharing,
    unread: !!s.unread,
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
  spark: NonNullable<SbEntry["spark"]> | null;
  pane: PaneName | null;
}

export function rowView(f: RowFacts, show: RowShow, pane?: PaneName | null): RowView {
  return {
    // A detail that only repeats the title is not drawn twice.
    detail: show.detail && !f.redacted && f.detail.toLowerCase() !== f.title.toLowerCase() ? f.detail : "",
    engine: show.engine ? f.engine : null,
    agentMark: show.agent && f.agent,
    // The Browser shows page progress above the webview. Keep agent activity distinct.
    spinner: show.activity && f.loading && (f.agent || f.kind !== "tab" || f.appId !== "dev.mini.browser"),
    spinnerAgent: f.agent,
    audible: show.audio && f.audible,
    sharing: f.sharing,
    // A waiting permission stays visible whatever the toggles say; only the tab in front (its card is in view) has no mark.
    ask: f.selected ? null : f.asking,
    badge: show.badge && f.asking === null ? f.badge : null,
    // The dot yields to a badge. With Badge off, an unread row that has a badge shows the dot instead of nothing.
    unreadDot: show.unread && f.unread && (f.badge === null || (!show.badge && f.asking === null)),
    spark: show.spark ? f.spark : null,
    pane: show.pane ? (pane ?? null) : null,
  };
}

/** The marks a row can carry on its right, from the one that matters most. */
export type RowMark = "needs" | "activity" | "unread" | "audio" | "badge";
const MARKS: readonly RowMark[] = ["needs", "activity", "unread", "audio", "badge"];

const hasMark = (v: RowView, m: RowMark): boolean =>
  m === "needs" ? v.ask !== null : m === "activity" ? v.spinner : m === "unread" ? v.unreadDot : m === "audio" ? v.audible : v.badge !== null;

/**
 * The one mark a row draws at rest (docs/dev/SIMPLE_FIRST.md): a waiting permission, then work under way, then something new
 * (the dot), then sound, then the app's badge. Null when the view has none of them.
 */
export function primaryMark(v: RowView): RowMark | null {
  return MARKS.find((m) => hasMark(v, m)) ?? null;
}

/** The words of the marks the view has but does not draw at rest, most important first, for the row's tooltip. */
export function otherMarks(v: RowView): string[] {
  const first = primaryMark(v);
  const words = (m: RowMark) => (m === "needs" ? v.ask ?? "" : m === "activity" ? "Working" : m === "unread" ? "Unread" : m === "audio" ? "Playing audio" : `Badge ${v.badge}`);
  return MARKS.filter((m) => m !== first && hasMark(v, m)).map(words);
}

/**
 * The row's accessible name. A property the person turned off is not announced either, so the spoken row matches the drawn one.
 * The detail is the exception: it has always been part of the name and tells same-titled rows apart.
 */
export function rowLabel(f: RowFacts, show: RowShow, extra: { pane?: string; meta?: string } = {}): string {
  return [
    f.title,
    f.detail,
    show.engine ? f.engine : "",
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
