// The records of apps made in Builder that a workspace shares, as Mini's window reads and changes them (docs/design/made-app-links.md).
// What a table keeps comes from the app's own declaration (sdk/js/src/madeRecords.ts), and a change is written as the person, into the
// room the app itself keeps the record in. It asks for nothing the person could not do in the app: a viewer gets the Portal's no.
import type { CollabScope, Context } from "@mini/types";
import type { CoreAnswer, CoreEntry } from "@mini/types/coreRoom";
import { commentsRoom, linkEntryOf, linkTo, linksRoom, recordKeyOf, recordOfKey, recordsRoom, type RecordAt } from "@mini/types/recordLinks";
import { repeatRules } from "@mini/types/recordRepeat";
import { ruleTools, type RuleValue } from "@mini/types/recordRules";
import { STEP_KEY, stepPlanOf, stepRules } from "@mini/types/recordSteps";
import { misfit, type Says, startsWith } from "@mini/types/recordSays";
import { recordTimes, type RecordTimes } from "@mini/types/recordTimes";
import type { RecordFields, RecordSet } from "@mini/types/sharedItem";
import { anyName, appLine, changesFor, type MadeAction, type MadeTable, madeTables, recordName, tableOf } from "@mini/sdk/madeRecords";
import { homeIn } from "@mini/sdk/joinedRecords";
import { everyoneSees, readRoles } from "@mini/sdk/team-roles";
import { api, HostError } from "../api/client";
import { scopeFor } from "./collabScope";
import { alongside, settled } from "./appRecordsModel";
import { readTeamRoom, roomClosed, writeTeamRoom } from "./coreRooms";
import { STARTER_APPS } from "./starterApps";
import { workspaceOf } from "./savedSets";
import { randomWord } from "./starterValues";
import { contexts, eventTaps } from "./store";

export type SharedTable = MadeTable & { team: string };
const session = `records-${randomWord(12)}`;
/** What a team's rule writes says so in the notice every Mini gets of it: seeing it, no rule starts (teamRulesRecords.ts). */
const BY_RULE = "team-rule-";
const ruleSession = `${BY_RULE}${randomWord(12)}`;
export const byRule = (session: unknown): boolean => typeof session === "string" && session.startsWith(BY_RULE);
/** What this window's rules wrote, for when it is read back without a word of who did it. */
const ruled = new Set<string>();
const wroteIt = (app: string, id: string, seq: number): void => { ruled.add(`${app} ${id} ${seq}`); if (ruled.size > 500) for (const k of ruled) { ruled.delete(k); break; } };
export const ruledHere = (app: string, id: string, seq: number): boolean => ruled.has(`${app} ${id} ${seq}`);
/** `rule`: a team's rule does it, not the person. */
export interface Doer { rule?: boolean }
/** `away`: Mini could not reach the team, so it may still be done later. */
export type RecordDone = RecordSet & { away?: true; /** Something has to be done first, before it can be finished. */ steps?: true };
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Without the fields that were of another kind before: only the app can tell what those hold. */
export const named = <T extends MadeTable>(t: T): T => (t.moved ? { ...t, fields: t.fields.filter((f) => f.name === t.title || t.moved?.[f.name]?.length !== 0) } : t);
/** An entry of a table with every field under the name it has now. */
export const asNow = (t: MadeTable, e: CoreEntry): CoreEntry => settled(e, { kind: t, ...(t.moved ? { moved: t.moved } : {}), ...(t.says ? { says: t.says } : {}) });
let known: Promise<SharedTable[]> | null = null;
/** Whether all may see an app's records, as last read (`everyoneMaySee`). */
const seen = new Map<string, { at: number; all: Promise<boolean> }>();
eventTaps.add((ev) => { if (ev.type === "apps.changed" || ev.type === "events.lagged") { known = null; seen.clear(); } });
/** Every table that an app here shares with its workspace. */
export function sharedTables(): Promise<SharedTable[]> {
  known ??= api.actions().then((list) => madeTables(list as unknown as MadeAction[]).filter((t): t is SharedTable => !!t.team).map(named));
  const mine = known;
  mine.catch(() => { if (known === mine) known = null; });
  return mine;
}
/** The table of a record, and which one of it; null for anything else that can be shared. */
export async function recordAt(app: string, key: string): Promise<{ table: SharedTable; on: RecordAt } | null> {
  const on = recordOfKey(key), table = on && tableOf(await sharedTables(), app, on.table);
  return on && table ? { table: table as SharedTable, on } : null;
}

