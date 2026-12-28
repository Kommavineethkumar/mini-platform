// A rule that starts with a record of one made app and changes a record of another (docs/design/team-rules.md, "One made app reacts to
// another"): a sale is added in the shop, and the stock of what was sold goes down in the stockroom.
//
// A number that goes up or down has to do so once, whichever of the team's Minis sees to it, and to follow the sale when that is corrected,
// removed or taken back. So the other app's room keeps a book of what each sale has in its number (sdk/types/ruleAmounts.ts). Everything here
// asks "what should be in it now?" and moves the number by the difference: asked twice, the second time there is nothing left to do.
// What is written is written as the person, and says that a rule did it, so nothing starts from it but a rule for a number that came to its line.
import type { CollabScope, MiniEvent } from "@mini/types";
import { parseCoreDoc, type CoreOp } from "@mini/types/coreRoom";
import { recordKeyOf, recordOfKey, recordsRoom } from "@mini/types/recordLinks";
import { type CountStep, type Kept, LINKED, type Move, type OtherStep, type Row, asked, halfDone, inWords, isLine, meant, moveId, movesRoom, moveValue, nextMove, oldMoves, parseMove, picked, plainNumber, saidShort } from "@mini/types/ruleAmounts";
import type { Actor, Back, Rule, StepDone } from "@mini/types/teamRules";
import { fieldWords, tableHere } from "@mini/types/ruleRecords";
import { fieldNow } from "@mini/types/ruleRenamed";
import { an, recordName, tableOf, upper } from "@mini/sdk/madeRecords";
import { HostError } from "../api/client";
import { readTeamRoom, roomClosed, writeTeamRoom } from "./coreRooms";
import { teamOfRow } from "./itemDiscussions";
import { type SharedTable, everyoneMaySee, asNow, byRule, nameForAll, readRecord, recordAt, recordScope, setRecord, sharedTables, writeByRule } from "./madeRecords";
import { randomWord } from "./starterValues";
import { toast } from "./store";
import { filled } from "./teamRulesRecordSteps";
import { owe, paid, type Owed } from "./teamRulesOwed";
import { eachRule, rulesFor, see, tellMore } from "./teamRulesRun";

/** A change that another Mini has begun is left to it for so long. */
const THEIRS_MS = 6000;
const LOOK_MS = 1000;
const TRIES = 14;
const session = `team-rule-${randomWord(12)}`;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const wait = (ms: number): Promise<void> => new Promise((ok) => { setTimeout(ok, ms); });
const NOT_HERE = "it is not in your Mini, or does not share its records";
const NOT_YOURS = "you may not change it";
/** The app lets this person look, or add records of their own, and no more: asking again would bring the same answer. */
const REFUSED = new Error(NOT_YOURS);

/** A number this rule changed: for the rules that wait for it to come to a line. */
export interface Moved { app: string; table: string; id: string; field: string; seq: number; was: unknown; now: Record<string, unknown> }
export type OtherDone = StepDone & { moved?: Moved[] };
type Source = { app: string; key: string };
/** What the number should have in it, and why nothing where it is nothing. */
interface Want { to: string | null; n: number; said: string; why?: string; /** The record it was in is gone, and so is what was in it. */ lost?: true }

const rowsOf = async (scope: CollabScope, t: SharedTable): Promise<Row[]> =>
  (await readTeamRoom(scope, t.appId, recordsRoom(t.team, t.table))).map((e) => asNow(t, e)).flatMap((e) => (isObj(e.value) ? [{ id: e.id, seq: e.seq, by: e.by, value: e.value }] : []));
