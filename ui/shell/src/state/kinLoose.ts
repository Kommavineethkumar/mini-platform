// Kin (labs.kin, ROOMS-SPEC.md 3.8): threads among the loose tabs. Pure.
//
// The hub's Kin is for "a tangle of tabs from one trail of thought, which Tidy would split wrongly by title", and the spec
// lets Tidy use kin as one grouping signal while it still only proposes. So beside Tidy, the loose tray names each set of
// loose Browser tabs that came from one another ("4 tabs from the Ring buffers thread") and offers to stack it. Nothing is
// grouped by looking: the stack is made only on the person's press, with Undo (frame/sidebar/kinLoose.tsx).
//
// A set is the loose tabs one kin graph connects: through openers, the Agent chat that found them, a note that cites them,
// a closed tab a room remembers, or a tab already in a stack. A private row is never walked through and never gathered, so it
// never joins two sets. Only tabs a stack may take are gathered (`stackableTab`: open, not private, pinned, grouped or driven
// by an agent). Nothing is inferred from titles, addresses or timing.
import type { KinGraph } from "./rooms";
import { KIN_STACK_MAX, stackableTab } from "./kinStack";
import { keyOf, type SbEntry } from "./sidebarModel";

/** Sets offered at once, the largest first. */
export const LOOSE_THREADS_MAX = 3;
/** Rows one set's walk visits at most, so a chat that found hundreds of pages stays cheap. */
const WALK_MAX = 200;
/** Steps up a chain the anchor's origin is looked for. */
const UP_MAX = 8;

export interface LooseThread {
  /** Stable for the session: the anchor's key. "Not now" hides the offer by it. */
  id: string;
  /** The tab the Browser names the stack after: the one furthest back on the thread. */
  anchor: SbEntry;
  /** Every loose tab it gathers, the anchor first, at most `KIN_STACK_MAX`. */
  tabs: SbEntry[];
  /**
   * Where the thread starts, by name: the anchor itself, or the chat, tab or note it came from (a row that has gone by the
   * name `kinGraph` was given for it, round one hundred and eighty-nine); null when nothing is known.
   */
  origin: string | null;
  /** Loose tabs on the same thread past the cap, which stay loose. */
  left: number;
}

/** The line's words: "4 tabs from the Ring buffers thread", or "4 tabs from one thread". */
export function looseThreadWords(t: Pick<LooseThread, "tabs" | "origin">): string {
  return t.origin ? `${t.tabs.length} tabs from the ${t.origin} thread` : `${t.tabs.length} tabs from one thread`;
}

/**
 * The sets of loose tabs that came from one another, as `graph` (`kinGraph`, Kin on) sees them: each with at least two tabs
 * a stack may take, the largest first, at most `max`. Within a set the tab with the shortest chain back comes first (the
 * oldest on a tie), and the set is named after where that chain starts.
 */
export function looseThreads(loose: readonly SbEntry[], graph: KinGraph, max = LOOSE_THREADS_MAX): LooseThread[] {
  const cands = new Map<string, SbEntry>();
  for (const e of loose) if (stackableTab(e)) cands.set(keyOf(e), e);
  if (cands.size < 2) return [];
  const titles = new Map<string, string | null>();
  const parents = new Map<string, string[]>();
  const relativesOf = (k: string) => {
    const list = graph.of(k).filter((r) => !r.private);
    if (!parents.has(k)) parents.set(k, list.filter((r) => r.dir === "from").map((r) => r.key));
    for (const r of list) if (!titles.has(r.key)) titles.set(r.key, r.title);
    return list;
  };
  const done = new Set<string>();
  const out: LooseThread[] = [];
  for (const start of cands.keys()) {
    if (done.has(start)) continue;
    // One connected set, walked through every row that is not private (closed, grouped and other apps' rows included).
    const seen = new Set([start]);
    const queue = [start];
    while (queue.length && seen.size < WALK_MAX) {
      const k = queue.shift() as string;
      for (const r of relativesOf(k)) {
        if (seen.has(r.key)) continue;
        seen.add(r.key);
        queue.push(r.key);
      }
    }
    const members = [...seen].filter((k) => cands.has(k));
    for (const k of members) done.add(k);
    if (members.length < 2) continue;
    // How far back each tab's own chain goes, and where it starts.
    const chain = (k: string) => {
      let at = k, n = 0;
      const been = new Set([k]);
      for (; n < UP_MAX; n++) {
        const up = (parents.get(at) ?? relativesOf(at).filter((r) => r.dir === "from").map((r) => r.key)).find((p) => !been.has(p));
        if (!up) break;
        been.add(up);
        at = up;
      }
      return { n, top: at };
    };
    const ranked = members.map((k) => ({ k, e: cands.get(k) as SbEntry, ...chain(k) }))
      .sort((a, b) => a.n - b.n || (a.e.openedAt ?? 0) - (b.e.openedAt ?? 0) || a.k.localeCompare(b.k));
    const first = ranked[0];
    const tabs = ranked.slice(0, KIN_STACK_MAX).map((r) => r.e);
    const origin = first.top === first.k ? first.e.title || null : titles.get(first.top) ?? null;
    out.push({ id: first.k, anchor: first.e, tabs, origin, left: ranked.length - tabs.length });
  }
  return out.sort((a, b) => b.tabs.length - a.tabs.length || a.id.localeCompare(b.id)).slice(0, max);
}

/**
 * The lines Tidy adds to its prompt to the Agent while Kin is on: which loose tabs came from one another, by tab id only,
 * so the Agent keeps each set in one pile instead of splitting it by title. Empty when there are none.
 */
export function kinTidyLines(threads: readonly LooseThread[]): string[] {
  if (!threads.length) return [];
  return [
    "Some of these tabs came from one another (opened from each other, or found or cited together). Keep each of these sets in one group:",
    ...threads.map((t) => `- tab ids ${t.tabs.map((x) => x.id).join(", ")}`),
  ];
}