/** Records are the whole workspace's, also for an app that is open in one of its projects. */
export const recordScope = (scope: CollabScope | null | undefined): CollabScope | null => (scope && scope.kind !== "personal" ? workspaceOf(scope) : null);
/** One record as it is now: under its own id, or as the one it was made one with, whose id it then has. `times` hears how its times were kept, so that they go back with the moment they are (sdk/types/recordTimes.ts). */
export async function readRecord(scope: CollabScope, table: SharedTable, id: string, times: RecordTimes = recordTimes()): Promise<(CoreEntry & { value: Record<string, unknown> }) | null> {
  const e = homeIn(await readTeamRoom(scope, table.appId, recordsRoom(table.team, table.table)), id), now = e && asNow(table, isObj(e.value) ? { ...e, value: times.here(e.id, e.value) } : e);
  return now && isObj(now.value) ? { ...now, value: now.value } : null;
}
/** Whether a record is there, itself or made one with another, which takes no app here: only where the team keeps it. */
export const isRecord = async (scope: CollabScope, at: Pick<SharedTable, "appId" | "team" | "table">, id: string): Promise<boolean> =>
  isObj(homeIn(await readTeamRoom(scope, at.appId, recordsRoom(at.team, at.table)), id)?.value);

/**
 * Whether everyone in the workspace may see an app's records, by what its team chose in "Who can do what". What Mini writes where they all
 * read, such as a task on the Board, says a record's name only then. No answer counts as no. Kept for a moment: many cards ask at once.
 */
export function everyoneMaySee(scope: CollabScope, t: SharedTable): Promise<boolean> {
  const key = JSON.stringify([scope.key, t.appId, t.team]), have = seen.get(key);
  if (have && Date.now() - have.at < 20_000) return have.all;
  const all = readTeamRoom(scope, t.appId, `${t.team}.sharing`).then((list) => everyoneSees(readRoles(Object.fromEntries(list.map((e) => [e.id, e])))), () => false);
  if (seen.size > 200) seen.clear();
  seen.set(key, { at: Date.now(), all });
  return all;
}
/** What a record is called where the whole workspace reads: its name, or "A request" while somebody there may not see it. */
export const nameForAll = async (scope: CollabScope, t: SharedTable, value: unknown): Promise<string> => ((await everyoneMaySee(scope, t)) ? recordName(t, value) : anyName(t));

const LOOK_ONLY = "You can look at this and not change it.";
/** The team chose who can do what with an app's records, and this is past what this person may. Asking again changes nothing. */
const barred = (r: CoreAnswer | null): boolean => !!r?.rejected.some((x) => x.code === "not_yours");
const same = (a: unknown, b: unknown): boolean => (a ?? null) === (b ?? null);
/** Each record this window changed, as it was before the last time: an Undo may put back what the app would refuse today. */
const before = new Map<string, Record<string, unknown>>();
const placeOf = (scope: CollabScope, app: string, table: string, id: string): string => JSON.stringify([scope.key, app, table, id]);
export function changed(scope: CollabScope, app: string, table: string, id: string, from: Record<string, unknown>): void {
  before.set(placeOf(scope, app, table, id), from);
  if (before.size > 200) for (const k of before.keys()) { before.delete(k); break; }
}
/** Why the app would not keep this change, in its own form's words, or null. */
export const refused = (scope: CollabScope, app: string, table: string, id: string, t: { says?: Says; fields: readonly { name: string; type: string; words: string }[] }, to: Record<string, unknown>, from: Record<string, unknown>): string | null =>
  misfit(t.says, t.fields, to, [from, before.get(placeOf(scope, app, table, id)) ?? from]);
type Ops = Parameters<typeof writeTeamRoom>[4];
const rules = repeatRules(), acts = ruleTools();
/** What has to be done before a record of this table is finished, as the app's own page holds it (sdk/types/recordSteps.ts). */
const stepsOf = (t: MadeTable) => stepRules(() => stepPlanOf(t.fields, t.steps), STEP_KEY);
/** Why it cannot be finished yet, or nothing. */
function stepsLeft(t: MadeTable, from: Record<string, unknown> | null, to: Record<string, unknown>, was?: Record<string, unknown>): string {
  const left = stepsOf(t).left(t.table, from, to, was);
  return left.length ? stepsOf(t).why(t.one, left) : "";
}
interface Comes { value: Record<string, unknown>; next?: { id: string; value: Record<string, unknown> }; drop?: { id: string; seq: number } }
/**
 * With what the app does by itself at a stage (sdk/types/recordRules.ts), as the app's own page does it: in the same change, as the person (`me`).
 * Why, and what was there before, is kept in the record, where the app tells it and offers Undo. `given`: what a new record was filled in with.
 */
