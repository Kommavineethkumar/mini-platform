// Labs: X-ray (browse.html#xray, BRW-20 content blocking), widen a cut: once a thread's or a layer's Cut has cut its
// sites on this site, the row that says so also offers Cut everywhere, which cuts the same sites on every site with a
// second press (xrayCuts.ts `setEverywhereFromHere`). Its Undo puts them back to this site only, and the next Undo lifts
// them here too, one press at a time. Pure: which sites each Undo would touch and what the words say; nothing is cut
// until the person presses, and nothing reaches the Agent.
import { trackersDone, trackersDoneEverywhere } from "./xrayTrackers";

/** The latest press in a thread's or a layer's row: its sites, and whether it cut them on every site. */
export interface CutStep {
  sites: string[];
  everywhere: boolean;
}

/** The sites that press cut and that still hold as it left them: cut here for a press here, cut on every site (and
 *  liftable from this tab) for a press everywhere. A site since uncut, moved or let through is left alone. */
export function stepUndoable(step: CutStep | null, here: readonly string[], everywhere: readonly string[] = []): string[] {
  if (!step) return [];
  const now = step.everywhere ? everywhere : here;
  return step.sites.filter((s) => now.includes(s));
}

const join = (s: readonly string[]) => (s.length <= 1 ? s.join("") : `${s.slice(0, -1).join(", ")} and ${s[s.length - 1]}`);
const them = (n: number) => (n === 1 ? "it" : "them");

/** The row's line: "Cut 2 sites on news.test. Reload to see this page without them.", or on every site. */
export function stepLine(step: CutStep, n: number, page: string, isPrivate: boolean): string {
  return step.everywhere ? trackersDoneEverywhere(n, isPrivate) : trackersDone(n, page);
}

/** The second press's button. */
export const WIDEN_BUTTON = "Cut everywhere";

/** What the second press will do: "Cut doubleclick.net and google-analytics.com on every site, not just news.test.
 *  Pages the same company runs still load them." In a private tab it holds in private tabs only, until the Browser closes. */
export function widenTitle(sites: readonly string[], page: string, isPrivate: boolean): string {
  const where = isPrivate ? "on every site in private tabs, until the Browser closes" : `on every site, not just ${page}`;
  return `Cut ${join(sites)} ${where}. Pages the same company runs still load ${them(sites.length)}.`;
}

/** What Undo will do: lift a cut here, or take an every-site cut back to this site only. */
export function stepUndoTitle(step: CutStep, sites: readonly string[], page: string): string {
  const what = sites.length === 1 ? sites[0] : "them";
  return step.everywhere
    ? `Let every other site load from ${what} again, and keep ${them(sites.length)} cut on ${page}`
    : `Let pages of ${page} load from ${what} again`;
}
