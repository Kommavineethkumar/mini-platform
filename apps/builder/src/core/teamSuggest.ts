// A version that a teammate suggests for an app (docs/design/builder-team-apps.md): they made their own copy of it, changed that and
// showed it as a suggestion. The maker tries it and may use it: then it is the next version in the app's own chat, and Undo goes back.
import { commit, withApp } from "./app/history";
import { asksSentence } from "./capabilities";
import { appCapabilities } from "./generate";
import { MAX_CHANGED, MAX_QUESTION, type TeamApp, type TeamPage } from "./teamApps";
import type { TeamBase } from "./teamBase";
import type { AppDraft, CapDraft, Draft } from "./types";

/** The app that this copy can be suggested for: one that a teammate shows, here and now. */
export function suggestTo(draft: Pick<Draft, "fromTeam">, list: readonly TeamApp[]): TeamApp | undefined {
  const from = draft.fromTeam?.app;
  return from ? list.find((a) => a.key === from && !a.mine) : undefined;
}

/** What the copy started from. Once the maker has used a version of it, the next one starts from there; not when they put it together
 *  with changes of their own, which the copy does not have. */
export const baseOf = (draft: Pick<Draft, "fromTeam">, shown?: Pick<TeamApp, "of" | "used">): TeamBase | undefined => {
  const base = shown?.of ?? draft.fromTeam;
  return base && shown?.used && !shown.used.both ? { app: base.app, number: shown.used.number, version: shown.used.version } : base;
};

/** What the person asked for after version `since`, as a first note to the others: theirs to change before anything is sent. A copy
 *  starts with version 1, so what comes after that is what they changed in it. */
export function whatChanged(app: AppDraft | undefined, since = 1, most = MAX_QUESTION): string {
  const asks = (app?.turns.slice(since, (app?.head ?? 0) + 1) ?? []).filter((t) => t.status === "done").map((t) => t.ask.replace(/\s+/g, " ").trim().replace(/[.!]+$/, "")).filter(Boolean);
  let note = "";
  // Whole asks only, the newest of them when there are more than fit.
  for (const ask of asks.reverse()) {
    const next = note ? `${ask}; ${note}` : ask;
    if (next.length > most) break;
    note = next;
  }
  return note;
}

/** The same for the team, about what is new since the version that they have. */
export const newSince = (app: AppDraft | undefined, shown: number): string => whatChanged(app, shown, MAX_CHANGED);

const draftOfPage = (page: TeamPage): AppDraft => ({ html: page.html, header: page.header, turns: [], head: -1, snapshots: {} });

/** What a suggested version asks a person's Mini for that the app does not yet, in words; "" when nothing. */
export function asksMore(suggested: TeamPage, now: TeamPage): string {
  const had = new Map(appCapabilities(draftOfPage(now)).map((c) => [c.id, c]));
  const more = appCapabilities(draftOfPage(suggested)).flatMap((c): CapDraft[] => {
    const before = had.get(c.id);
    if (!before) return [c];
    const hosts = (c.hosts ?? []).filter((h) => !before.hosts?.includes(h));
    return hosts.length ? [{ ...c, hosts }] : [];
  });
  return asksSentence(more);
}

/** The maker's app with the suggested version as its next one, or with `page` that has both's changes (core/teamMerge.ts). Its name, icon
 *  and what it says it is stay the maker's. */
export async function withSuggested(draft: Draft, from: Pick<TeamApp, "by" | "question">, page: TeamPage, both = false): Promise<Draft> {
  if (!draft.app) throw new Error("There is no app to put this version in.");
  const { name, description, icon, drawn } = draft.app.header, { drawn: _theirs, ...header } = page.header;
  const app = await commit(draft.app, {
    html: page.html, header: { ...header, name, description, icon, ...(drawn ? { drawn } : {}) }, status: "done",
    ask: both ? `Add what ${from.by} changed to my version.` : `Use the version that ${from.by} suggested.`, say: `${from.question ? `${from.by} says: ${from.question}\n\n` : ""}${both ? "What you changed is still in it. " : ""}Undo brings back the version you had.`,
  });
  return withApp(draft, app);
}
