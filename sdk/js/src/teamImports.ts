// What a teammate brought in from a spreadsheet, or took back again, as one line in the list of what is new in a shared app. A made
// app's records say which spreadsheet they came from (apps/builder/src/core/app/broughtIn.ts): without this, 300 rows are 300 lines.
import type { TeamChange } from "./teamRecords";

/** One spreadsheet that one person brought in, or what they took away of one. */
export interface ImportNews {
  key: string;
  by: string;
  at: number;
  /** New because of it. */
  added: TeamChange[];
  /** Here already, and changed by it. */
  changed: TeamChange[];
  /** Came in with it, and were removed. */
  removed: TeamChange[];
  /** Changed by it, and as they were again. */
  restored: TeamChange[];
}

const cameWith = (v: TeamChange["value"] | undefined): { i: string; changed: boolean } | null => {
  const b = v?.broughtIn as { i?: unknown; w?: unknown } | null | undefined;
  return b && typeof b === "object" && typeof b.i === "string" ? { i: b.i, changed: b.w !== undefined } : null;
};

/** The changes, newest first as they came, with those of one spreadsheet together in place of the newest of them. One alone stays what it is. */
export function withImports(news: readonly TeamChange[]): (TeamChange | ImportNews)[] {
  const all = new Map<string, ImportNews>(), out: (TeamChange | ImportNews)[] = [];
  for (const c of news) {
    const now = cameWith(c.value), was = cameWith(c.was);
    // What somebody else changed since has more to say than where it came from.
    const what = c.said || c.back || c.also?.length ? null
      : c.gone ? (now && !now.changed ? (["out", "removed", now.i] as const) : null)
      : c.added ? (now && !now.changed ? (["in", "added", now.i] as const) : null)
      : was?.changed && was.i !== now?.i ? (["out", "restored", was.i] as const)
      : now?.changed && now.i !== was?.i ? (["in", "changed", now.i] as const) : null;
    if (!what) { out.push(c); continue; }
    const key = `${what[0]}/${what[2]}/${c.by}`;
    let one = all.get(key);
    if (!one) { one = { key, by: c.by, at: c.at, added: [], changed: [], removed: [], restored: [] }; all.set(key, one); out.push(one); }
    one[what[1]].push(c);
  }
  return out.map((x) => { if (!("removed" in x)) return x; const of = [...x.added, ...x.changed, ...x.removed, ...x.restored]; return of.length === 1 && of[0] ? of[0] : x; });
}
