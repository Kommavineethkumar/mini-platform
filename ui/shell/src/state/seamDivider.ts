// Living seams, the drawn seam (docs/design/mini-vision/shell.html#living-seams, mock screen 56): which divider between
// two side-by-side panes carries a seam this session, and the ledger line it shows. Pure: Panes.tsx feeds it the session's
// pairs (seamsSession.ts `seamPairsNow`) and the columns on screen, and draws what comes back (frame/SeamMark.tsx).
//
// An end that names a pane lands on that pane while it is on screen. An end that names only an app (an intent's handler)
// lands on that app's pane when exactly one pane on screen shows the app; with two or more it is not drawn, because a seam
// on the wrong divider would say something that did not happen.
//
// Every seam a crossing went over (round forty-eight): a crossing between panes that are not neighbours (the left and right
// columns of three, or a dock under the first column and the pane in the second or third) went over each divider between
// their columns, so it is drawn on each of them, and each ledger lists it by both ends ("Link dropped from Browser into
// Notes"). Before, such a crossing was drawn on no seam and only Settings › Labs had it.
//
// Across an empty slot (round sixty-eight): a split with an empty slot between two panes (Browser, an empty middle, Notes)
// used to draw a crossing between them on no seam at all, because each divider it went over had nothing on one side. An
// empty slot holds no pane, so it is passed through: the crossing is drawn on each divider between the two panes, as for
// panes further apart, and such a divider names the nearest pane on each side (`gap`). A divider with no pane on one side
// at all (an empty slot at the window's edge) still draws nothing: nothing could cross it.
import type { SeamPlace } from "@mini/types/seam";
import { contentsLine, type Seam, type SeamApproval, type SeamContent, type SeamEnd, type SeamKind, type SeamPair } from "./seams";

/** A pane on screen: its layout item and its app. */
export interface ShownPane { id: string; appId: string }

/** What crossed one divider: left is the column before it, right the one after. */
export interface DividerSeam {
  /** The divider's index: between column `index` and `index + 1`. */
  index: number;
  left: string;
  right: string;
  /** Crossings both ways. */
  count: number;
  ltr: number;
  rtl: number;
  lastAt: number;
  kinds: Partial<Record<SeamKind, number>>;
  contents: Partial<Record<SeamContent, number>>;
  /**
   * The panes on each side that crossed it, left to right (a dock under the first column counts as the first column's,
   * after its pane). Just `[left]` and `[right]` while only the two neighbours crossed. Absent: the two neighbours only.
   */
  lefts?: string[];
  rights?: string[];
  /** How many of `count` went over it between panes further apart than its two neighbours. */
  far?: number;
  /**
   * One of its two neighbouring slots is empty (round sixty-eight): `left` and `right` are then the nearest panes on each
   * side, and every crossing on it went over the empty slot, so its rows name both ends.
   */
  gap?: true;
}

/** The pane an end lands on, or null when it is not on screen or (app only) more than one pane shows its app. */
export function resolveEnd(end: SeamEnd, shown: readonly ShownPane[]): string | null {
  if (end.item) return shown.find((p) => p.id === end.item && p.appId === end.app)?.id ?? null;
  const same = shown.filter((p) => p.appId === end.app);
  const only = same[0];
  return same.length === 1 && only ? only.id : null;
}

const add = <K extends string>(into: Partial<Record<K, number>>, from: Partial<Record<K, number>>) => {
  for (const [k, n] of Object.entries(from) as [K, number][]) into[k] = (into[k] ?? 0) + n;
};

/**
 * One entry per divider that carries a seam, in divider order. `slots` are the columns as drawn (null for an empty
 * slot); `shown` is every pane on screen (the columns and the dock), for telling whether an app-only end is ambiguous.
 * `dockFirst` is the dock when it sits under the first column only: it then counts as that column, so a crossing between
 * it and a pane in another column goes over the dividers between them. A dock under every column borders them all
 * through its top edge (`dockSeam`) and is left out here.
 */
