// Living seams, the drawn seam (docs/design/mini-vision/shell.html#living-seams, mock screen 56): which divider between
// two side-by-side panes carries a seam this session, and the ledger line it shows. Pure: Panes.tsx feeds it the session's
// pairs (seamsSession.ts `seamPairsNow`) and the columns on screen, and draws what comes back (frame/SeamMark.tsx).
//
// An end that names a pane lands on that pane while it is on screen. An end that names only an app (an intent's handler)
// lands on that app's pane when exactly one pane on screen shows the app; with two or more it is not drawn, because a seam
// on the wrong divider would say something that did not happen. Only dividers between neighbouring columns are drawn; a
// pair whose panes are not neighbours (left and right of three) stays in Settings › Labs.
import type { SeamPlace } from "@mini/types/seam";
import { contentsLine, type Seam, type SeamContent, type SeamEnd, type SeamKind, type SeamPair } from "./seams";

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
 */
export function dividerSeams(pairs: readonly SeamPair[], slots: readonly (ShownPane | null)[], shown: readonly ShownPane[]): DividerSeam[] {
  const by = new Map<number, DividerSeam>();
  for (const p of pairs) {
    const ra = resolveEnd(p.a, shown), rb = resolveEnd(p.b, shown);
    if (!ra || !rb || ra === rb) continue;
    for (let i = 0; i + 1 < slots.length; i++) {
      const l = slots[i], r = slots[i + 1];
      if (!l || !r) continue;
      const forward = l.id === ra && r.id === rb;
      if (!forward && !(l.id === rb && r.id === ra)) continue;
      let d = by.get(i);
      if (!d) { d = { index: i, left: l.id, right: r.id, count: 0, ltr: 0, rtl: 0, lastAt: p.lastAt, kinds: {}, contents: {} }; by.set(i, d); }
      d.count += p.count;
      d.ltr += forward ? p.aToB : p.bToA;
      d.rtl += forward ? p.bToA : p.aToB;
      d.lastAt = Math.max(d.lastAt, p.lastAt);
      add(d.kinds, p.kinds);
      add(d.contents, p.contents);
      break;
    }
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

const KIND_WORD: Record<SeamKind, string> = { drop: "dropped", share: "sent", paste: "pasted", cable: "carried by a cable" };
const KIND_ORDER: readonly SeamKind[] = ["drop", "share", "paste", "cable"];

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
  /** The side it came from. */
  side: "left" | "right";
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
}

/**
 * The crossings of divider `d`, latest first, at most `max`, and how many more there are. An entry belongs to the divider
 * when its two ends land on the divider's two panes, by the same rules as the drawn seam (`resolveEnd`).
 */
export function ledgerRows(log: readonly Seam[], d: Pick<DividerSeam, "left" | "right">, shown: readonly ShownPane[], max = LEDGER_ROWS): { rows: LedgerRow[]; more: number } {
  const all: LedgerRow[] = [];
  for (let i = log.length - 1; i >= 0; i--) {
    const s = log[i];
    if (!s) continue;
    const f = resolveEnd(s.from, shown), t = resolveEnd(s.to, shown);
    if (!f || !t || f === t) continue;
    const side = f === d.left && t === d.right ? "left" : f === d.right && t === d.left ? "right" : null;
    if (!side) continue;
    const row: LedgerRow = { at: s.at, side, source: f, target: t, kind: s.kind, content: s.content };
    if (s.place && s.from.item === f) row.place = s.place;
    // Undo goes only to the pane the crossing names, never to one that only shows the same app.
    if (s.landing && s.to.item === t) { row.landing = s.landing; if (s.undone) row.undone = true; }
    // Taking a change asks only the pane the crossing names as its source, and gives it only to the pane it went into.
    if (s.source && s.from.item === f) { row.lift = s.source; if (s.changed && !s.undone) row.changed = true; }
    all.push(row);
  }
  all.sort((x, y) => y.at - x.at);
  const n = Math.max(0, Math.floor(max));
  return { rows: all.slice(0, n), more: Math.max(0, all.length - n) };
}

/** How many crossings of divider `d` changed where they came from since and are still where they landed. */
export function changedCount(log: readonly Seam[], d: Pick<DividerSeam, "left" | "right">, shown: readonly ShownPane[]): number {
  return ledgerRows(log, d, shown, Number.MAX_SAFE_INTEGER).rows.filter((r) => r.changed).length;
}

const ONE: Record<SeamContent, string> = { text: "Text", link: "Link", file: "File", image: "Picture" };
const HOW: Record<SeamKind, string> = { paste: "pasted", drop: "dropped", share: "sent", cable: "carried by a cable" };

/** "Link pasted from Browser": one row in words. The same app on both sides says which side. */
export function rowLine(r: Pick<LedgerRow, "side" | "kind" | "content">, leftName: string, rightName: string): string {
  const same = leftName === rightName;
  const from = r.side === "left" ? (same ? `${leftName} (left)` : leftName) : (same ? `${rightName} (right)` : rightName);
  return `${ONE[r.content]} ${HOW[r.kind]} from ${from}`;
}

/** How long until a seam last crossed at `lastAt` goes quiet (0 when it already has). */
export function quietIn(lastAt: number, now: number, quietMs = SEAM_QUIET_MS): number {
  return Math.max(0, lastAt + quietMs - now);
}

/** "14 crossings between panes in this window this session": the session's total, for the ledger's foot. */
export function sessionLine(total: number): string {
  const n = Math.max(0, Math.floor(total));
  return `${n} ${n === 1 ? "crossing" : "crossings"} between panes in this window this session`;
}