/** The team reads what a rule did. Where not everybody may see one of the two apps' records, that says nothing of what is in them. */
async function openTo(scope: CollabScope, t: SharedTable, item?: Source): Promise<{ to: boolean; both: boolean }> {
  const [to, from] = await Promise.all([everyoneMaySee(scope, t), item && item.app !== t.appId ? recordAt(item.app, item.key).then((at) => !at || everyoneMaySee(scope, at.table)) : true]);
  return { to, both: to && from };
}
const called = (t: SharedTable, value: unknown, open: boolean): string => (open ? `“${recordName(t, value)}”` : an(t.one));
/** Which record is meant, or why none is. `open`: what the starting record says may be told. */
function find(rows: readonly Row[], s: OtherStep, from: Record<string, unknown>, open: boolean): Row | string {
  const said = inWords(from[s.match.from]), all = meant(rows, s, from);
  if (all.length === 1 && all[0]) return all[0];
  if (said === undefined || said === null || said === "") return `its ${s.match.fromWords} is not filled in`;
  if (picked(s, from)) return `the ${s.one} ${open ? `“${String(said).trim()}” ` : ""}that was picked is not in ${s.app.name} any more`;
  if (s.match.field === LINKED) return `the ${s.one} it is linked to is not in ${s.app.name}`;
  const has = `${s.app.name} has ${all.length ? "more than one" : "no"} ${s.one}`, byName = s.match.words === s.one || s.match.words === "name";
  return open ? `${has} ${byName ? "called" : `whose ${s.match.words} is`} “${String(said).trim()}”` : `${has} with that ${byName ? "name" : s.match.words}`;
}
function wanted(s: CountStep, rows: readonly Row[], from: Record<string, unknown> | null, kept: Kept | null, open: boolean): Want {
  if (!from) return { to: null, n: 0, said: kept?.said ?? "" };
  const said = saidShort(s, from), n = asked(s, from), by = typeof s.by === "number" ? "" : s.by.words;
  // It was found once, and the record still says the same: a product that got another name is still that product.
  if (kept?.to && kept.said === said) return rows.some((r) => r.id === kept.to) ? { to: kept.to, n: n ?? 0, said, ...(n === null ? { why: `${fieldWords(by, "its")} is not filled in` } : {}) } : { to: kept.to, n: kept.n, said, lost: true, why: `the ${s.one} it was for is not there any more` };
  const row = find(rows, s, from, open);
  return typeof row === "string" ? { to: null, n: 0, said, why: row } : { to: row.id, n: n ?? 0, said, ...(n === null ? { why: `${fieldWords(by, "its")} is not filled in` } : {}) };
}

interface Task { app: string; table: string; id: string; /** This is what starts it: begin it where nobody has, `late`: unless a person took it back since. */ first?: true | "late"; /** What was changed so far, also by a try that was cut short. */ changes: Change[]; /** A person takes it back. */ off?: true; step?: CountStep; /** What started it. */ about?: Source; rule?: string; from?: Source; /** What the starting record says now; null when it asks for nothing any more. */ now?: () => Promise<Record<string, unknown> | null> }
interface Change { id: string; /** As the team reads it. */ name: string; open: boolean; by: number; was: unknown; now: number; seq: number; value: Record<string, unknown> }
interface Carried { state: "done" | "none" | "not"; changes: Change[]; why?: string; /** Written down in the book, so it can follow and be taken back. */ kept?: true; /** A number that may or may not have been changed. */ unsure?: string }

/** What this window began and has not finished: nobody else is at it. */
const mine = new Map<string, Omit<Change, "seq">>();
const queue = new Map<string, Promise<unknown>>();
/** One after the other for one record, or this window would wait for itself. */
function inTurn<T>(key: string, work: () => Promise<T>): Promise<T> {
  const before = queue.get(key) ?? Promise.resolve(), run = before.then(work, work), end = run.catch(() => undefined);
  queue.set(key, end);
  void end.then(() => { if (queue.get(key) === end) queue.delete(key); });
  return run;
}