function byItself(table: SharedTable, me: string, from: Record<string, unknown> | null, to: Record<string, unknown>, given?: readonly string[]): Record<string, unknown> {
  const types = Object.fromEntries(table.fields.map((f) => [f.name, f.type as string]));
  const known = (v: RuleValue) => ("same" in v ? v.same in types : !("day" in v) || !v.day.of || v.day.of in types);
  // What the app would refuse from a person is left out, and the change itself goes through.
  const no = new Set<string>();
  let out = to;
  for (let had = -1; had < no.size; ) {
    had = no.size;
    out = acts.act(table.rules?.map((r) => ({ ...r, set: r.set.filter((s) => s.field in types && !no.has(s.field) && known(s.to)) })), types, from, to, me, given);
    for (const [name, says] of Object.entries(table.says ?? {}))
      if (misfit({ [name]: says }, table.fields, out, [to])) for (const f of [name, ...(says.checks ?? []).flatMap((c) => ("field" in c.to ? [c.to.field] : []))]) no.add(f);
    // What it does by itself does not finish one either while there is something left to do first.
    const status = stepsLeft(table, to, out) && stepsOf(table).plan(table.table)?.status;
    if (status) no.add(status);
  }
  return out === to ? to : { ...out, ...alongside(Object.fromEntries(table.fields.filter((f) => !same(out[f.name], to[f.name])).map((f) => [f.name, out[f.name] ?? null])), table.moved) };
}
/** What a change of a record comes to: the one that comes after it (sdk/types/recordRepeat.ts), and what the app does by itself, as its own page does it. */
export async function comesBack(scope: CollabScope, table: SharedTable, id: string, from: Record<string, unknown>, to: Record<string, unknown>): Promise<Comes> {
  const comes = await rolled(scope, table, id, from, to);
  return { ...comes, value: byItself(table, scope.self?.name ?? "", from, comes.value) };
}
async function rolled(scope: CollabScope, table: SharedTable, id: string, from: Record<string, unknown>, to: Record<string, unknown>): Promise<Comes> {
  const plan = table.repeats;
  if (!plan || ![plan.field, plan.date, plan.status].every((n) => table.fields.some((f) => f.name === n)) || same(from[plan.status], to[plan.status])) return { value: to };
  // Mini's window does not know every kind of field, such as a photo. What the next one starts without holds for those too.
  const names = [...new Set([...table.fields.map((f) => f.name), ...Object.keys(plan.clear)])], there = await readRecord(scope, table, rules.nextId(id)), after = there?.id === rules.nextId(id) ? there : null;
  // The next one starts from the record as people filled it in.
  const got = rules.roll(plan, names, { ...acts.plain(from), id }, { ...to, id }, (k) => (after && k === after.id ? { ...after.value, id: k } : undefined));
  /** As it is kept: what this set goes under the names those fields had before as well. */
  const kept = (r: Record<string, unknown>) => ({ ...bare(r), ...alongside(Object.fromEntries(names.filter((n) => JSON.stringify(r[n]) !== JSON.stringify(to[n])).map((n) => [n, r[n] ?? null])), table.moved) });
  // A next one where somebody has begun with its steps stays too.
  const begun = got.drop && after && stepsOf(table).of(table.table, after.value)?.some((s) => s.at !== null);
  if (got.drop && after) return !begun && (await untouched(scope, table, after.id)) ? { value: kept(got.to), drop: { id: after.id, seq: after.seq } } : { value: to };
  if (!got.next || !scope.self) return { value: kept(got.to) };
  return { value: kept(got.to), next: { id: got.next.id, value: { ...kept(got.next), ...stepsOf(table).again(to), ...(names.includes("addedBy") ? {} : { addedBy: scope.self.name, addedById: scope.self.id }) } } };
}
/** A record as it is kept: its id is its key, and the Portal says when it was changed. */
const bare = ({ id: _id, updatedAt: _at, ...value }: Record<string, unknown>): Record<string, unknown> => value;
/** Nobody wrote about it or linked something to it. */
async function untouched(scope: CollabScope, table: SharedTable, id: string): Promise<boolean> {
  const mine = (t: unknown, r: unknown) => t === table.table && r === id;
  const [said, links] = await Promise.all([readTeamRoom(scope, table.appId, commentsRoom(table.team)), readTeamRoom(scope, table.appId, linksRoom(table.team))]);
  return !said.some((e) => isObj(e.value) && mine(e.value.t, e.value.r)) && !links.some((e) => { const l = linkEntryOf(e.id); return mine(l?.table, l?.id); });
}
/** Keep a change and what it comes to. `answer.applied` has 0 for the record itself, and 1 for the one that comes after it. */
export async function keepComing(comes: Comes, id: string, seq: number, times: RecordTimes, write: (ops: Ops) => Promise<CoreAnswer | null>): Promise<CoreAnswer | null> {
  const r = await write([{ op: "set", id, value: times.sent(id, comes.value), ifSeq: seq }, ...(comes.next ? [{ op: "set" as const, id: comes.next.id, value: times.sent(comes.next.id, comes.next.value), ifSeq: 0 }] : [])]);
  const kept = r?.applied?.some((a) => a.i === 0), next = comes.next && r?.applied?.find((a) => a.i === 1);
  // As it was made, so it goes with what made it. Should this not come through, it stays: a date too many is seen, one too few is not.
  if (kept && comes.drop) await write([{ op: "del", id: comes.drop.id, ifSeq: comes.drop.seq }]).catch(() => null);
  // The record itself was not taken, so nothing comes after it yet.
  if (!kept && next) await write([{ op: "del", id: String(comes.next?.id), ifSeq: next.seq }]).catch(() => null);
  return r;
}
/** Change fields of one record. `fields` may come from an app or a teammate's rule: each is held to what the table declares. */
export async function setRecord(scope: CollabScope, app: string, key: string, fields: RecordFields, expect?: RecordFields, doer: Doer = {}): Promise<RecordDone> {
  const no = (why: string, moved?: true): RecordDone => ({ ok: false, why, ...(moved ? { moved } : {}) });
  try {
    const at = await recordAt(app, key);
    if (!at) return no("This app does not share its records with the workspace.");
    const { table, on } = at, emptied = Object.keys(fields).filter((f) => fields[f] === null), rest = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== null));
    const set = Object.keys(rest).length ? changesFor(table, rest) : {};
    if (!set || !emptied.every((f) => f !== table.title && table.fields.some((x) => x.name === f))) return no(`${table.app} has no such field in its ${table.many}.`);
    if (!scope.capabilities.canWrite) return no(LOOK_ONLY);
    // A teammate may save the same record in between: it is read again, and only what is asked for is set.
    for (let tries = 0; tries < 3; tries++) {
      const times = recordTimes(), now = await readRecord(scope, table, on.id, times);
      if (!now) return no(`This ${table.one} is not there any more.`);
      if (expect && !Object.entries(expect).every(([f, v]) => same(now.value[f], v))) return no(`Somebody has changed this ${table.one} since.`, true);
      const was = Object.fromEntries(Object.keys(fields).map((f) => { const v = now.value[f]; return [f, typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? v : null]; }));
      if (Object.keys(fields).every((f) => same(now.value[f], fields[f]))) return { ok: true, was };
      const value: Record<string, unknown> = { ...now.value, ...set, ...alongside(Object.fromEntries(Object.keys(fields).map((f) => [f, set[f] ?? null])), table.moved) };
      for (const f of emptied) delete value[f];
      const why = refused(scope, app, table.table, now.id, table, value, now.value);
      if (why) return no(why);
      const first = stepsLeft(table, now.value, value, before.get(placeOf(scope, app, table.table, now.id)));
      if (first) return { ...no(first), steps: true };
      const room = recordsRoom(table.team, table.table), as = doer.rule ? ruleSession : session;
      const comes = await comesBack(scope, table, now.id, now.value, value);
      const r = await keepComing(comes, now.id, now.seq, times, (ops) => writeTeamRoom(scope, table.appId, room, as, ops));
      const kept = r?.applied.find((a) => a.i === 0), next = comes.next && r?.applied.find((a) => a.i === 1);
      if (kept) {
        if (doer.rule) for (const a of next ? [kept, next] : [kept]) wroteIt(table.appId, a.i ? String(comes.next?.id) : now.id, a.seq);
        changed(scope, app, table.table, now.id, now.value);
        return { ok: true, was };
      }
      if (barred(r)) return no(`In ${table.app}, you can't change this ${table.one}. Whoever manages the app says who can.`);
    }
    return no(`Somebody is changing this ${table.one} right now. Try again.`, true);
  } catch (e) {
    return roomClosed(e) ? no(LOOK_ONLY) : { ...no("Mini could not reach your team. Try again."), away: true };
  }
}

