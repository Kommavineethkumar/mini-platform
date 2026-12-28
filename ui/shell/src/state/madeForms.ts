// The request forms of the apps made in Builder that a workspace shares (madeFormsModel.ts), read and written as the person: the Portal
// holds every room of an app to what each teammate may do in it, so a form is seen by who can see the app's records and an answer gets in
// only where the person may add one. Nobody needs the app itself: its forms are found by Mini's own list (`core`/`forms`), which holds
// ids and no name, and what a table keeps comes with the form.
import type { CollabScope } from "@mini/types";
import type { CoreEntry, CoreOp } from "@mini/types/coreRoom";
import { commentsRoom, linksRoom, recordsRoom } from "@mini/types/recordLinks";
import { recordTimes } from "@mini/types/recordTimes";
import { FORM_CHANGED, FORM_FAILED, FORM_GONE, FORM_NOT_SENT, MAX_FORMS, formOrder, newFormId, type Answers } from "@mini/types/requestForm";
import { appLine, recordName } from "@mini/sdk/madeRecords";
import { atLeast, isLevel, type TeamLevel } from "@mini/sdk/team-roles";
import { HostError, req } from "../api/client";
import { readSharing } from "./appRecordsModel";
import { parseCoreDoc, readCoreRoom, readTeamRoom, roomClosed, teamRoomPath, writeCoreRoom, writeTeamRoom } from "./coreRooms";
import {
  answerFields, formsRoom, isMadeApp, keptTable, madeFormOf, madeFormProblem, madeRequest, myRequests, outOfDate, placed, readKeptTables, readMadeForms, readPlaced, requestId, requestsRoom, sameMadeForm, standing, withTable,
  type FormDraft, type MadeForm, type MadeFormEntry, type MadeRequest, type Standing,
} from "./madeFormsModel";
import { asNow, freshRecord, sayOn, sharedTables, type SharedTable } from "./madeRecords";
import { follow } from "./madeFormsTold";
import { randomWord } from "./starterValues";
import { appById } from "./store";

const session = `forms-${randomWord(12)}`;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const AWAY = "Mini could not reach your team. Try again.";
/** This many apps of one workspace are looked at. */
const APPS = 60, AT_ONCE = 6;

/** Something this person asked for, and how it stands. */
export interface MyRequest { app: string; appName: string; key: string; request: MadeRequest; /** What its app keeps, where a form or the app itself still says it. */ table?: SharedTable; now?: Standing }
export interface AppForms {
  app: string; name: string; key: string;
  /** On this computer, so its records can be opened in it. */
  here: boolean;
  forms: MadeForm[];
  /** The tables a form can be made for: only known with the app here. */
  tables: SharedTable[];
  /** How far this person goes with the app's records. Missing: nobody has said, or this Portal knows no levels. */
  can?: TeamLevel;
}
/** Whether they may send an answer, or make a form. The Portal holds everybody to it; this says so before anything is written. */
export const mayAdd = (a: Pick<AppForms, "can"> | undefined): boolean => !a?.can || atLeast(a.can, "add");
/** Somebody who may add changes what they wrote themselves. */
export const mayChange = (a: Pick<AppForms, "can">, f: MadeForm, me: string | undefined): boolean => !a.can || atLeast(a.can, "edit") || (a.can === "add" && f.by.id === me);
export interface FormsHere { apps: AppForms[]; /** Every app that was read, also one that shows nothing now. */ heard: string[]; mine: MyRequest[]; /** Some of it could not be read. */ missed: boolean }

export const some = async <T, R>(all: readonly T[], each: (x: T) => Promise<R>): Promise<R[]> => {
  const out: R[] = [];
  for (let i = 0; i < all.length; i += AT_ONCE) out.push(...(await Promise.all(all.slice(i, i + AT_ONCE).map(each))));
  return out;
};
/** Null for a room this person may not see: they are told nothing of it. Any other error is one. */
const seen = (scope: CollabScope, app: string, room: string): Promise<CoreEntry[] | null> => readTeamRoom(scope, app, room).catch((e) => { if (roomClosed(e)) return null; throw e; });

/** Whether an app shares its records now, and how far this person goes with them. Null when they may not see it. */
export async function sharingOf(scope: CollabScope, app: string, key: string): Promise<{ on: boolean; can?: TeamLevel } | null> {
  const path = teamRoomPath(scope, app, `${key}.sharing`);
  if (!path) return null;
  try {
    const raw = await req<{ made?: { can?: unknown } } | null>("GET", path), made = raw?.made;
    return { on: readSharing(parseCoreDoc(raw).entries).on, ...(made ? { can: isLevel(made.can) ? made.can : "view" as const } : {}) };
  } catch (e) { if (roomClosed(e)) return null; throw e; }
}