/** Bring the number to what it should have in it. Throws while the team cannot be reached; what was begun is finished the next time. */
const carry = (scope: CollabScope, task: Task): Promise<Carried> => inTurn(`${scope.key} ${task.app} ${task.id}`, () => carryNow(scope, task)).catch((e: unknown) => {
  if (e !== REFUSED) throw e;
  return { state: "not", changes: task.changes, why: NOT_YOURS };
});
async function carryNow(scope: CollabScope, task: Task): Promise<Carried> {
  const { changes } = task, t = tableOf(await sharedTables(), task.app, task.table) as SharedTable | undefined;
  if (!t) return task.first || task.off ? { state: "not", changes, why: NOT_HERE } : { state: "none", changes };
  const room = movesRoom(t.team), open = await openTo(scope, t, task.about);
  let sure: { seqOf: number; n: number } | null = null, unsure: string | undefined, seen = { seqOf: 0, since: 0 };
  /** Write into the book, if nobody else has since. */
  const book = async (m: Move, kept: Kept | null, sweep: readonly CoreOp[] = []): Promise<number | null> => {
    const r = await writeTeamRoom(scope, task.app, room, session, [{ op: "set", id: task.id, value: moveValue(m), ifSeq: kept?.seqOf ?? 0 }, ...sweep]);
    if (r?.rejected.some((x) => x.i === 0 && x.code === "not_yours")) throw REFUSED;
    return r?.applied.find((a) => a.i === 0)?.seq ?? null;
  };
  for (let tries = 0; tries < TRIES; tries++) {
    if (tries > 3) await wait(60 + Math.random() * 240);
    const from = task.now ? await task.now() : null, entries = await readTeamRoom(scope, task.app, room), rows = await rowsOf(scope, t);
    const entry = entries.find((e) => e.id === task.id), noted = entry ? parseMove(entry) : null, kept = noted && { ...noted, field: fieldNow(t, noted.field) };
    if (!kept && (entry || !task.first)) return { state: "none", changes };
    if (kept?.state === "off" && task.first !== true) return { state: "none", changes };
    let have = kept && kept.state !== "off" ? { to: kept.to, n: kept.n } : { to: kept?.to ?? null, n: 0 };
    if (kept?.state === "doing") {
      const row = rows.find((r) => r.id === kept.to), mark = `${task.id} ${kept.seqOf}`, own = mine.get(mark);
      if (!own) {
        // Another Mini is at it, or was closed: it is given a moment, by this computer's own clock.
        if (seen.seqOf !== kept.seqOf) seen = { seqOf: kept.seqOf, since: Date.now() };
        if (Date.now() - seen.since < THEIRS_MS) { await wait(LOOK_MS); tries--; continue; }
      }
      const half = sure?.seqOf === kept.seqOf ? "before" : halfDone(kept, row);
      // It got there, and only the answer was lost.
      if (own && half === "after" && row) { changes.push({ ...own, seq: row.seq }); mine.delete(mark); }
      have = { to: kept.to, n: half === "before" ? kept.was ?? 0 : kept.n };
      // Counted as done: a number that is one too many is found on the shelf, and one that went down twice is not.
      if (half === "unsure" && row) unsure = called(t, row.value, open.to);
    }
    if (have.to && !rows.some((r) => r.id === have.to) && !(task.step && from && kept?.said === saidShort(task.step, from))) have = { to: null, n: 0 };
    const want: Want = task.step && !task.off ? wanted(task.step, rows, from, kept, open.both) : { to: null, n: 0, said: kept?.said ?? "" };
    const base = { rule: kept?.rule ?? task.rule ?? "", from: kept?.from ?? task.from ?? { app: "", key: "" }, field: kept?.field ?? task.step?.field ?? "" };
    const end = async (to: string | null, n: number): Promise<boolean> => {
      const state = task.off ? "off" : "done";
      if (kept && kept.state === state && kept.to === to && kept.n === n && kept.said === want.said) return true;
      const sweep = kept ? [] : oldMoves(entries).map((e): CoreOp => ({ op: "del", id: e.id, ifSeq: e.seq }));
      return (await book({ ...base, said: want.said, to, n, state }, kept, sweep)) !== null;
    };
    const move = want.lost ? null : nextMove(have, want), row = move && rows.find((r) => r.id === move.to);
    if (!move || !row) {
      if (!(await end(want.lost ? kept?.to ?? null : want.to ?? null, want.lost ? have.n : want.n))) continue;
      return { state: want.why && !changes.length ? "not" : "done", changes, kept: true, ...(want.why ? { why: want.why } : {}), ...(unsure ? { unsure } : {}) };
    }
    const at = row.value[base.field], number = typeof at === "number" && Number.isFinite(at);
    const said = move.to === want.to ? want.said : kept?.said ?? want.said;
    if (!number && (move.by < 0 || !task.first)) {
      // Nobody has counted it, so there is nothing to take from. Whoever fills it in counts what is there then, this one included.
      if ((await book({ ...base, said, to: move.to === want.to ? want.to : null, n: move.to === want.to ? want.n : 0, state: "done" }, kept)) === null) continue;
      if (move.to !== want.to) continue;
      return { state: "not", changes, kept: true, why: `${fieldWords(task.step?.words ?? "number")} of ${called(t, row.value, open.to)} is not filled in` };
    }
    const next = plainNumber((number ? at : 0) + move.by), was = have.to === move.to ? have.n : 0;
    const begun = await book({ ...base, said, to: move.to, n: move.n, state: "doing", was, seq: row.seq, next }, kept);
    if (begun === null) continue;
    const mark = `${task.id} ${begun}`, now = { ...row.value, [base.field]: next };
    const change = { id: row.id, name: called(t, row.value, open.to), open: open.to, by: move.by, was: at, now: next, value: now };
    mine.set(mark, change);
    if (mine.size > 200) for (const k of mine.keys()) { mine.delete(k); break; }
    const doing: Kept = { ...base, id: task.id, seqOf: begun, at: 0, by: "", said, to: move.to, n: move.n, state: "doing" };
    let put: number | "not_yours" | null;
    try { put = await writeByRule(scope, t, row, base.field, next); }
    catch (e) { if (!roomClosed(e)) throw e; put = "not_yours"; }
    if (put === "not_yours") {
      await book({ ...base, said, to: move.to, n: was, state: "done" }, doing).catch(() => null);
      return { state: "not", changes, kept: true, why: NOT_YOURS };
    }
    if (put === null) { sure = { seqOf: begun, n: was }; continue; }
    changes.push({ ...change, seq: put });
    mine.delete(mark);
    sure = null;
    // The next look finds it done, or finishes what is left to move.
    await book({ ...base, said, to: move.to, n: move.n, state: "done" }, doing).catch(() => null);
  }
  throw new Error("Somebody is changing it all the time");
}