/** A record as a rule leaves it with this in one field, if nobody has changed it since `seq`. Null when somebody has; "not_yours" when it is not this person's to change. Throws while the team cannot be reached. */
export async function writeByRule(scope: CollabScope, t: SharedTable, row: { id: string; seq: number; value: Record<string, unknown> }, field: string, to: unknown): Promise<number | "not_yours" | null> {
  const { id, seq } = row, value = { ...row.value, [field]: to, ...alongside({ [field]: to }, t.moved) };
  const r = await writeTeamRoom(scope, t.appId, recordsRoom(t.team, t.table), ruleSession, [{ op: "set", id, value, ifSeq: seq }]), at = r?.applied[0]?.seq;
  if (at === undefined) return r?.rejected.some((x) => x.code === "not_yours") ? "not_yours" : null;
  wroteIt(t.appId, id, at);
  return at;
}

/** What a field of this kind holds in a record nobody has filled in, as the app's own page writes it. */
const EMPTY: Record<MadeTable["fields"][number]["type"], unknown> = { text: "", long: "", email: "", url: "", number: null, date: null, datetime: null, link: null, yesno: false, choice: "", list: [] };
/** A new record with every field its table has, as the app's own page writes one. */
export const freshRecord = (t: SharedTable, set: Record<string, unknown>, who: { id: string; name: string }, now: number): Record<string, unknown> => {
  const given = { ...startsWith(t.says, t.fields.filter((f) => !f.fixed)), ...set };
  return byItself(t, who.name, null, { ...Object.fromEntries(t.fields.map((f) => [f.name, f.type === "choice" ? (f.options?.[0] ?? "") : EMPTY[f.type]])), ...given, ...alongside(given, t.moved), createdAt: now, addedBy: who.name, addedById: who.id }, Object.keys(given));
};
export const newRecordId = (now: number): string => now.toString(36) + randomWord(6);
export type RecordAdded = { ok: true; key: string; name: string; seq: number; /** It was there already, by the same id. */ there?: true } | { ok: false; why: string; away?: true };
/** Add a record as the app's own page does. Each field is held to what the table declares, and one that every record needs has to be given. `id` names it when the same thing may be asked for twice. */
export async function addRecord(scope: CollabScope, app: string, table: string, fields: RecordFields, doer: Doer & { id?: string; /** The record of the same app it is about: it is linked to that one. */ about?: string } = {}): Promise<RecordAdded> {
  const no = (why: string): RecordAdded => ({ ok: false, why });
  try {
    const t = tableOf(await sharedTables(), app, table) as SharedTable | undefined;
    if (!t) return no("This app does not share its records with the workspace.");
    if (scope.kind !== "workspace") return no("These records are not shared here.");
    const given = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== null && v !== "")), from = doer.about ? await recordAt(app, doer.about) : null, link = from && linkTo(t, from.table.one);
    const fits = changesFor(t, given), set = fits && { ...fits, ...(from && link && !(link in given) ? { [link]: from.on.id } : {}) };
    if (!set) return no(`${t.app} has no such field in its ${t.many}.`);
    const left = [t.title, ...(t.required ?? [])].find((n) => !(n in set) && t.says?.[n]?.start === undefined);
    if (left) return no(`${t.app} needs “${t.fields.find((f) => f.name === left)?.words ?? left}” for a new ${t.one}.`);
    if (!scope.capabilities.canWrite || !scope.self) return no(LOOK_ONLY);
    const now = Date.now(), id = doer.id ?? newRecordId(now), value = freshRecord(t, set, scope.self, now), why = misfit(t.says, t.fields, value, []);
    if (why) return no(why);
    const first = stepsLeft(t, null, value);
    if (first) return no(first);
    const done = { ok: true as const, key: recordKeyOf({ table, id }), name: String(set[t.title]) };
    const r = await writeTeamRoom(scope, t.appId, recordsRoom(t.team, t.table), doer.rule ? ruleSession : session, [{ op: "set", id, value: recordTimes().sent(id, value), ifSeq: 0 }]);
    if (r?.applied[0]) { if (doer.rule) wroteIt(t.appId, id, r.applied[0].seq); return { ...done, seq: r.applied[0].seq }; }
    if (barred(r)) return no(`In ${t.app}, you can't add ${t.many}. Whoever manages the app says who can.`);
    const there = await readRecord(scope, t, id);
    return there ? { ...done, seq: there.seq, there: true } : no(`${t.app} did not take the ${t.one}.`);
  } catch (e) {
    if (roomClosed(e)) return no(LOOK_ONLY);
    if (e instanceof HostError && isObj(e.detail) && e.detail.code === "collab_too_large") return no("There is no room for more records there.");
    return { ok: false, why: "Mini could not reach your team. Try again.", away: true };
  }
}
/** Take out a record that was added a moment ago. False when somebody has changed it since, written about it or linked something to it. Throws while the team cannot be reached. */
export async function dropRecord(scope: CollabScope, app: string, key: string, seq: number, doer: Doer = {}): Promise<boolean> {
  const at = await recordAt(app, key);
  if (!at) return false;
  const { table, on } = at;
  const now = await readRecord(scope, table, on.id);
  if (!now) return true;
  if (now.id !== on.id || now.seq !== seq || !(await untouched(scope, table, on.id))) return false;
  return !!(await writeTeamRoom(scope, app, recordsRoom(table.team, table.table), doer.rule ? ruleSession : session, [{ op: "del", id: on.id, ifSeq: seq }]))?.applied.length;
}

