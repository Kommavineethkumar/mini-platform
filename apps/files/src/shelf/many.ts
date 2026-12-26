// Several files at once: which can go, and sharing them one after the other. Pure: the sharing itself is handed in.
import { plural } from "./shelf";

/** So many in one go. The rest are left out, and the list says so. */
export const MANY_MAX = 50;
export const TOO_MANY = `Only ${MANY_MAX} files can go at once. Share this one after.`;
export const STOPPED = "You stopped before this one.";

export interface Item { path: string; name: string; size: number }
export type State = { kind: "going" } | { kind: "shared" } | { kind: "failed"; why: string };

export interface Watch {
  /** False once no other file should start. */
  go: () => boolean;
  state: (item: Item, state: State) => void;
  words: (e: unknown) => string;
  /** Words after which the next file would fail the same way. */
  final: (words: string) => boolean;
}

/** Share each in turn. What arrived stays, and a file that did not go never holds back the next, unless none could. */
export async function shareEach(items: readonly Item[], one: (item: Item) => Promise<void>, watch: Watch): Promise<{ shared: Item[]; failed: Item[] }> {
  const shared: Item[] = [], failed: Item[] = [];
  let ended: string | undefined;
  const fail = (item: Item, why: string) => { failed.push(item); watch.state(item, { kind: "failed", why }); };
  for (const item of items) {
    if (ended === undefined && !watch.go()) ended = STOPPED;
    if (ended !== undefined) { fail(item, ended); continue; }
    watch.state(item, { kind: "going" });
    try { await one(item); shared.push(item); watch.state(item, { kind: "shared" }); }
    catch (e) {
      if (!watch.go()) ended = STOPPED;
      const why = ended ?? watch.words(e);
      if (watch.final(why)) ended = why;
      fail(item, why);
    }
  }
  return { shared, failed };
}

/** "Plan.md", "Plan.md and Notes.md", "Plan.md, Notes.md and 3 more". */
export function nameList(names: readonly string[]): string {
  if (names.length < 3) return names.join(" and ");
  return `${names.slice(0, 2).join(", ")} and ${names.length === 3 ? names[2] : `${names.length - 2} more`}`;
}

/** What happened, honest about what did not go. */
export function manyWords(shared: number, failed: readonly string[], team: string): string {
  const total = shared + failed.length, names = nameList(failed);
  if (!failed.length) return `Shared ${plural(total, "file")} with ${team}`;
  return shared ? `Shared ${shared} of ${plural(total, "file")} with ${team}. Not shared: ${names}.` : `Nothing was shared. Not shared: ${names}.`;
}