const told = (changes: readonly Change[], words: string): string => changes.map((c) => `${c.by < 0 ? `took ${plainNumber(-c.by)} off` : `added ${c.by} to`} ${fieldWords(words)} of ${c.name}${c.open ? `, now ${c.now}` : ""}`).join(", and ");
/** Mini could not reach the team for a moment: tried again after these. */
const AGAIN_MS = [1500, 5000];
const movedOf = (s: CountStep, changes: readonly Change[]): Moved[] => changes.map((c) => ({ app: s.app.id, table: s.table, id: c.id, field: s.field, seq: c.seq, was: c.was, now: c.value }));

/** Where the book has it, also when a field was called something else then. */
async function moveOf({ id, when }: Rule, s: CountStep, item: Source): Promise<string> {
  const all = await sharedTables().catch(() => []);
  return moveId(id, s, item.app, item.key, tableHere(s, all), when.on === "record" ? tableHere(when, all) : undefined);
}
/** Do such a step. `from`: the starting record as it was when the rule was looked at. */
export async function otherOn(scope: CollabScope, s: OtherStep, rule: Rule, item: Source, from: Record<string, unknown>, who: Actor): Promise<OtherDone> {
  const at = recordScope(scope), not = (why: string): StepDone => ({ ok: false, words: `${upper(fieldWords(s.words))} in ${s.app.name} was not changed: ${why}` });
  if (!at) return not(NOT_HERE);
  if (s.how === "to") return setOther(at, s, item, from, who, not);
  const id = await moveOf(rule, s, item), back = { kind: "count" as const, app: s.app.id, table: s.table, move: id };
  const changes: Change[] = [];
  for (let n = 0; ; n++) try {
    let there = true;
    const r = await carry(at, { app: s.app.id, table: s.table, id, first: true, changes, step: s, rule: rule.id, from: item, about: item, now: async () => { const v = await sourceNow(at, item); there = !!v; return v; } });
    if (!there && !r.changes.length) return not("it was removed meanwhile");
    const last = r.changes.at(-1);
    if (r.unsure) return not(`somebody changed ${r.unsure} in the same moment. Check it`);
    if (r.state === "not") return not(r.why ?? NOT_HERE);
    if (!last) return { ok: true, words: `${upper(fieldWords(s.words))} in ${s.app.name} was changed for it already` };
    return { ok: true, words: upper(told(r.changes, s.words)), back, moved: movedOf(s, r.changes) };
  } catch (e) {
    if (roomClosed(e)) return not(NOT_YOURS);
    const ms = AGAIN_MS[n];
    if (ms) { await wait(ms); continue; }
    later(at, item, rule.id);
    throw e;
  }
}
async function setOther(at: CollabScope, s: Extract<OtherStep, { how: "to" }>, item: Source, from: Record<string, unknown>, who: Actor, not: (why: string) => StepDone): Promise<StepDone> {
  const t = tableOf(await sharedTables(), s.app.id, s.table) as SharedTable | undefined;
  if (!t) return not(NOT_HERE);
  const open = await openTo(at, t, item), row = find(await rowsOf(at, t), s, from, open.both);
  if (typeof row === "string") return not(row);
  const f = t.fields.find((x) => x.name === s.field), value = filled(s.value, f, who, from), key = recordKeyOf({ table: s.table, id: row.id }), name = called(t, row.value, open.to), tells = open.both || typeof s.value !== "object";
  if (value === null) return not(typeof s.value === "object" && "from" in s.value ? `its ${s.value.words} is not filled in` : "there is nothing to put there");
  const r = await setRecord(at, s.app.id, key, { [s.field]: value }, undefined, { rule: true });
  if (!r.ok) return not(r.why.charAt(0).toLowerCase() + r.why.slice(1).replace(/\.$/, ""));
  const was = r.was[s.field] ?? null, yes = typeof value === "boolean", said = f?.type === "date" ? new Date(`${String(value)}T00:00`).toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" }) : String(value);
  if (was === value) return { ok: true, words: yes ? `“${s.words}” was ${value ? "ticked" : "unticked"} on ${name} already` : `The ${s.words} of ${name} was ${tells ? said : "that"} already` };
  // To take it back, what it said before is written where the whole team reads. Not from records that are not everybody's.
  return { ok: true, words: yes ? `${value ? "Ticked" : "Unticked"} “${s.words}” on ${name}` : `Set ${fieldWords(s.words)} of ${name}${tells ? ` to ${said}` : ""}`, ...(open.to && tells ? { back: { kind: "set" as const, app: s.app.id, key, field: s.field, was, to: value } } : {}) };
}
async function sourceNow(scope: CollabScope, item: Source): Promise<Record<string, unknown> | null> {
  const at = await recordAt(item.app, item.key);
  return at ? (await readRecord(scope, at.table, at.on.id))?.value ?? null : null;
}
/** Take back what a run put in a number: by as much, whoever has changed that since. */
export async function undoCount(scope: CollabScope, b: Extract<Back, { kind: "count" }>): Promise<boolean> {
  const at = recordScope(scope), r = at && (await carry(at, { app: b.app, table: b.table, id: b.move, off: true, changes: [] }));
  // As the Portal says it, for whoever tells what stays.
  if (r?.why === NOT_YOURS) throw new HostError(403, { code: "forbidden", message: NOT_YOURS });
  return r?.state === "done";
}