/** The app shows it among what people say about the record: a record has the app's own comments, and no discussion in Mini. Null when it is written, or why not. */
export async function sayOnRecord(scope: CollabScope, app: string, key: string, text: string): Promise<string | null> {
  const at = await recordAt(app, key);
  return at ? sayOn(scope, at.table, at.on, text) : "This app does not share its records with the workspace.";
}
/** The same, for a table known from elsewhere: a person can ask for something in an app they do not have (madeForms.ts). */
export async function sayOn(scope: CollabScope, table: SharedTable, on: RecordAt, text: string): Promise<string | null> {
  if (!scope.capabilities.canWrite || !scope.self) return LOOK_ONLY;
  if (!(await readRecord(scope, table, on.id))) return `This ${table.one} is not there any more.`;
  const id = `c-${Date.now().toString(36)}-${randomWord(8)}`, by = appLine(scope.self.name, 80);
  const r = await writeTeamRoom(scope, table.appId, commentsRoom(table.team), session, [{ op: "set", id, value: { t: on.table, r: on.id, text, ...(by ? { by } : {}) }, ifSeq: 0 }]);
  return r?.applied.length ? null : `${table.app} did not take it.`;
}

/** The record a task on the Board was made from, by what the Board keeps of it. */
export interface MadeWork { task: string; app: string; key: string; on: RecordAt }
export function madeWork(e: CoreEntry): MadeWork | null {
  const v = isObj(e.value) ? e.value : {}, back = isObj(v.back) ? v.back : {}, on = recordOfKey(back.key);
  return v.t === "work" && v.from === "made" && typeof v.task === "string" && v.task && typeof back.app === "string" && back.app && on ? { task: v.task, app: back.app, key: String(back.key), on } : null;
}
export const WORK_ROOM = "board.work";
/** Those of a task, in the workspace or project its board is of. */
export const recordsOfTask = async (board: CollabScope, task: string): Promise<MadeWork[]> =>
  (await readTeamRoom(board, STARTER_APPS.task.id, WORK_ROOM)).flatMap((e) => { const w = madeWork(e); return w?.task === task ? [w] : []; });

/** Only Mini's own apps read and change the records of another app through Mini's window. */
export const mayUseRecords = (app: { id: string; firstParty?: boolean }): boolean => app.firstParty === true && app.id.startsWith("dev.mini.");
/** The workspace whose records a view works with, or null in a personal one. */
export function recordsPlace(context: Context | undefined): CollabScope | null {
  const tree = contexts.peek();
  return recordScope(tree && scopeFor(context ? { ...tree, active: context as typeof tree.active } : tree, "team"));
}
/** `shared.set` from an app's frame: Mini's own apps only, in the place the view works in. */
export async function setFor(app: { id: string; firstParty?: boolean }, context: Context | undefined, ask: { app: string; key: string; fields: RecordFields; expect?: RecordFields }): Promise<RecordSet> {
  if (!mayUseRecords(app)) return { ok: false, why: "Only Mini's own apps can change another app's records." };
  const scope = recordsPlace(context);
  return scope ? await setRecord(scope, ask.app, ask.key, ask.fields, ask.expect) : { ok: false, why: "These records are not shared here." };
}
