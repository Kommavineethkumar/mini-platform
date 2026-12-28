// A teammate's app as the start of one of your own: its page as version 1, and none of theirs changes.
import { markOf, sameMark } from "./appIcon";
import { commit, withApp } from "./app/history";
import type { TeamApp, TeamPage } from "./teamApps";
import type { Draft } from "./types";

/** `carry`: the person carries on with the app in its maker's place (teamHand.ts), so this is no copy to suggest changes back from.
 *  `words`: what its chat says instead. `fresh` is the empty project that the store just made for it, under its name. */
export async function teamCopy(fresh: Draft, from: Pick<TeamApp, "name" | "key" | "number" | "version" | "by" | "mine" | "about" | "mark">, page: TeamPage, carry?: { records?: string }, words?: { ask: string; say: string }): Promise<Draft> {
  if (carry) {
    const app = await commit(undefined, { html: page.html, header: page.header, status: "done", ask: `Carry on with ${from.name}, which ${from.by} made.`, say: `This app is yours now, to make from here. Show to the team, under More, puts yours in the place of the one that ${from.by} showed.` });
    // The records that the team shares in it are found under the app's key: with the same one, this app opens them too.
    return looks(withApp({ ...fresh, ...(carry.records ? { teamKey: carry.records } : {}) }, app), from);
  }
  const app = await commit(undefined, { html: page.html, header: page.header, status: "done", ask: words ? words.ask : from.mine ? `Start from ${from.name}, as I showed it.` : `Start from ${from.name}, which ${from.by} showed.`, say: words ? words.say : from.mine ? "This is your own copy. Change what you like." : `This is your own copy. Change what you like. Suggest to ${from.by}, under More, lets them try what you made and use it.` });
  return looks(withApp({ ...fresh, ...(from.mine ? {} : { fromTeam: { app: from.key, number: from.number, version: from.version } }) }, app), from);
}
/** Its line and its icon, as the maker has them. Only what the page does not say itself is set on the copy: a symbol or a colour that is
 *  set stays as it is, and the icon of a copy would keep the maker's colour when the person gives the app another. */
function looks(copy: Draft, from: Pick<TeamApp, "about" | "mark">): Draft {
  const d = from.about ? { ...copy, description: from.about } : copy, own = markOf(d), mark = from.mark;
  if (!mark || sameMark(own, mark)) return d;
  const redrawn = JSON.stringify(own.drawn) !== JSON.stringify(mark.drawn);
  return { ...d, icon: { ...(redrawn || own.glyph !== mark.glyph ? { glyph: mark.glyph } : {}), ...(own.colour !== mark.colour ? { colour: mark.colour } : {}) } };
}
