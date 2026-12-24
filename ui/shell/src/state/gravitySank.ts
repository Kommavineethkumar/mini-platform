// Gravity (lab `labs.gravity`, design hub sidebar.html#gravity): what sank, and why. The hub says the list tidies itself
// "visibly" and names the risk ("Surprise if a tab sinks you wanted"); CRITIQUE.md § 7 asks every decision Gravity makes on its
// own to carry a reason and a way out. Sinking (sidebarModel.ts `sinks`) happens while nobody looks, so a row could vanish into
// Later with no word. This module works out which sunk tabs the person has not been told about yet, and the words that say so.
// The notice (frame/sidebar/GravitySank.tsx) offers the way back on a press, with Undo; nothing here moves a tab.
//
// "Told" is kept on this device (localStorage, at most `SANK_SEEN_MAX`): each tab's key with the last visit it had when the
// person saw it sink. A tab that is opened again, floats up and sinks once more has a newer last visit, so it is new again.
// Never a private or redacted row: they still sink, but are not named in the notice nor written down here.
import { signal } from "@preact/signals";
import { labGravity } from "./labSignals";
import { daysSince, keyOf, type SbEntry } from "./sidebarModel";

const SEEN_KEY = "mini.sidebar.gravity.sankSeen";
/** At most this many told tabs are kept. */
export const SANK_SEEN_MAX = 200;
/** At most this many tabs are named in the notice; the rest are counted. */
export const SANK_NAMED = 3;

/** Told tabs: key → the last visit the tab had when the person saw it sink (ms). */
export type SankSeen = Readonly<Record<string, number>>;

const local = typeof localStorage === "undefined" ? undefined : localStorage;

/** Read a stored map, keeping only well-formed pairs. */
export function parseSankSeen(v: unknown): SankSeen {
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  const out: Record<string, number> = {};
  for (const [k, t] of Object.entries(v as Record<string, unknown>)) {
    if (typeof t === "number" && Number.isFinite(t) && k.length <= 600) out[k] = t;
  }
  return out;
}

const read = (): SankSeen => { try { const s = local?.getItem(SEEN_KEY); return s ? parseSankSeen(JSON.parse(s)) : {}; } catch { return {}; } };

/** The told tabs on this device, as last read or written. */
export const sankSeen = signal<SankSeen>(read());

if (typeof window !== "undefined") {
  window.addEventListener("storage", (ev) => { if (ev.key === SEEN_KEY) sankSeen.value = read(); });
}

export interface SankRow { entry: SbEntry; lastVisit: number }

export interface SankNotice {
  /** Every newly sunk tab, heaviest first as the weight sort sank them. */
  rows: SankRow[];
  /** The ones named in the list (at most `SANK_NAMED`). */
  named: SankRow[];
  /** What the notice says. */
  sentence: string;
}

/**
 * The sunk tabs the person has not been told about: not private, not a placeholder, and either never told or told with an
 * older last visit (it came back up and sank again). `sunk` is what the weight sort sank, in its order.
 */
export function newlySunk(
  sunk: readonly SbEntry[], lastVisit: (e: SbEntry) => number, seen: SankSeen, isPrivate: (e: SbEntry) => boolean = (e) => !!e.private,
): SankRow[] {
  const out: SankRow[] = [];
  for (const e of sunk) {
    if (e.kind !== "tab" || e.redacted || e.private || isPrivate(e)) continue;
    const t = lastVisit(e);
    if (seen[keyOf(e)] === t) continue;
    out.push({ entry: e, lastVisit: t });
  }
  return out;
}

const dayWords = (d: number) => `${d} ${d === 1 ? "day" : "days"}`;

/** The notice for newly sunk tabs, or null when there are none. */
export function sankNoticeOf(rows: readonly SankRow[], now: number): SankNotice | null {
  if (!rows.length) return null;
  const least = Math.min(...rows.map((r) => daysSince(r.lastVisit, now)));
  const sentence = rows.length === 1
    ? `“${rows[0].entry.title}” moved to Later. You had not opened it for ${dayWords(least)}, and nothing was closed.`
    : `${rows.length} tabs moved to Later. You had not opened them for ${dayWords(least)} or more, and nothing was closed.`;
  return { rows: [...rows], named: rows.slice(0, SANK_NAMED), sentence };
}

/**
 * Remember that the person was told about these sunk tabs. With `replace`, the told list becomes exactly these (the whole
 * sunk list, so tabs that came back up are forgotten); otherwise they are added. Writes nothing with the lab off.
 */
export function markSankSeen(rows: readonly SankRow[], replace = false): void {
  if (!labGravity.peek()) return;
  const base: Record<string, number> = replace ? {} : { ...read() };
  for (const r of rows) {
    if (r.entry.private || r.entry.redacted) continue;
    base[keyOf(r.entry)] = r.lastVisit;
  }
  const keys = Object.keys(base);
  const next: Record<string, number> = keys.length > SANK_SEEN_MAX
    ? Object.fromEntries(Object.entries(base).sort((a, b) => b[1] - a[1]).slice(0, SANK_SEEN_MAX))
    : base;
  try { local?.setItem(SEEN_KEY, JSON.stringify(next)); } catch { /* private mode or full */ }
  sankSeen.value = next;
}

/** Test hook: read storage again. */
export function resetSankSeenForTest(): void {
  sankSeen.value = read();
}