export function dividerSeams(pairs: readonly SeamPair[], slots: readonly (ShownPane | null)[], shown: readonly ShownPane[], dockFirst: ShownPane | null = null): DividerSeam[] {
  // Where a pane sits left to right: its column, the first column's dock just after that column's pane.
  const placeOf = (id: string): number | null => {
    const i = slots.findIndex((p) => p?.id === id);
    if (i >= 0) return i;
    return dockFirst && dockFirst.id === id ? 0.5 : null;
  };
  // The nearest pane on each side of divider `i`, passing empty slots; the first column's dock stands for it when it is empty.
  const leftOf = (i: number): ShownPane | null => {
    for (let j = i; j >= 0; j--) { const p = slots[j]; if (p) return p; }
    return dockFirst;
  };
  const rightOf = (i: number): ShownPane | null => {
    for (let j = i + 1; j < slots.length; j++) { const p = slots[j]; if (p) return p; }
    return null;
  };
  const by = new Map<number, DividerSeam>();
  const sides = new Map<number, { l: Set<string>; r: Set<string> }>();
  for (const p of pairs) {
    const ra = resolveEnd(p.a, shown), rb = resolveEnd(p.b, shown);
    if (!ra || !rb || ra === rb) continue;
    const pa = placeOf(ra), pb = placeOf(rb);
    if (pa === null || pb === null) continue;
    const ca = Math.floor(pa), cb = Math.floor(pb);
    if (ca === cb) continue;
    const forward = ca < cb;
    const [lo, hi] = forward ? [ca, cb] : [cb, ca];
    const [lp, rp] = forward ? [ra, rb] : [rb, ra];
    for (let i = lo; i < hi; i++) {
      const l = leftOf(i), r = rightOf(i);
      if (!l || !r) continue;
      let d = by.get(i);
      if (!d) {
        d = { index: i, left: l.id, right: r.id, count: 0, ltr: 0, rtl: 0, lastAt: p.lastAt, kinds: {}, contents: {}, lefts: [], rights: [], far: 0 };
        if (!slots[i] || !slots[i + 1]) d.gap = true;
        by.set(i, d);
      }
      let side = sides.get(i);
      if (!side) { side = { l: new Set(), r: new Set() }; sides.set(i, side); }
      d.count += p.count;
      d.ltr += forward ? p.aToB : p.bToA;
      d.rtl += forward ? p.bToA : p.aToB;
      if (lp !== l.id || rp !== r.id) d.far = (d.far ?? 0) + p.count;
      d.lastAt = Math.max(d.lastAt, p.lastAt);
      add(d.kinds, p.kinds);
      add(d.contents, p.contents);
      side.l.add(lp);
      side.r.add(rp);
    }
  }
  const inOrder = (ids: Set<string>) => [...ids].sort((x, y) => (placeOf(x) ?? 0) - (placeOf(y) ?? 0));
  for (const [i, d] of by) {
    const side = sides.get(i);
    if (side) { d.lefts = inOrder(side.l); d.rights = inOrder(side.r); }
  }
  return [...by.values()].sort((x, y) => x.index - y.index);
}

/** "Browser → Notes": the two panes' names with an arrow each way something crossed. The same app on both sides says which side. */
export function seamEnds(d: Pick<DividerSeam, "ltr" | "rtl">, leftName: string, rightName: string): string {
  const [l, r] = leftName === rightName ? [`${leftName} (left)`, `${rightName} (right)`] : [leftName, rightName];
  return d.ltr && d.rtl ? `${l} ↔ ${r}` : d.rtl ? `${r} → ${l}` : `${l} → ${r}`;
}

/** "Browser → Notes: 2 links, 1 file, last at 10:42": the ledger's line. */
export function ledgerLine(d: DividerSeam, leftName: string, rightName: string, time: string): string {
  return `${seamEnds(d, leftName, rightName)}: ${contentsLine(d)}, last at ${time}`;
}

/** Whether something crossed divider `d` between panes further apart than its two neighbours, or over an empty slot beside it. */
export const crossedFar = (d: Pick<DividerSeam, "far" | "gap">): boolean => !!d.gap || (d.far ?? 0) > 0;

/**
 * "Browser and Editor → Notes": every pane that crossed divider `d`, by side, with an arrow each way something crossed.
 * `nameOf` names a pane (`paneNames`).
 */
export function spanEnds(d: Pick<DividerSeam, "left" | "right" | "lefts" | "rights" | "ltr" | "rtl">, nameOf: (pane: string) => string): string {
  const l = namesLine((d.lefts ?? [d.left]).map(nameOf)), r = namesLine((d.rights ?? [d.right]).map(nameOf));
  return d.ltr && d.rtl ? `${l} ↔ ${r}` : d.rtl ? `${r} → ${l}` : `${l} → ${r}`;
}

