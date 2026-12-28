// What is said about one record, as talks: a comment and the answers to it (docs/design/builder-team-data.md, "Comments"). Pure, and the
// same for the app that shows them (teamBar.ts) and for Mini, which brings an answer to the inbox of whoever it is for (recordTalk.ts).

/** `re`: the talk this belongs to, by the key of the comment that began it. Missing on the one that begins one. */
export interface InTalk { key: string; re?: string; at: number }

/** The talk a comment is in. */
export const talkOf = (c: Pick<InTalk, "key" | "re">): string => c.re ?? c.key;

/**
 * Every talk with what was said in it, oldest first; the comment that began it leads, whatever its time. The talk somebody spoke in
 * last comes last: an answer to an old question stands where new comments do.
 */
export function talksOf<C extends InTalk>(all: readonly C[]): C[][] {
  const by = new Map<string, C[]>();
  for (const c of all) { const id = talkOf(c), t = by.get(id); if (t) t.push(c); else by.set(id, [c]); }
  const lead = (c: C) => (c.re === undefined ? 0 : 1);
  const last = (t: C[]) => Math.max(...t.map((c) => c.at));
  return [...by.values()].map((t) => t.sort((a, b) => lead(a) - lead(b) || a.at - b.at)).sort((a, b) => last(a) - last(b));
}

/** The comment that `mine` answers: what somebody else said last in the same talk before it. Undefined for one that begins a talk. */
export function answeredBy<C extends InTalk>(all: readonly C[], mine: InTalk, own: (c: C) => boolean): C | undefined {
  if (mine.re === undefined) return undefined;
  return all.filter((c) => c.key !== mine.key && talkOf(c) === mine.re && !own(c) && c.at <= mine.at).sort((a, b) => b.at - a.at)[0];
}

/** The last talks that fit in `most`, oldest first. A talk is not cut in two, but for one that is longer than that: its beginning stays, and what was said last. */
export function lastTalks<C>(talks: readonly (readonly C[])[], most: number): C[][] {
  const out: C[][] = [];
  let left = most;
  for (const t of [...talks].reverse()) {
    if (t.length > left && out.length) break;
    out.unshift(t.length > left ? [...t.slice(0, 1), ...t.slice(1).slice(-(left - 1))] : [...t]);
    left -= t.length;
    if (left <= 0) break;
  }
  return out;
}