/** The apps made in Builder that are here and share their records, with what they keep. */
async function appsHere(): Promise<Map<string, SharedTable[]>> {
  const out = new Map<string, SharedTable[]>();
  for (const t of await sharedTables()) if (isMadeApp(t.appId) && appById.peek().get(t.appId)?.enabled) out.set(t.appId, [...(out.get(t.appId) ?? []), t]);
  return out;
}

/** Every form of a workspace that this person can see, and what they asked for. Throws while the team cannot be reached. */
export async function formsIn(scope: CollabScope): Promise<FormsHere> {
  const [list, here] = await Promise.all([readCoreRoom(scope, "forms"), appsHere()]), places = new Map(readPlaced(list?.entries ?? []).slice(0, APPS).map((p) => [p.app, p.key]));
  for (const [app, [t]] of here) if (t) places.set(app, t.team);
  let missed = false;
  const read = await some([...places], async ([app, key]) => {
    try {
      const [forms, asked, sharing] = await Promise.all([seen(scope, app, formsRoom(key)), scope.self ? seen(scope, app, requestsRoom(key)) : [], sharingOf(scope, app, key)]);
      // Turned off again: its records are each person's own now, so an answer would reach nobody.
      if (!forms || !sharing?.on) return null;
      const tables = here.get(app) ?? [], mine = asked && scope.self ? myRequests(asked, scope.self.id) : [];
      const all = readMadeForms(forms, app, key).map((f) => withTable(f, tables)), kept = readKeptTables(forms, app, key), name = appById.peek().get(app)?.manifest.name ?? all[0]?.into.app ?? kept[0]?.app ?? "";
      return { app, key, name, here: here.has(app), forms: all, tables, kept, mine, ...(sharing.can ? { can: sharing.can } : {}) };
    } catch { missed = true; return null; }
  });
  const apps = read.filter((a) => a !== null), asked = await some(apps.filter((a) => a.mine.length), async (a) => {
    try { return await standings(scope, a, a.mine.slice(0, 40)); } catch { missed = true; return a.mine.map((request): MyRequest => ({ app: a.app, appName: a.name, key: a.key, request })); }
  });
  return {
    apps: apps.filter((a) => a.forms.length || a.tables.length).map(({ mine: _, kept: __, ...a }) => a).sort((a, b) => a.name.localeCompare(b.name)), heard: [...places.keys()],
    mine: asked.flat().sort((a, b) => Number(!!a.now?.done) - Number(!!b.now?.done) || b.request.at - a.request.at), missed,
  };
}
type Told = Pick<AppForms, "app" | "name" | "key" | "tables" | "forms"> & { kept: readonly SharedTable[] };
/** What a table keeps, by its app when that is here and otherwise by a form that fills it, or by what a removed one left. */
const tableOf = (a: Told, table: string): SharedTable | undefined => [...a.tables, ...a.forms.map((f) => f.into), ...a.kept].find((t) => t.table === table);
async function standings(scope: CollabScope, a: Told, mine: readonly MadeRequest[]): Promise<MyRequest[]> {
  const links = new Map(((await seen(scope, a.app, linksRoom(a.key))) ?? []).map((e) => [e.id, e.value])), rows = new Map<string, ReadonlyMap<string, CoreEntry>>();
  for (const table of new Set(mine.map((r) => r.table))) rows.set(table, new Map(((await seen(scope, a.app, recordsRoom(a.key, table))) ?? []).map((e) => [e.id, e])));
  return mine.map((request) => {
    const table = tableOf(a, request.table), e = rows.get(request.table)?.get(request.record), at = { app: a.app, appName: a.name, key: a.key, request };
    return table ? { ...at, table, now: standing(table, valueIn(table, e), (id) => links.get(id), { table: request.table, id: request.record }) } : at;
  });
}
const valueIn = (t: SharedTable, e: CoreEntry | undefined): Record<string, unknown> | null => { const v = e && asNow(t, e).value; return isObj(v) ? v : null; };

