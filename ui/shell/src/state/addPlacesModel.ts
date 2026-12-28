// Where something can be added from anywhere in Mini (docs/design/builder-app-surfaces.md, "Adding from anywhere"): the lists of the apps
// made in Builder that this person may add to in the workspace in front. A list is the workspace's while its app shares it there, and
// the person's own otherwise; one they may not add to is no place at all. Pure: addPlaces.ts reads and writes.
import type { CollabScope } from "@mini/types";
import { oneLine } from "@mini/types/oneLine";
import { YES, type Answers } from "@mini/types/requestForm";
import { startsWith, type FieldSays } from "@mini/types/recordSays";
import { an, recordName, upper, type MadeField, type MadeTable } from "@mini/sdk/madeRecords";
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

const formable = (t: MadeTable, team: string): SharedTable => ({ ...t, team });
/** This form can fill it in: nothing a record needs is for the app's own page to choose. */
const fills = (t: SharedTable, all: readonly SharedTable[]): boolean => !noFormFor(t, all) && !t.fields.some((f) => f.fixed && (f.name === t.title || t.required?.includes(f.name)));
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
    if (table && fills(table, all)) places.push({ home: said.on ? "team" : "own", table, all });
  }
  return { places: places.sort((a, b) => a.table.app.localeCompare(b.table.app)), missed, kept };
}
/** Whether this form can fill a list at all. */
export const fillable = (t: MadeTable, tables: readonly MadeTable[]): boolean => fills(formable(t, OWN), tables.filter((x) => x.appId === t.appId).map((x) => formable(x, OWN)));
/** Whether there may be a place, before anything is asked of the workspace. */
export const mayHavePlaces = (tables: readonly MadeTable[], scope: CollabScope | null, personal = !scope): boolean =>
  tables.some((t) => isMadeApp(t.appId) && (!t.team || personal || !!(scope?.capabilities.canWrite && scope.self)) && fillable(t, tables));

/** "In Equipment, shared with Studio". Said wherever a place is offered, so nobody has to guess who will see it. */
export const whereLine = (p: AddPlace, workspace: string | undefined): string => `In ${p.table.app}, ${p.home === "team" ? `shared with ${oneLine(workspace ?? "", 60) || "your workspace"}` : "only you see it"}`;

/** What fits, beside a field's name: "1 to 5", "start or later". */
function fits(f: MadeField, checks: FieldSays["checks"], fields: readonly MadeField[]): string {
  const [low, high] = checks ?? [], day = f.type === "date" || f.type === "datetime";
  if (!low) return "";
  const than = ({ to }: typeof low) => ("number" in to ? to.number.toLocaleString("en-US", { maximumFractionDigits: 20 }) : "field" in to ? fields.find((x) => x.name === to.field)?.words ?? to.field : f.type === "date" ? "today" : "now");
  const one = ({ op, to }: typeof low) => { const w = than({ op, to }); return op === ">=" ? `${w} or ${day ? "later" : "more"}` : op === "<=" ? `${w} or ${day ? "earlier" : "less"}` : `${op === ">" ? (day ? "after" : "more than") : day ? "before" : "less than"} ${w}`; };
  const said = high ? (low.op === ">=" && high.op === "<=" ? `${than(low)} to ${than(high)}` : `${one(low)}, ${one(high)}`) : one(low);
  return low.length ? `${said} characters` : said;
}
/** "Rating, 1 to 5". */
const asLabel = (t: MadeTable, id: string, or: string): string => { const f = t.fields.find((x) => x.name === id), said = f && fits(f, t.says?.[id]?.checks, t.fields); return `${upper(f?.words || or)}${said ? `, ${said}` : ""}`; };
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
  ...Object.fromEntries(Object.entries(startsWith(p.table.says, p.table.fields, now)).flatMap(([f, v]) => (v === false ? [] : [[f, v === true ? YES : String(v)]]))),
  ...(name?.trim() ? { [p.table.title]: oneLine(name, 500) } : {}),
});
/** What was asked for and left empty stays empty, though the app starts a record with something there. */
export const emptied = (p: AddPlace, form: MadeForm, set: Readonly<Record<string, unknown>>): Record<string, unknown> =>
  Object.fromEntries(p.table.fields.flatMap((f) => (p.table.says?.[f.name]?.start !== undefined && !(f.name in set) && form.asks.some((a) => a.id === f.name) ? [[f.name, f.type === "number" ? null : ""]] : [])));

/** Why this cannot be added: another record has a value that no two may have. `there`: the records as they are kept. */
export function twinOf(t: MadeTable, set: Readonly<Record<string, unknown>>, there: readonly unknown[]): string | null {
  const as = (v: unknown): string => (typeof v === "string" || typeof v === "number" ? String(v).trim().toLowerCase() : "");
  for (const f of t.fields.filter((x) => x.unique)) {
    const mine = as(set[f.name]), twin = mine ? there.find((r) => typeof r === "object" && r !== null && as((r as Record<string, unknown>)[f.name]) === mine) : undefined;
    if (twin) return `There is already ${an(t.one)} with the ${f.words} “${String(set[f.name]).trim().slice(0, 60)}”${f.name === t.title ? "" : `: ${recordName(t, twin)}`}.`;
  }
  return null;
}