/** "Browser → Notes: 1 link, last at 10:42" for a divider something crossed between panes further apart (`spanEnds`). */
export function spanLedgerLine(d: DividerSeam, nameOf: (pane: string) => string, time: string): string {
  return `${spanEnds(d, nameOf)}: ${contentsLine(d)}, last at ${time}`;
}

const KIND_WORD: Record<SeamKind, string> = { drop: "dropped", share: "sent", paste: "pasted", quote: "quoted", cable: "carried by a connection", agent: "by the Agent" };
const KIND_ORDER: readonly SeamKind[] = ["drop", "share", "paste", "quote", "cable", "agent"];

/** "1 dropped, 2 sent": how things crossed. */
export function kindsLine(d: Pick<DividerSeam, "kinds">): string {
  return KIND_ORDER.filter((k) => (d.kinds[k] ?? 0) > 0).map((k) => `${d.kinds[k]} ${KIND_WORD[k]}`).join(", ");
}

// ---------------------------------------------------------------- the ledger's rows (round fifteen)

/** How many crossings the ledger lists, latest first; the rest are counted. */
export const LEDGER_ROWS = 4;
/** After this long with nothing new crossing a divider, its seam fades back toward a plain hairline. */
export const SEAM_QUIET_MS = 5 * 60_000;

/** One crossing of a divider, for the ledger: which side it came from and, when that pane's app said where, its place there. */
export interface LedgerRow {
  at: number;
  /** The side it came from: of a divider, its left or right; of the dock's top edge, a pane above it or the dock. */
  side: "left" | "right" | "above" | "dock";
  /** The pane it came from (a layout item id): where "Go to where it came from" goes. */
  source: string;
  kind: SeamKind;
  content: SeamContent;
  /** The source app's own view params for where it was lifted (ids only); only when the crossing names that pane. */
  place?: SeamPlace;
  /** The pane it went into (a layout item id). */
  target: string;
  /** Where the receiving app put it, when it can take it back out (a token, ids only): the row offers Undo. */
  landing?: string;
  /** Taken back out already. */
  undone?: true;
  /** The source app's token for what was lifted (the crossing's `source`), when it watches it there (ids only). */
  lift?: string;
  /** It changed where it came from since; with `landing` and `lift` the row offers "Take the change". */
  changed?: true;
  /** An Agent crossing: the action it called in the other pane's app (an id), and how the person let it run. */
  action?: string;
  approval?: SeamApproval;
  /** A carry between two app panes: the action the Agent read with in the pane it came from (an id). */
  readAction?: string;
  /** A Patch cable's crossing: its id in the cable's own list (cablesStore.ts), so the row can offer the cable's Undo. */
  cable?: string;
}

/**
 * The crossings of divider `d`, latest first, at most `max`, and how many more there are. An entry belongs to the divider
 * when its two ends land on the divider's two panes, by the same rules as the drawn seam (`resolveEnd`).
 */
export function ledgerRows(log: readonly Seam[], d: Pick<DividerSeam, "left" | "right" | "lefts" | "rights">, shown: readonly ShownPane[], max = LEDGER_ROWS): { rows: LedgerRow[]; more: number } {
  // Every pane on one side that crossed with one on the other went over this divider, neighbours or not.
  const ls = d.lefts ?? [d.left], rs = d.rights ?? [d.right];
  return rowsWhere(log, shown, max, (f, t) => (ls.includes(f) && rs.includes(t) ? "left" : rs.includes(f) && ls.includes(t) ? "right" : null));
}