/** One thing this person asked for, with what was written in it and said on it. */
export interface RequestSeen { now: Standing; value: Record<string, unknown> | null; said: { id: string; by: string; mine: boolean; text: string; at: number }[]; /** The names of the records its links name. */ names: ReadonlyMap<string, string> }
export async function requestSeen(scope: CollabScope, m: MyRequest, form?: MadeForm): Promise<RequestSeen> {
  const { table, request: r } = m;
  if (!table) throw new Error(FORM_GONE);
  const [rows, links, talk] = await Promise.all([recordsRoom(m.key, r.table), linksRoom(m.key), commentsRoom(m.key)].map((room) => seen(scope, m.app, room)));
  const value = valueIn(table, rows?.find((e) => e.id === r.record)), link = new Map((links ?? []).map((e) => [e.id, e.value])), names = new Map<string, string>();
  for (const a of form?.asks ?? []) if (a.from && typeof value?.[a.id] === "string" && value[a.id]) names.set(a.id, (await picksFrom(scope, form as MadeForm, a.id)).find((p) => p.id === value[a.id])?.name ?? "");
  const said = (talk ?? []).flatMap((e) => (isObj(e.value) && e.value.t === r.table && e.value.r === r.record && typeof e.value.text === "string" && e.value.text.trim()
    ? [{ id: e.id, by: appLine(e.value.by, 80) || "A teammate", mine: e.by === scope.self?.id, text: e.value.text.slice(0, 5_000), at: e.at }] : [])).sort((a, b) => a.at - b.at).slice(-50);
  return { now: standing(table, value, (id) => link.get(id), { table: r.table, id: r.record }), value, said, names };
}
/** Write to whoever takes care of it. Null when it is there, or why not. */
export async function sayOnRequest(scope: CollabScope, m: MyRequest, text: string): Promise<string | null> {
  if (!m.table) return FORM_GONE;
  try { return await sayOn(scope, m.table, { table: m.request.table, id: m.request.record }, text); } catch (e) { return roomClosed(e) ? "You can look at this and not add to it." : AWAY; }
}

/** What a question that picks a record can be answered with, by name. */
export async function picksFrom(scope: CollabScope, form: MadeForm, ask: string): Promise<{ id: string; name: string }[]> {
  const from = form.asks.find((a) => a.id === ask)?.from, { appId, team } = form.into;
  if (!from) return [];
  const t = { title: from.title, one: from.one } as SharedTable;
  return ((await seen(scope, appId, recordsRoom(team, from.table))) ?? []).filter((e) => isObj(e.value)).map((e) => ({ id: e.id, name: recordName(t, e.value) })).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}

/** Only the first write counts: what is written along with it may be somebody else's already. */
const barred = (r: { rejected: { i: number; code: string }[] } | null): boolean => !!r?.rejected.some((x) => x.i === 0 && x.code === "not_yours");
const full = (e: unknown): boolean => e instanceof HostError && isObj(e.detail) && e.detail.code === "collab_too_large";

export type Sent = { ok: true; request: MyRequest; /** It is there, but not among this person's requests. */ loose?: true } | { ok: false; why: string; /** The form as it is now, when it is another one than was filled in; null when it is gone. */ now?: MadeForm | null };
/** Send what was filled in. `id` names the record, so that sending again after an answer that was lost adds no second one. */
export async function sendAnswers(scope: CollabScope, form: MadeForm, answers: Answers, id: string): Promise<Sent> {
  const { into } = form, me = scope.self;
  if (!me || !scope.capabilities.canWrite) return { ok: false, why: "You can look at this workspace and not add to it, so you cannot send a request here yet." };
  try {
    const now = readMadeForms((await seen(scope, into.appId, formsRoom(into.team))) ?? [], into.appId, into.team).find((f) => f.id === form.id);
    if (!now) return { ok: false, why: FORM_NOT_SENT, now: null };
    if (now.shut || now.at !== form.at) return { ok: false, why: now.shut ? "" : "This form was changed while it was open, so your request was not sent yet. Check your answers, then send it.", now: withTable(now, await tables()) };
    const at = Date.now(), set = answerFields(form, answers, me.name), title = String(set[into.title] ?? "");
    const r = await writeTeamRoom(scope, into.appId, recordsRoom(into.team, into.table), session, [{ op: "set", id, value: recordTimes().sent(id, freshRecord(into, set, me, at)), ifSeq: 0 }]);
    if (barred(r)) return { ok: false, why: `In ${into.app}, you can't add ${into.many}. Whoever manages the app says who can.` };
    if (!r?.applied[0] && !(await seen(scope, into.appId, recordsRoom(into.team, into.table)))?.some((e) => e.id === id && e.by === me.id)) return { ok: false, why: `${into.app} did not take it.` };
    const on = { table: into.table, id }, request = madeRequest(on, title, me.id, form, at);
    const mine: MyRequest = { app: into.appId, appName: into.app, key: into.team, request, table: into, now: standing(into, freshRecord(into, set, me, at), () => undefined, on) };
    follow(scope, mine);
    // It is with the team by now, whatever becomes of this: saying "not sent" would make somebody send it twice.
    const kept = await writeTeamRoom(scope, into.appId, requestsRoom(into.team), session, [{ op: "set", id: requestId(on), value: request }]).catch(() => null);
    return { ok: true, request: mine, ...(kept?.applied.length ? {} : { loose: true as const }) };
  } catch (e) {
    return { ok: false, why: roomClosed(e) ? `You can look at ${into.app} and not add to it.` : full(e) ? `There is no room for more ${into.many} in ${into.app}.` : AWAY };
  }
}
const tables = (): Promise<SharedTable[]> => sharedTables().catch(() => []);

