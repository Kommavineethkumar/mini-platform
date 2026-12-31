// One app, changed from two places since either of them last read it: two views of Builder, or a view and Mini's Agent. What each of
// them did stays: a field that only one side changed is taken from that side, and versions made on the other side go to History
// (core/app/history.ts `past`), where they can be looked at and put back. Pure.
import { numberAt, prune } from "./app/history";
import type { AppDraft, Draft, PastTurn } from "./types";

/** The value as one line that says the same whatever order its keys are in: Mini's storage puts them in an order of its own. */
export const oneOrder = (value: unknown): string => JSON.stringify(value, (_k, v: unknown) =>
  v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v) ?? "";
const same = (a: unknown, b: unknown) => a === b || oneOrder(a) === oneOrder(b);

/** `mine` with the versions that `theirs` has and `was` had not, set aside. The same app when there are none. */
export function withVersionsOf(mine: AppDraft, theirs: AppDraft | undefined, was: AppDraft | undefined): AppDraft {
  if (!theirs || theirs === was || theirs === mine) return mine;
  const known = new Set([mine, was].flatMap((a) => [...(a?.turns ?? []), ...(a?.past ?? [])].map((t) => t.id)));
  const pages = new Set([...mine.turns, ...(mine.past ?? [])].map((t) => t.sha));
  const more = [...theirs.turns.map((t, i): PastTurn => ({ ...t, n: numberAt(theirs, i) })), ...(theirs.past ?? [])]
    .filter((t) => !known.has(t.id) && theirs.snapshots[t.sha] !== undefined && (t.called || !pages.has(t.sha)));
  // The page of a version that was published there: the draft now says that it went out (core/published.ts).
  const sent = (theirs.kept ?? []).filter((sha) => !mine.kept?.includes(sha) && !was?.kept?.includes(sha));
  if (!more.length && !sent.length) return mine;
  const pick = Object.fromEntries([...more.map((t) => t.sha), ...sent].map((sha) => [sha, theirs.snapshots[sha]]));
  return prune({
    ...mine, snapshots: { ...pick, ...mine.snapshots },
    ...(more.length ? { past: [...(mine.past ?? []), ...more] } : {}), ...(sent.length ? { kept: [...sent, ...(mine.kept ?? [])] } : {}),
  });
}

/** What both sides did since `was`. Where they changed the same thing, `mine` stays on screen. */
export function bothSides(was: Draft, mine: Draft, theirs: Draft): Draft {
  const out: Record<string, unknown> = {};
  for (const k of new Set([...Object.keys(mine), ...Object.keys(theirs)]) as Set<keyof Draft>) {
    const from = same(was[k], mine[k]) ? theirs : mine;
    if (from[k] !== undefined) out[k] = from[k];
  }
  // No side takes the app itself away: a draft without one is from before it was made.
  if (!theirs.app && mine.app) out.app = mine.app;
  const next = out as unknown as Draft;
  return next.app && next.app === mine.app && mine.app !== undefined ? { ...next, app: withVersionsOf(mine.app, theirs.app, was.app) } : next;
}