/** The rows of the crossings `sideOf` places on a seam (the side they came from), latest first, at most `max`, and how many more. */
function rowsWhere(log: readonly Seam[], shown: readonly ShownPane[], max: number, sideOf: (from: string, to: string) => LedgerRow["side"] | null): { rows: LedgerRow[]; more: number } {
  const all: LedgerRow[] = [];
  for (let i = log.length - 1; i >= 0; i--) {
    const s = log[i];
    if (!s) continue;
    const f = resolveEnd(s.from, shown), t = resolveEnd(s.to, shown);
    if (!f || !t || f === t) continue;
    const side = sideOf(f, t);
    if (!side) continue;
    const row: LedgerRow = { at: s.at, side, source: f, target: t, kind: s.kind, content: s.content };
    if (s.place && s.from.item === f) row.place = s.place;
    // Undo goes only to the pane the crossing names, never to one that only shows the same app.
    if (s.landing && s.to.item === t) { row.landing = s.landing; if (s.undone) row.undone = true; }
    // Taking a change asks only the pane the crossing names as its source, and gives it only to the pane it went into.
    if (s.source && s.from.item === f) { row.lift = s.source; if (s.changed && !s.undone) row.changed = true; }
    // A cable's Undo, like any Undo, only for the pane the crossing names.
    if (s.cable && s.to.item === t) { row.cable = s.cable; if (s.undone) row.undone = true; }
    if (s.kind === "agent") { if (s.action) row.action = s.action; if (s.approval) row.approval = s.approval; if (s.readAction) row.readAction = s.readAction; }
    all.push(row);
  }
  all.sort((x, y) => y.at - x.at);
  const n = Math.max(0, Math.floor(max));
  return { rows: all.slice(0, n), more: Math.max(0, all.length - n) };
}

// ---------------------------------------------------------------- earlier crossings (round fifty-eight)
//
// The hub: "keeps a ledger you can open and undo from", "click the seam, see what moved, undo one item". The ledger lists
// the latest LEDGER_ROWS crossings and used to only count the rest ("2 earlier crossings"), so a crossing a fifth paste had
// pushed down could not be gone back to, undone or updated, and an older crossing that changed where it came from lit the
// count's dot with no row to act on. Now, folded, the ledger also keeps every earlier crossing that changed where it came
// from (the dot always leads to a row), and the rest are behind "Show N earlier crossings", which lists every crossing of
// that seam the session log still holds. Rows only; nothing new is kept.

/** What a folded ledger shows: the latest `max` rows, and every earlier one that changed where it came from, latest first. */
export interface FoldedRows { rows: LedgerRow[]; more: number }

/** Fold `all` (a seam's rows, latest first) to the latest `max` plus any earlier row still marked changed; `more` counts the rest. */
export function foldRows(all: readonly LedgerRow[], max = LEDGER_ROWS): FoldedRows {
  const n = Math.max(0, Math.floor(max));
  const rows = all.filter((r, i) => i < n || !!r.changed);
  return { rows, more: all.length - rows.length };
}

/** "Show 2 earlier crossings": the button that unfolds a ledger. */
export function earlierLine(more: number): string {
  return more === 1 ? "Show 1 earlier crossing" : `Show ${more} earlier crossings`;
}

/** How many crossings of divider `d` changed where they came from since and are still where they landed. */
export function changedCount(log: readonly Seam[], d: Pick<DividerSeam, "left" | "right" | "lefts" | "rights">, shown: readonly ShownPane[]): number {
  return ledgerRows(log, d, shown, Number.MAX_SAFE_INTEGER).rows.filter((r) => r.changed).length;
}

const ONE: Record<SeamContent, string> = { text: "Text", link: "Link", file: "File", image: "Picture", change: "Change", read: "Read", carry: "Change after a read" };
const HOW: Record<SeamKind, string> = { paste: "pasted", drop: "dropped", share: "sent", quote: "quoted", cable: "carried by a connection", agent: "made by the Agent" };

/** "Link pasted from Browser": one row in words. The same app on both sides says which side. */
export function rowLine(r: Pick<LedgerRow, "side" | "kind" | "content">, leftName: string, rightName: string): string {
  const same = leftName === rightName;
  const from = r.side === "left" ? (same ? `${leftName} (left)` : leftName) : (same ? `${rightName} (right)` : rightName);
  return rowLineFrom(r, from);
}

/** "Link pasted from Terminal (dock)": one row in words, given the name of the pane it came from. */
export function rowLineFrom(r: Pick<LedgerRow, "kind" | "content">, fromName: string): string {
  return `${ONE[r.content]} ${HOW[r.kind]} from ${fromName}`;
}

/** "Link dropped from Browser into Notes": a row naming both ends, for a crossing between panes that are not neighbours. */
export function rowLineBoth(r: Pick<LedgerRow, "kind" | "content">, fromName: string, toName: string): string {
  return `${rowLineFrom(r, fromName)} into ${toName}`;
}

