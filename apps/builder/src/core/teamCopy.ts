// A teammate's app as the start of one of your own: its page as version 1, and none of theirs changes.
import { commit, withApp } from "./app/history";
import type { TeamApp, TeamPage } from "./teamApps";
import type { Draft } from "./types";

/** `fresh` is the empty project that the store just made for it, under its name. */
export async function teamCopy(fresh: Draft, from: Pick<TeamApp, "name" | "key" | "number" | "version" | "by" | "mine" | "about" | "mark">, page: TeamPage): Promise<Draft> {
  const app = await commit(undefined, { html: page.html, header: page.header, status: "done", ask: from.mine ? `Start from ${from.name}, as I showed it.` : `Start from ${from.name}, which ${from.by} showed.`, say: from.mine ? "This is your own copy. Change what you like." : `This is your own copy. Change what you like. Suggest to ${from.by}, under More, lets them try what you made and use it.` });
  return withApp({ ...fresh, ...(from.mine ? {} : { fromTeam: { app: from.key, number: from.number, version: from.version } }), ...(from.about ? { description: from.about } : {}), ...(from.mark ? { icon: { glyph: from.mark.glyph, colour: from.mark.colour } } : {}) }, app);
}
