// Where something can be added from anywhere in Mini (docs/design/builder-app-surfaces.md, "Adding from anywhere"): the lists of the apps
// made in Builder that this person may add to in the workspace in front. A list is the workspace's while its app shares it there, and
// the person's own otherwise; one they may not add to is no place at all. Pure: addPlaces.ts reads and writes.
import type { CollabScope } from "@mini/types";
import { oneLine } from "@mini/types/oneLine";
import { YES, type Answers } from "@mini/types/requestForm";
import { upper, type MadeTable } from "@mini/sdk/madeRecords";
import { ruleWords, startsWith } from "./madeFits";
import { answerFields, askable, blankMadeForm, isMadeApp, madeFormOf, newAskFor, noFormFor, type MadeForm } from "./madeFormsModel";
import type { SharedTable } from "./madeRecords";

/** What is asked for. `home`: whose list it is. `all`: the app's other lists, which a link picks from. */
export interface AddPlace { home: "team" | "own"; table: SharedTable; all: readonly SharedTable[] }
/** How an app shares in the workspace in front, for this person. `null`: it is closed to them. Not in the map: it could not be read. */
export type Sharing = { on: boolean; may: boolean } | null;
/** `missed`: an app could not be read. `kept`: the lists that are there and not this person's to add to, by `placeKey`. */
export interface AddPlaces { places: AddPlace[]; missed: boolean; kept: ReadonlySet<string> }

export const placeKey = (app: string, table: string): string => `${app} ${table}`;
export const keyOf = (p: Pick<AddPlace, "table">): string => placeKey(p.table.appId, p.table.table);
export const findPlace = (places: readonly AddPlace[], app: string, table: string): AddPlace | undefined => places.find((p) => p.table.appId === app && p.table.table === table);

/** An app's own command that adds to one list, by its row in the launcher. The app was packaged for everyone and cannot know who may add there. */
const ADD_ROW = /(?:^|:)launch:([^/]+)\/add-(.+)$/;
export const isAddRow = (row: string): boolean => ADD_ROW.test(row);
export const rowKept = (kept: ReadonlySet<string>, row: string): boolean => { const m = kept.size ? ADD_ROW.exec(row) : null; return !!m && kept.has(placeKey(m[1] ?? "", m[2] ?? "")); };

/** A field that only the app's own page can fill is not asked for here. */
const formable = (t: MadeTable, team: string): SharedTable => ({ ...t, team, fields: t.fields.filter((f) => !f.fixed) });
const OWN = "own";

/** `personal`: the workspace in front is the person's own, where nothing is shared. */
export function placesOf(tables: readonly MadeTable[], sharing: ReadonlyMap<string, Sharing>, scope: CollabScope | null, personal = !scope): AddPlaces {
  const places: AddPlace[] = [], kept = new Set<string>(), made = tables.filter((t) => isMadeApp(t.appId));
  let missed = false;
  for (const t of made) {
    const said = t.team && !personal ? sharing.get(t.appId) : ({ on: false, may: true } as const);
    if (said === undefined) { missed = true; continue; }
    if (said === null) continue;
    const mayTeam = !!scope?.capabilities.canWrite && !!scope.self && said.may;
    if (said.on && !mayTeam) { kept.add(placeKey(t.appId, t.table)); continue; }
    const team = said.on && t.team ? t.team : OWN, all = made.filter((x) => x.appId === t.appId).map((x) => formable(x, team));
    const table = all.find((x) => x.table === t.table);
    if (table && !noFormFor(table, all)) places.push({ home: said.on ? "team" : "own", table, all });
  }
  return { places: places.sort((a, b) => a.table.app.localeCompare(b.table.app)), missed, kept };
}
/** Whether this form can fill a list at all. */
export const fillable = (t: MadeTable, tables: readonly MadeTable[]): boolean => !noFormFor(formable(t, OWN), tables.filter((x) => x.appId === t.appId).map((x) => formable(x, OWN)));
/** Whether there may be a place, before anything is asked of the workspace. */
export const mayHavePlaces = (tables: readonly MadeTable[], scope: CollabScope | null, personal = !scope): boolean =>
  tables.some((t) => isMadeApp(t.appId) && (!t.team || personal || !!(scope?.capabilities.canWrite && scope.self)) && fillable(t, tables));

/** "In Equipment, shared with Studio". Said wherever a place is offered, so nobody has to guess who will see it. */
export const whereLine = (p: AddPlace, workspace: string | undefined): string => `In ${p.table.app}, ${p.home === "team" ? `shared with ${oneLine(workspace ?? "", 60) || "your workspace"}` : "only you see it"}`;

/** "Rating, 1 to 5". */
const asLabel = (t: MadeTable, id: string, or: string): string => { const f = t.fields.find((x) => x.name === id), rule = f && ruleWords(f, t.fields); return `${upper(f?.words || or)}${rule ? `, ${rule}` : ""}`; };
/** The questions for one record: what a record is first, and with `all` every field that can be filled here. */
export function addForm(p: AddPlace, all: boolean): { form: MadeForm; more: boolean } {
  const { table: t } = p, draft = blankMadeForm(t, p.all), every = askable(t, p.all);
  const asks = (all ? every.flatMap((f) => newAskFor(t, f.name) ?? []) : draft.asks).map((a) => ({ ...a, label: asLabel(t, a.id, a.label) }));
  const form = madeFormOf({ ...draft, asks }, t, p.all, { by: { id: "", name: "" }, at: 0 });
  return { form: { ...form, id: "add", seq: 0 }, more: draft.asks.length < every.length };
}
/** What the app's own add action takes for these answers: a field with nothing in it is left out. `who`: whoever adds it. */
export const addInput = (form: MadeForm, answers: Answers, who: string): Record<string, unknown> => Object.fromEntries(Object.entries(answerFields(form, answers, who)).filter(([, v]) => v !== ""));
/** The answers a form begins with: the name that was typed, what the app starts a record with, and for a choice nobody has to make the
 *  first one, which the app gives a new record too. */
export const begun = (p: AddPlace, name: string | undefined, now: Date): Answers => ({
  ...Object.fromEntries(p.table.fields.flatMap((f) => (f.type === "choice" && f.options?.[0] && f.name !== p.table.title && !p.table.required?.includes(f.name) ? [[f.name, f.options[0]]] : []))),
  ...startsWith(p.table.fields, now),
  ...(name?.trim() ? { [p.table.title]: oneLine(name, 500) } : {}),
});
/** What a record starts with in the fields that were not asked for: the app's own form fills them in too. */
export const unasked = (p: AddPlace, form: MadeForm, now: Date): Record<string, unknown> => {
  const left = p.table.fields.filter((f) => !form.asks.some((a) => a.id === f.name)), got = startsWith(left, now);
  return Object.fromEntries(left.flatMap((f) => { const v = got[f.name]; return v === undefined ? [] : [[f.name, f.type === "number" ? Number(v) : f.type === "yesno" ? v === YES : v]]; }));
};