// ---------------------------------------------------------------- what the Agent moved (round thirty-one)
//
// The hub: "tells you exactly what the agent copied", for "anyone who wants to audit what the agent took". An Agent
// crossing names the action the Agent called in the other pane's app, by that action's own title from its manifest, never
// what the Agent put in or got back. A change runs from the Agent's pane into the other one; a read from the other one
// into the Agent's.

const APPROVAL_WORDS: Record<SeamApproval, string> = { once: "you said yes to it", rule: "a rule you set allowed it" };

/** How long an action's title may be in a row; a longer one is cut at a word. */
export const ACTION_TITLE_MAX = 60;

/** An action's title fit for a row: one line, plain, at most ACTION_TITLE_MAX characters; "" when there is none. */
export function actionTitleWords(title: unknown): string {
  if (typeof title !== "string") return "";
  const plain = [...title].map((c) => { const n = c.codePointAt(0) ?? 32; return n < 32 || n === 127 || n === 0x2028 || n === 0x2029 ? " " : c; }).join("");
  const one = plain.replace(/\s+/g, " ").trim();
  if (one.length <= ACTION_TITLE_MAX) return one;
  // By whole characters: a character written as two code units (an emoji) is never left half cut at the limit.
  const cut = one.slice(0, ACTION_TITLE_MAX).replace(/[\ud800-\udbff]$/, "");
  const at = cut.lastIndexOf(" ");
  return `${(at > 20 ? cut.slice(0, at) : cut).replace(/[\s.,;:]+$/, "")}...`;
}

/**
 * "The Agent changed Notes: Update a note (you said yes to it)": an Agent crossing in words. `appName` is the other pane's
 * (where the change went, or where the read came from); `title` the action's title, when its app declares one.
 */
export function agentRowLine(r: Pick<LedgerRow, "content" | "approval">, appName: string, title = ""): string {
  const what = r.content === "read" ? `The Agent read from ${appName}` : `The Agent changed ${appName}`;
  const how = r.approval ? ` (${APPROVAL_WORDS[r.approval]})` : "";
  return `${what}${title ? `: ${title}` : ""}${how}`;
}

const CARRY_APPROVAL_WORDS: Record<SeamApproval, string> = { once: "you said yes to the change", rule: "a rule you set allowed the change" };

/**
 * "The Agent read from Browser, then changed Notes: Read the page, then Update a note (you said yes to the change)": what the
 * Agent carried between two app panes (round forty-three), by each app's own title for the action, when both declare one. It
 * says what the Agent did on each side, never that a particular thing went from one into the other.
 */
export function carryRowLine(r: Pick<LedgerRow, "approval">, fromName: string, toName: string, readTitle = "", title = ""): string {
  const titles = readTitle && title ? `: ${readTitle}, then ${title}` : title ? `: ${title}` : "";
  const how = r.approval ? ` (${CARRY_APPROVAL_WORDS[r.approval]})` : "";
  return `The Agent read from ${fromName}, then changed ${toName}${titles}${how}`;
}

/** The pane on the far side of an Agent crossing from the Agent's own: where a change went, or where a read came from. */
export const agentOtherSide = (r: Pick<LedgerRow, "content" | "source" | "target">): string => (r.content === "read" ? r.source : r.target);

/** How long until a seam last crossed at `lastAt` goes quiet (0 when it already has). */
export function quietIn(lastAt: number, now: number, quietMs = SEAM_QUIET_MS): number {
  return Math.max(0, lastAt + quietMs - now);
}

/** "14 crossings between panes in this window this session": the session's total, for the ledger's foot. */
export function sessionLine(total: number): string {
  const n = Math.max(0, Math.floor(total));
  return `${n} ${n === 1 ? "crossing" : "crossings"} between panes in this window this session`;
}

// ---------------------------------------------------------------- the dock's top edge (round twenty-six)
//
// The hub: "Every seam has its own ledger, and the dock's top edge counts as a seam." The dock sits under every column
// (`dockSpan: "all"`) or under the first one only, so its top edge borders one or more panes. A crossing between the dock's
// pane and a pane right above it belongs to that edge. A crossing between the dock under the first column and the pane in
// the second crosses the low end of the divider between the columns, not this edge, so it is drawn on that divider
// (`dividerSeams` with `dockFirst`, round forty-eight).

