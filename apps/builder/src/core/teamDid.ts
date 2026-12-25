// What a person did to one of the team's apps, for the team's "What changed" list (docs/design/collaboration-framework.md): a few words
// after their name, once it reached the team. Everyone there reads them, so they say what was done and never what was written.
import type { TeamApps } from "./teamApps";

export type TellDid = (key: string, words: string) => void;

/** The same team, telling what this person does. Looking, taking something back and tidying up are nobody's news. `gone`: an app
 *  is no longer shown to the team. */
export function tellingTeam(team: TeamApps, tell: TellDid, gone?: (key: string) => void): TeamApps {
  /** `words` are worked out before the change is made, and told after it. */
  const after = async (key: string, words: string | undefined, work: Promise<void>) => { await work; if (words) tell(key, words); };
  return {
    ...team,
    async show(app) {
      const key = team.keyOf(app.projectId), card = () => team.list().find((a) => a.key === key), had = card();
      await team.show(app);
      // Told apart by the page: a number can be given out again after Undo.
      const words = app.of ? "suggested a version" : app.other ? "asked which version people prefer" : !had ? "showed it to the team"
        : had.version !== card()?.version ? `showed version ${app.number}` : app.question && app.question !== had.question ? "asked the team about it" : undefined;
      if (words) tell(key, words);
    },
    async takeBack(key) { await team.takeBack(key); gone?.(key); },
    say: (app, text, part) => after(app.key, "commented", team.say(app, text, part)),
    sayWords: (app, w, part) => after(app.key, "suggested other words", team.sayWords(app, w, part)),
    reply: (app, to, text) => after(app.key, "answered a comment", team.reply(app, to, text)),
    // With a version, it is one of the comments that a new version answers, and showing that is told already.
    setDone: (id, done, number) => {
      const app = done && number === undefined ? team.list().find((a) => a.mine && team.comments(a.key).some((c) => c.id === id && !c.done)) : undefined;
      return after(app?.key ?? "", app && "dealt with a comment", team.setDone(id, done, number));
    },
    answer: (app, good) => after(app.key, good === null ? undefined : good ? `thinks version ${app.number} looks good` : `wants changes in version ${app.number}`, team.answer(app, good)),
    pick(app, version) {
      const card = team.list().find((a) => a.key === app.key), picked = version && [card, card?.other].find((v) => v?.version === version);
      return after(app.key, picked ? `prefers version ${picked.number}` : undefined, team.pick(app, version));
    },
    // Said of the app that has it now, which is the maker's own.
    setUsed(suggestion, number, both) {
      const of = team.list().find((a) => a.key === suggestion.key)?.of;
      return after(of?.app ?? "", of && "used a suggested version", team.setUsed(suggestion, number, both));
    },
    offerHand: (key, note, records) => after(key, "asked who can carry on with it", team.offerHand(key, note, records)),
    keepHand: (key) => { const next = team.hand(key)?.next; return after(key, next && !next.app ? "carries on with it after all" : undefined, team.keepHand(key)); },
    takeWork: (c) => after(c.app, "is doing what a comment asks for", team.takeWork(c)),
    takeHand: (key, projectId) => after(key, "carries on with it", team.takeHand(key, projectId)),
  };
}