export type Changed = { ok: true; form: MadeForm | null; /** Puts it back as it was. */ undo: () => Promise<boolean> } | { ok: false; why: string };
const no = (why: string): Changed => ({ ok: false, why });
/** One write of a form, over what it was: nobody's change is written over unseen. */
async function write(scope: CollabScope, app: string, key: string, op: CoreOp, was: MadeForm | null, also: CoreOp[] = []): Promise<Changed> {
  const room = formsRoom(key), name = was?.into.app ?? (op.op === "set" ? (op.value as MadeFormEntry).into.app : "this app");
  if (op.op === "set" && madeFormProblem(op.id, op.value, app, key)) return no(FORM_FAILED);
  try {
    const r = await writeTeamRoom(scope, app, room, session, [op, ...also]), seq = r?.applied.find((x) => x.i === 0)?.seq;
    if (barred(r)) return no(`In ${name}, you can't change this. Whoever manages the app says who can.`);
    if (seq === undefined) return no(r?.rejected.some((x) => x.i === 0) ? FORM_CHANGED : FORM_FAILED);
    const back: CoreOp = was ? { op: "set", id: op.id, value: entryOf(was), ifSeq: op.op === "del" ? 0 : seq } : { op: "del", id: op.id, ifSeq: seq };
    return { ok: true, form: op.op === "set" ? { ...(op.value as MadeFormEntry), id: op.id, seq } : null, undo: async () => { try { return !!(await writeTeamRoom(scope, app, room, session, [back]))?.applied.length; } catch { return false; } } };
  } catch (e) { return no(roomClosed(e) ? `You can look at ${name} and not change its forms.` : full(e) ? "There is no room for another form there." : FORM_FAILED); }
}
const entryOf = ({ id: _, seq: __, ...f }: MadeForm): MadeFormEntry => f;

/** Save a new form, or one that was changed. `was`: the form as it was opened. */
export async function saveForm(scope: CollabScope, a: AppForms, d: FormDraft, was?: MadeForm): Promise<Changed> {
  const t = a.tables.find((x) => x.table === d.table), me = scope.self;
  if (!t || !me) return no(FORM_FAILED);
  if (!was && a.forms.length >= MAX_FORMS) return no(`${a.name} has ${MAX_FORMS} forms, as many as Mini keeps. Remove one first.`);
  const value = madeFormOf(d, t, a.tables, { by: me, at: Date.now(), shut: !!was?.shut });
  if (was && sameMadeForm(was, value)) return { ok: true, form: was, undo: async () => true };
  // First where people without the app find it. An app in that list with no form shows nothing.
  try { await writeCoreRoom(scope, "forms", session, [{ op: "set", id: a.app, value: placed(a.app, a.key) }]); } catch (e) { return no(roomClosed(e) ? "You can look at this workspace and not add to it." : FORM_FAILED); }
  return write(scope, a.app, a.key, { op: "set", id: was?.id ?? newFormId(), value, ifSeq: was?.seq ?? 0 }, was ?? null);
}
export const shutForm = (scope: CollabScope, f: MadeForm, shut: boolean): Promise<Changed> => {
  const { shut: _, ...rest } = entryOf(f), by = scope.self;
  return write(scope, f.into.appId, f.into.team, { op: "set", id: f.id, value: { ...rest, ...(shut ? { shut: true } : {}), by: by ? { id: by.id, name: by.name } : f.by, at: Date.now() }, ifSeq: f.seq }, f);
};
export const dropForm = (scope: CollabScope, f: MadeForm): Promise<Changed> => write(scope, f.into.appId, f.into.team, { op: "del", id: f.id, ifSeq: f.seq }, f, [{ op: "set", ...keptTable(f.into) }]);
export { formOrder, outOfDate };