/** What crossed the dock's top edge. */
export interface DockSeam {
  edge: "dock";
  /** The dock's pane. */
  dock: string;
  /** The panes above the edge, left to right. */
  above: string[];
  /** The panes above that crossed with the dock, left to right. */
  with: string[];
  /** Crossings both ways. */
  count: number;
  /** Into the dock from above. */
  down: number;
  /** Out of the dock into a pane above. */
  up: number;
  lastAt: number;
  kinds: Partial<Record<SeamKind, number>>;
  contents: Partial<Record<SeamContent, number>>;
}

/**
 * The dock's top edge, or null when the dock is not on screen or nothing crossed it this session. `above` is every pane whose
 * bottom is the dock's top edge (null for an empty slot); `shown` is every pane on screen, as for `dividerSeams`.
 */
export function dockSeam(pairs: readonly SeamPair[], dock: ShownPane | null, above: readonly (ShownPane | null)[], shown: readonly ShownPane[]): DockSeam | null {
  if (!dock) return null;
  const ups = above.filter((p): p is ShownPane => !!p && p.id !== dock.id).map((p) => p.id);
  let d: DockSeam | null = null;
  const crossed = new Set<string>();
  for (const p of pairs) {
    const ra = resolveEnd(p.a, shown), rb = resolveEnd(p.b, shown);
    if (!ra || !rb || ra === rb) continue;
    const aDock = ra === dock.id && ups.includes(rb), bDock = rb === dock.id && ups.includes(ra);
    if (!aDock && !bDock) continue;
    if (!d) d = { edge: "dock", dock: dock.id, above: ups, with: [], count: 0, down: 0, up: 0, lastAt: p.lastAt, kinds: {}, contents: {} };
    d.count += p.count;
    d.up += aDock ? p.aToB : p.bToA;
    d.down += aDock ? p.bToA : p.aToB;
    d.lastAt = Math.max(d.lastAt, p.lastAt);
    add(d.kinds, p.kinds);
    add(d.contents, p.contents);
    crossed.add(aDock ? rb : ra);
  }
  if (d) d.with = ups.filter((id) => crossed.has(id));
  return d;
}

/** The crossings of the dock's top edge, latest first, at most `max`, and how many more there are. */
export function dockLedgerRows(log: readonly Seam[], d: Pick<DockSeam, "dock" | "above">, shown: readonly ShownPane[], max = LEDGER_ROWS): { rows: LedgerRow[]; more: number } {
  return rowsWhere(log, shown, max, (f, t) => (f === d.dock && d.above.includes(t) ? "dock" : t === d.dock && d.above.includes(f) ? "above" : null));
}

/** How many crossings of the dock's top edge changed where they came from since and are still where they landed. */
export function dockChangedCount(log: readonly Seam[], d: Pick<DockSeam, "dock" | "above">, shown: readonly ShownPane[]): number {
  return dockLedgerRows(log, d, shown, Number.MAX_SAFE_INTEGER).rows.filter((r) => r.changed).length;
}

/** "Browser and Notes": names in a sentence. */
export function namesLine(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** "Browser → Terminal (dock)": the panes above and the dock, with an arrow each way something crossed. */
export function dockEnds(d: Pick<DockSeam, "up" | "down">, dockName: string, aboveNames: readonly string[]): string {
  const above = namesLine(aboveNames);
  return d.up && d.down ? `${above} ↔ ${dockName}` : d.up ? `${dockName} → ${above}` : `${above} → ${dockName}`;
}

/** "Browser → Terminal (dock): 2 pieces of text, last at 10:42": the dock edge's ledger line. */
export function dockLedgerLine(d: DockSeam, dockName: string, aboveNames: readonly string[], time: string): string {
  return `${dockEnds(d, dockName, aboveNames)}: ${contentsLine(d)}, last at ${time}`;
}

const POSITION: Record<number, readonly string[]> = { 1: [""], 2: ["left", "right"], 3: ["left", "middle", "right"] };

/**
 * What a divider's ledger calls each pane, by layout item, for rows that name both ends (round forty-eight): its app's name,
 * two columns that show the same app told apart by column ("Browser (left)"), and a dock under the first column marked
 * "(dock)". `columns` are the columns side by side as drawn, null for an empty slot.
 */
export function paneNames(columns: readonly ({ id: string; name: string } | null)[], dock: { id: string; name: string } | null): Record<string, string> {
  const out: Record<string, string> = {};
  const all = columns.filter((p): p is { id: string; name: string } => !!p);
  columns.forEach((p, column) => {
    if (!p) return;
    const twin = all.some((q) => q.id !== p.id && q.name === p.name);
    const where = POSITION[columns.length]?.[column] ?? "";
    out[p.id] = twin && where ? `${p.name} (${where})` : p.name;
  });
  if (dock) out[dock.id] = `${dock.name} (dock)`;
  return out;
}

/**
 * What the ledger calls each pane at the dock's edge, by layout item: its app's name, the dock's marked "(dock)", and two
 * panes above that show the same app told apart by their column ("Browser (left)"). `above` carries each pane's column
 * index out of `columns` side by side.
 */
export function dockNames(dock: { id: string; name: string }, above: readonly { id: string; name: string; column: number }[], columns: number): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of above) {
    const twin = above.some((q) => q.id !== p.id && q.name === p.name);
    const where = POSITION[columns]?.[p.column] ?? "";
    out[p.id] = twin && where ? `${p.name} (${where})` : p.name;
  }
  out[dock.id] = `${dock.name} (dock)`;
  return out;
}