// ---------------------------------------------------------------- when the starting record is corrected or removed

const ROOM = /^(.+)\/[a-z0-9]{2,16}\.t-([a-z][a-z0-9_]{0,39})$/;
const SETTLE_MS = 2500;
/** More than these at once were not corrected one by one. */
const BULK = 10;
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const counting = (rules: readonly Rule[], app: string, table: string): { rule: Rule; s: CountStep }[] => rules.flatMap((rule) => {
  const w = rule.when;
  return w.on === "record" && !isLine(w) && w.app.id === app && w.table === table ? rule.does.flatMap((s) => (s.do === "other" && s.how !== "to" ? [{ rule, s }] : [])) : [];
});
const soon = new Map<string, ReturnType<typeof setTimeout>>(), resting = new Map<string, number>();
/** They come one after the other: it is still the same lot until none has come for this long. */
const REST_MS = 30_000;
/** It is done when Mini reaches the team, by what the sale and the book say then. */
function later(scope: CollabScope, item: Source, rule: string): void {
  const on = recordOfKey(item.key), it = on && owed(scope, item.app, on.table, on.id, Date.now());
  if (!it?.follow) return;
  const late: Owed = { ...it, id: `${it.id} ${rule}`, follow: { ...it.follow, late: rule } };
  owe(late);
  setTimeout(() => { void see(late); }, SETTLE_MS);
}
const owed = (scope: CollabScope, app: string, table: string, id: string, at: number): Owed => ({ id: `follow ${scope.key} ${app} ${table} ${id}`, at, follow: { account: scope.account ?? "", org: scope.orgId ?? "", workspace: scope.workspaceId ?? "", app, table, id } });

