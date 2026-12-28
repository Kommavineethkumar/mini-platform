// A version that a teammate suggests for an app (docs/design/builder-team-apps.md): they made their own copy of it, changed that and
// showed it as a suggestion. The maker tries it and may use it: then it is the next version in the app's own chat, and Undo goes back.
import { commit, MAX_TURNS, withApp } from "./app/history";
import { asksSentence } from "./capabilities";
import { appCapabilities } from "./generate";
import { MAX_CHANGED, MAX_QUESTION, type TeamApp, type TeamPage } from "./teamApps";
import { MAX_BEFORE, type TeamBase, type TeamOrigin } from "./teamBase";
import { askLineOf, turnsAfter } from "./teamTodo";
import type { AppDraft, CapDraft, Draft } from "./types";

/** The app that this copy can be suggested for: one that a teammate shows, here and now. */
export function suggestTo(draft: Pick<Draft, "fromTeam">, list: readonly TeamApp[]): TeamApp | undefined {
  const from = draft.fromTeam?.app;
  return from ? list.find((a) => a.key === from && !a.mine) : undefined;
}

/** What the copy as it is now has from the maker: Undo can have gone back to before a version that it took in. */
function originOf(draft: Pick<Draft, "fromTeam" | "app">): TeamOrigin | undefined {
  let from = draft.fromTeam;
  while (from?.at && from.before && !has(draft.app, from.at)) from = from.before;
  return from;
}
const has = (app: AppDraft | undefined, version: string) => Boolean(app?.turns.slice(0, app.head + 1).some((t) => t.sha === version));

/** The version of the maker's app that a copy has everything of: what it started from, or a later one that it took in. Once the maker has
 *  used a version of the copy as it was, that is such a version too; not when they put it together with changes of their own. `shown` is
 *  what the copy's own suggestion says, and counts while the copy still has the version that was suggested. */
export function baseOf(draft: Pick<Draft, "fromTeam" | "app">, shown?: Pick<TeamApp, "of" | "used" | "version">): TeamBase | undefined {
  const of = shown && has(draft.app, shown.version) ? shown.of : undefined;
  const used = of && shown?.used && !shown.used.both ? { app: of.app, number: shown.used.number, version: shown.used.version } : undefined;
  const last = [originOf(draft), of, used].reduce((a, b) => (a && (!b || b.number <= a.number) ? a : b), undefined);
  return last && { app: last.app, number: last.number, version: last.version };
}
/** The maker used what this copy suggested, and the team still has the version from before that. Taking that one in would take the person's
 *  own changes out of the copy again. */
export function aheadOf(draft: Pick<Draft, "fromTeam" | "app">, origin: Pick<TeamApp, "version" | "at">, shown?: Pick<TeamApp, "of" | "used" | "version">): boolean {
  const base = baseOf(draft, shown), used = shown?.used;
  return Boolean(base && used && !used.both && base.version === used.version && base.version !== origin.version && origin.at <= used.at);
}
/** The maker used a suggested version and went back to before it since: it is not in the app any more. */
export function takenOut(app: AppDraft | undefined, used: NonNullable<TeamApp["used"]>): boolean {
  // Of a very long history only the newest is kept: what is not in it may still be in the app.
  if (!app || app.turns.length >= MAX_TURNS) return false;
  const kept = app.turns.slice(0, app.head + 1);
  // Put together with the maker's own changes it is a page of its own, known by what the chat says there.
  return used.both ? !kept.some((t) => /^Add what .+ changed to my version\.$/.test(t.ask)) : !kept.some((t) => t.sha === used.version);
}
/** The maker's page of a version that the copy took in, where the copy still has it. */
export const keptPage = (draft: Pick<Draft, "fromTeam">, version: string): string | undefined => (draft.fromTeam?.version === version ? draft.fromTeam.page : undefined);

/** What a copy's chat says where a newer version of the maker's app was taken in. That is not a change of the person's own. */
const TAKEN = /^(?:(?:Use|Add what is new in) version \d+ from |Bring in what .+ added\.$)/;

const NOTES: [RegExp, string][] = [[/^Change (“.+”) to (“.+”)$/, "$1 is now $2"], [/^Add what (.+) changed to my version$/, "What $1 changed"], [/^Use the version that (.+) suggested$/, "The version that $1 suggested"]];
/** An ask that Builder worded itself, as others read it: what is in the app now. The person's own words stay as they are. */
const noteOf = (ask: string): string => NOTES.reduce((s, [from, to]) => s.replace(from, to), ask);

/** What the person asked for after version `since`, as a first note to the others: theirs to change before anything is sent. A copy
 *  starts with version 1, so what comes after that is what they changed in it. */
export function whatChanged(app: AppDraft | undefined, since = 1, most = MAX_QUESTION): string {
  const after = app?.turns.slice(since, app.head + 1) ?? [], whole = after.map((t) => TAKEN.test(t.ask) && t.ask.startsWith("Use")).lastIndexOf(true);
  const asks = after.slice(whole + 1).filter((t) => t.status === "done" && !TAKEN.test(t.ask)).map((t) => noteOf(askLineOf(t.ask))).filter(Boolean);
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
export const newSince = (app: AppDraft | undefined, shown: { number: number; version: string }): string => whatChanged(app, turnsAfter(app, shown), MAX_CHANGED);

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

/** The app with `page` as its next version. Its name, icon and what it says it is stay as they are. */
export async function withPage(draft: Draft, page: TeamPage, ask: string, say: string): Promise<Draft> {
  if (!draft.app) throw new Error("There is no app to put this version in.");
  const { name, description, icon, drawn } = draft.app.header, { drawn: _theirs, ...header } = page.header;
  return withApp(draft, await commit(draft.app, { html: page.html, header: { ...header, name, description, icon, ...(drawn ? { drawn } : {}) }, status: "done", ask, say }));
}
const UNDO = "Undo brings back the version you had.";

/** The maker's app with the suggested version as its next one, or with `page` that has both's changes (core/teamMerge.ts). */
export const withSuggested = (draft: Draft, from: Pick<TeamApp, "by" | "question">, page: TeamPage, both = false): Promise<Draft> =>
  withPage(draft, page, both ? `Add what ${from.by} changed to my version.` : `Use the version that ${from.by} suggested.`,
    `${from.question ? `${from.by} says: ${from.question}\n\n` : ""}${both ? "What you changed is still in it. " : ""}${UNDO}`);

/** A copy with the maker's newer version as its next one, or with `page` that has both's changes. `theirs` is the maker's own page. */
export async function withNewer(draft: Draft, from: Pick<TeamApp, "key" | "by" | "number" | "version" | "changed">, theirs: TeamPage, page: TeamPage, both = false): Promise<Draft> {
  const next = await withPage(draft, page, `${both ? "Add what is new in" : "Use"} version ${from.number} from ${from.by}.`, `${from.changed ? `${from.by} says: ${from.changed}\n\n` : ""}${both ? "What you changed is still in it. " : ""}${UNDO}`);
  const at = next.app?.turns.at(-1)?.sha, had = originOf(draft);
  return { ...next, fromTeam: { app: from.key, number: from.number, version: from.version, page: theirs.html, ...(at ? { at } : {}), ...(had ? { before: light(had) } : {}) } };
}
/** Without the pages, which are large: only the newest is kept beside the copy's own versions. */
const light = ({ page: _page, before, ...from }: TeamOrigin, deep = MAX_BEFORE - 1): TeamOrigin => ({ ...from, ...(before && deep > 0 ? { before: light(before, deep - 1) } : {}) });