// ---------------------------------------------------------------- the drag glow (round twenty-eight)
//
// The hub: "drag glow needs a pointer". While a pane's frame has a drag under way (seamsCrossed.ts `seamDragFrom`), the
// seams a drop from it could cross glow softly: the dividers beside it and, when it borders the dock's top edge, that edge.
// A divider beside an empty slot does not glow for a drop into that slot: a drop there opens no pane, so nothing would
// cross. It does glow when a pane lies beyond the empty slot (round sixty-eight), since a drop into that pane is drawn on it.
//
// Round sixty-six, the glow on far seams: since round forty-eight a drop into a pane further away is drawn on every divider
// it went over (`dividerSeams`), so the glow now lights those too, the same way: from the left column of three, both
// dividers; from a dock under the first column, the dividers out of that column as well as its top edge. A divider that only
// a drop further away would cross is named in `far`, so it can glow more quietly than the one right beside the pane.

/** Where a drag from pane `from` could cross: the dividers (by index), which of them are far, and the dock's top edge. */
export interface SeamReach {
  dividers: number[];
  dock: boolean;
  /** The dividers in `dividers` that are not beside the dragging pane's column: only a drop further away crosses them. */
  far?: number[];
}

/**
 * The seams a drop from pane `from` could be drawn on, among the columns `slots` (as drawn, null for an empty slot) and,
 * with a dock, its top edge (`above` as for `dockSeam`). `dockFirst` is the dock when it sits under the first column only:
 * it then counts as that column, as in `dividerSeams`. Null when `from` is null or is not on screen.
 */
export function seamReach(from: string | null, slots: readonly (ShownPane | null)[], dock: ShownPane | null, above: readonly (ShownPane | null)[], dockFirst: ShownPane | null = null): SeamReach | null {
  if (!from) return null;
  const inCols = slots.some((p) => p?.id === from);
  const isDock = dock?.id === from;
  if (!inCols && !isDock) return null;
  // The dragging pane's column as `dividerSeams` places it; a dock under every column has none (its top edge borders them).
  const col = inCols ? slots.findIndex((p) => p?.id === from) : dockFirst?.id === from ? 0 : -1;
  const lit = new Set<number>();
  if (col >= 0) {
    // Every other pane a drop could land in, by column: a filled column, and the first one's dock under it.
    const targets = slots.flatMap((p, i) => (p && p.id !== from ? [i] : []));
    if (dockFirst && dockFirst.id !== from) targets.push(0);
    for (const t of targets) {
      const [lo, hi] = t < col ? [t, col] : [col, t];
      // Both ends are panes, so every divider between them is crossed, empty slots between included.
      for (let i = lo; i < hi; i++) lit.add(i);
    }
  }
  const dividers = [...lit].sort((x, y) => x - y);
  const far = dividers.filter((i) => i !== col && i + 1 !== col);
  const ups = above.filter((p): p is ShownPane => !!p && p.id !== dock?.id);
  const dockEdge = !!dock && (isDock ? ups.length > 0 : ups.some((p) => p.id === from));
  return far.length ? { dividers, dock: dockEdge, far } : { dividers, dock: dockEdge };
}