/** This person changed or removed records of a made app. */
export async function followHeard(ev: MiniEvent): Promise<void> {
  const e = ev as unknown as Record<string, unknown>, at = isObj(e.scope) ? e.scope : {}, m = ROOM.exec(isObj(e.target) ? str(e.target.id) : ""), data = isObj(e.data) ? e.data : {};
  if (e.mine !== true || !m?.[1] || !m[2] || !Array.isArray(data.ops) || byRule(data.session)) return;
  const [, app, table] = m, scope = teamOfRow({ account: str(e.account), org: str(e.orgId), note: { workspaceId: str(at.workspaceId), projectId: null } as never });
  if (!scope?.self || !counting(await rulesFor(scope), app, table).length) return;
  const doc = parseCoreDoc(data), ids = [...new Set([...doc.entries.map((x) => x.id), ...doc.gone])], many = [...soon.keys()].filter((k) => k.startsWith(`follow ${scope.key} ${app} ${table} `));
  const room = `${scope.key} ${app} ${table}`, now = Date.now();
  if (now < (resting.get(room) ?? 0)) { resting.set(room, now + REST_MS); return; }
  if (new Set([...many, ...ids.map((id) => owed(scope, app, table, id, 0).id)]).size > BULK) {
    for (const k of many) { clearTimeout(soon.get(k)); soon.delete(k); paid(k); }
    resting.set(room, now + REST_MS);
    toast("That is a lot at once, so your team’s rules leave the numbers in other apps as they are", { icon: "info" });
    return;
  }
  for (const id of ids) {
    const it = owed(scope, app, table, id, Date.now());
    clearTimeout(soon.get(it.id));
    owe(it);
    soon.set(it.id, setTimeout(() => { soon.delete(it.id); void see(it); }, SETTLE_MS));
  }
}
/** It has come to rest: the numbers that have it in them follow. */
export async function lookFollow(it: NonNullable<Owed["follow"]>, when: number): Promise<void> {
  const scope = teamOfRow({ account: it.account, org: it.org, note: { workspaceId: it.workspace, projectId: null } as never });
  const may = counting(await rulesFor(scope), it.app, it.table).filter(({ rule }) => !it.late || rule.id === it.late);
  if (!scope || !may.length) return;
  const item = { app: it.app, key: recordKeyOf({ table: it.table, id: it.id }) };
  await eachRule(may, async ({ rule, s }) => {
    const w = rule.when, id = await moveOf(rule, s, item);
    let title = "", gone = false;
    const now = async (): Promise<Record<string, unknown> | null> => {
      const at = await recordAt(item.app, item.key), v = at && (await readRecord(scope, at.table, it.id))?.value;
      // Mini has the app no more: that is not the record being removed.
      if (!at) throw new Error("The app is not here");
      gone = !v;
      if (v) title = await nameForAll(scope, at.table, v);
      // A box that is no longer ticked asks for it no more. A status goes on to the next one, and what it brought about stays.
      return v && w.on === "record" && w.is === "becomes" && typeof w.value === "boolean" && (v[w.field] ?? false) !== w.value ? null : v || null;
    };
    const r = await carry(scope, { app: s.app.id, table: s.table, id, changes: [], step: s, about: item, now, ...(it.late ? { first: "late", rule: rule.id, from: item } as const : {}) }).catch((e: unknown) => { if (roomClosed(e)) return null; throw e; });
    if (!r || r.state === "none" || (r.state === "done" && !r.changes.length && !r.unsure)) return;
    const what = it.late ? "Mini reached your team again" : gone ? "It was removed" : "It was changed", ok = r.state === "done" && !r.unsure;
    const words = ok ? `${what}: ${told(r.changes, s.words)}` : `${what}, and ${fieldWords(s.words)} in ${s.app.name} was not changed: ${r.unsure ? `somebody changed ${r.unsure} in the same moment. Check it` : r.why ?? NOT_HERE}`;
    await tellMore(scope, rule, ["follow", item.app, item.key, when].join("\u0000"), { ...item, title: title || `A ${w.on === "record" ? w.one : "record"} that was removed` }, { ok, words, moved: movedOf(s, r.changes) });
  });
}

export function resetAmountsForTests(): void { for (const t of soon.values()) clearTimeout(t); soon.clear(); resting.clear(); mine.clear(); queue.clear(); }
