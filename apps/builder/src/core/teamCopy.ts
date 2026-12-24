// A teammate's app as the start of one of your own: its page as version 1, and none of theirs changes.
import { commit, withApp } from "./app/history";
import type { TeamApp, TeamPage } from "./teamApps";
import type { Draft } from "./types";

/** `carry`: the person carries on with the app in its maker's place (teamHand.ts), so this is no copy to suggest changes back from.
 *  `fresh` is the empty project that the store just made for it, under its name. */
export async function teamCopy(fresh: Draft, from: Pick<TeamApp, "name" | "key" | "number" | "version" | "by" | "mine" | "about" | "mark">, page: TeamPage, carry?: { records?: string }): Promise<Draft> {
  if (carry) {
    const app = await commit(undefined, { html: page.html, header: page.header, status: "done", ask: `Carry on with ${from.name}, which ${from.by} made.`, say: `This app is yours now, to make from here. Show to the team, under More, puts yours in the place of the one that ${from.by} showed.` });
    // The records that the team shares in it are found under the app's key: with the same one, this app opens them too.
    return withApp({ ...fresh, ...(carry.records ? { teamKey: carry.records } : {}), ...looks(from) }, app);
  }
  const app = await commit(undefined, { html: page.html, header: page.header, status: "done", ask: from.mine ? `Start from ${from.name}, as I showed it.` : `Start from ${from.name}, which ${from.by} showed.`, say: from.mine ? "This is your own copy. Change what you like." : `This is your own copy. Change what you like. Suggest to ${from.by}, under More, lets them try what you made and use it.` });
  return withApp({ ...fresh, ...(from.mine ? {} : { fromTeam: { app: from.key, number: from.number, version: from.version } }), ...looks(from) }, app);
}
const looks = (from: Pick<TeamApp, "about" | "mark">) => ({ ...(from.about ? { description: from.about } : {}), ...(from.mark ? { icon: { glyph: from.mark.glyph, colour: from.mark.colour } } : {}) });
