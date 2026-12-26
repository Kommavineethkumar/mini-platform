// Pages across workspaces (labs.pagesacross; docs/design/pages-across-workspaces.md), the pure part: which rows may go to another
// workspace, and what Mini says about a move. The signals are pagesAcross.ts, the move itself frame/sidebar/moveAcross.ts.
import * as MINI from "@mini/types/appIds";
import { pageUrl } from "@mini/types/pageAddress";
import type { SbEntry } from "./sidebarModel";

const BROWSER_APP = MINI.browser; // not from labs.ts, which starts the store
/** As many as recently closed tabs hold, so Undo always brings every one back (apps/browser core/across.ts `ACROSS_MAX`). */
export const ACROSS_MAX = 20;
/** The Browser's worker actions, called with the other workspace's address. A Browser that lists none of them is too old for this. */
export const RECEIVE_ACTION = "browser.tabs.receive.v1";
export const RECEIVE_UNDO_ACTION = "browser.tabs.receive.undo.v1";

/** A tab the menu offers to move: a web page of the person's own. The Browser checks each one again. */
export const canGoAcross = (e: SbEntry): boolean =>
  e.kind === "tab" && e.appId === BROWSER_APP && !e.private && !e.redacted && !e.state?.agent && !e.snoozedUntil && !e.id.startsWith("closed:") && !!pageUrl(e.url);

export type StayWhy = "private" | "agent" | "snoozed" | "page" | "profile" | "policy";
export interface Stay { why: StayWhy; title: string; /** The project whose sign-ins it has. */ project?: string }

const tabs = (n: number) => (n === 1 ? "1 tab" : `${n} tabs`);
const cut = (s: string, n: number) => { const t = s.replace(/\s+/g, " ").trim(); return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t; };
const quote = (s: string) => `“${cut(s, 40) || "this tab"}”`;
/** A workspace's name in a sentence or on a button. */
export const placeWords = (name: string) => cut(name, 32) || "the other workspace";

/** The row that moves things: "Move to Work", or "Move 3 tabs to Work" for picked ones, or a list when there are several workspaces. */
export function moveLabel(o: { tabs?: number; group?: boolean; to?: string }): string {
  const what = o.group ? "Move group" : o.tabs && o.tabs > 1 ? `Move ${tabs(o.tabs)}` : "Move";
  return o.to !== undefined ? `${what} to ${placeWords(o.to)}` : `${what} to another workspace…`;
}

/** Why some stayed, one plain sentence a reason. `alone`: it was the only one asked for. */
function stayWords(stays: readonly Stay[], to: string, alone: boolean): string[] {
  const place = placeWords(to);
  const out: string[] = [];
  const of = (why: StayWhy) => stays.filter((s) => s.why === why);
  const policy = of("policy");
  if (policy.length) out.push("Your organisation keeps its pages in its own workspaces, so nothing was moved.");
  const byProject = new Map<string, Stay[]>();
  for (const s of of("profile")) byProject.set(s.project ?? "", [...(byProject.get(s.project ?? "") ?? []), s]);
  for (const [project, list] of byProject) {
    const one = list.length === 1;
    const who = one && list[0] ? `${quote(list[0].title)} stays here` : `${tabs(list.length)} stay here`;
    out.push(project
      ? `${who}. ${one ? "Its" : "Their"} sign-ins belong to the project ${cut(project, 40)}, and ${place} has no profile for it.`
      : `${who}. The project profile ${one ? "it was" : "they were"} opened in is gone, so Mini can't tell whose sign-ins ${one ? "it has" : "they have"}.`);
  }
  const other = stays.filter((s) => s.why !== "policy" && s.why !== "profile");
  if (other.length) {
    if (alone && other[0]) out.push(({ private: "Private tabs never leave their workspace.", agent: "This is the Agent's tab, so it stays here.", snoozed: "This tab is snoozed. Bring it back first, then move it.", page: "Open a page in this tab first, then move it." } as Record<StayWhy, string>)[other[0].why]);
    else out.push(`${tabs(other.length)} ${other.length === 1 ? "stays" : "stay"} here: only web pages of your own move.`);
  }
  return out;
}

/** What happened, truthfully: "Moved" only for what is there and no longer here. */
export function movedWords(o: { to: string; titles: readonly string[]; /** Added there. */ added: number; /** Closed here. */ closed: number; stays: readonly Stay[] }): string {
  const place = placeWords(o.to);
  const said: string[] = [];
  if (o.added) {
    const what = o.added === 1 && o.titles[0] ? quote(o.titles[0]) : tabs(o.added);
    if (o.closed >= o.added) said.push(`Moved ${what} to ${place}.`);
    else {
      const still = o.added - o.closed;
      said.push(`Added ${what} to ${place}.`);
      said.push(o.added === 1 ? "It is still open here too." : still === o.added ? "They are still open here too." : `${still} ${still === 1 ? "is" : "are"} still open here too.`);
    }
  }
  return [...said, ...stayWords(o.stays, o.to, !o.added && o.stays.length === 1)].join(" ");
}

export const tooManyWords = () => `Move up to ${ACROSS_MAX} tabs at a time, so that Undo can bring them all back.`;
export const notSureWords = (to: string, n: number) => `Mini couldn't confirm that ${placeWords(to)} has ${n === 1 ? "the tab" : "the tabs"}, so ${n === 1 ? "it stays" : "they stay"} open here.`;
export const undoFailedWords = (to: string) => `Mini couldn't take them back out of ${placeWords(to)}. They are still there.`;

/** What Undo did: `back` reopened here, `lost` taken out there but not reopened here, `kept` used there since. */
export function undoneWords(o: { to: string; back: number; lost: number; kept: number }): string {
  const place = placeWords(o.to);
  const said: string[] = [];
  if (o.back) said.push(`Brought back ${tabs(o.back)}.`);
  if (o.lost) said.push(`${tabs(o.lost)} could not be reopened here. Look in the Browser's history.`);
  if (o.kept) said.push(`${tabs(o.kept)} ${o.kept === 1 ? "stays" : "stay"} in ${place}, because you used ${o.kept === 1 ? "it" : "them"} there.`);
  return said.join(" ") || `Those tabs are not in ${place} any more.`;
}
