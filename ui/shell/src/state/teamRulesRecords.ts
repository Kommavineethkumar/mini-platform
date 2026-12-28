// Rules for the records an app made in Builder shares (docs/design/team-rules.md): this person added one, or gave it a new status, in the
// app, through an agent, or by moving its task on the Board. The Portal tells every Mini what was written and by whom, and the Mini of
// whoever did it sees to it, as with a task.
//
// It tells the record as it is now and not as it was, and "becomes Won" is only so for one that was not. So where a rule waits for that,
// the table is read once and kept up with what is heard. What a rule wrote says so (`byRule`) and starts none.
import type { CollabScope, MiniEvent } from "@mini/types";
import { parseCoreDoc, type CoreEntry } from "@mini/types/coreRoom";
import { recordKeyOf, recordsRoom } from "@mini/types/recordLinks";
import { type LineWhen, isLine, onLine } from "@mini/types/ruleAmounts";
import type { RecordWhen } from "@mini/types/ruleRecords";
import type { Rule } from "@mini/types/teamRules";
import { tableOf } from "@mini/sdk/madeRecords";
import { readTeamRoom } from "./coreRooms";
import { heardOps } from "./heardOps";
import { teamOfRow } from "./itemDiscussions";
import { asNow, byRule, nameForAll, readRecord, recordAt, ruledHere, sharedTables } from "./madeRecords";
import { toast } from "./store";
import { SETTLE_MAX_MS, SETTLE_MS, eachRule, rulesFor, runRule, see } from "./teamRulesRun";
import { RECORD_RULES_KEY } from "./teamRulesOpen";
import { owe, paid, type Owed } from "./teamRulesOwed";
import type { Moved } from "./teamRulesAmounts";
import { places } from "./teamRulesTime";

/** More than these of one table in a moment were brought in or changed all at once, and nobody wants a task for each. */
export const BULK = 10;
/** A long import comes in parts: rules rest until none has come for this long. */
const REST_MS = 30_000;
const LATE_MS = 24 * 3600_000;
/** A record says itself when it was added, by the clock of the computer it was added on. */
const CLOCKS_MS = 60_000;
const ROOM = /^(.+)\/([a-z0-9]{2,16})\.t-([a-z][a-z0-9_]{0,39})$/;

type RecordRule = Rule & { when: RecordWhen | LineWhen };
/** It asks what a record was before. */
const asksBefore = (r: RecordRule): r is Rule & { when: Exclude<RecordRule["when"], { is: "added" }> } => r.when.is !== "added";
type Fields = Record<string, unknown>;
const isObj = (v: unknown): v is Fields => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" ? v : "");

interface Room { scope: CollabScope; app: string; team: string; table: string }
interface Copy extends Room { head: number; had: Map<string, Fields> }
/** The tables that rules wait for a change in, as last heard. */
const copies = new Map<string, Copy>();
const keyOf = (r: Room): string => JSON.stringify([r.scope.key, r.app, r.team, r.table]);
/** As the app shows them: its fields under the names they have now, and its times on this clock. */
async function named(r: Room, entries: CoreEntry[]): Promise<CoreEntry[]> {
  const t = tableOf(await sharedTables(), r.app, r.table);
  return t ? entries.map((e) => asNow(t, e)) : entries;
}
async function read(r: Room): Promise<{ copy: Copy; entries: CoreEntry[] }> {
  const entries = await named(r, await readTeamRoom(r.scope, r.app, recordsRoom(r.team, r.table)));
  return { copy: { ...r, head: Math.max(0, ...entries.map((e) => e.seq)), had: new Map(entries.flatMap((e) => (isObj(e.value) ? [[e.id, e.value] as const] : []))) }, entries };
}
const recordRules = (rules: readonly Rule[]): RecordRule[] => rules.filter((r): r is RecordRule => r.when.on === "record");
const rulesOn = (rules: readonly Rule[], app: string, table: string): RecordRule[] => recordRules(rules).filter((r) => r.when.app.id === app && r.when.table === table);

/** What the field said, as the rule asks for it: a box nobody has ticked is not ticked. */
const saidIn = (v: Fields | null, w: Extract<RecordWhen, { is: "becomes" }>): unknown => v?.[w.field] ?? (typeof w.value === "boolean" ? false : null);
/** Whether this is what the rule waits for. `was`: the record before, or null for one that was not there. */
function comes(r: RecordRule, was: Fields | null | undefined, now: Fields, at: number): boolean {
  // An example the app came with is nobody's work.
  if (now.demo === true || r.at > at) return false;
  if (isLine(r.when)) return !!was && !onLine(r.when, was[r.when.field]) && onLine(r.when, now[r.when.field]);
  if (r.when.is === "becomes") return !!was && saidIn(was, r.when) !== r.when.value && saidIn(now, r.when) === r.when.value;
  // Records that were a person's own and are shared now were added long ago.
  return !was && typeof now.createdAt === "number" && now.createdAt > at - LATE_MS && now.createdAt >= r.at - CLOCKS_MS;
}

/** What this person did to a record, until it has come to rest. `was`: as it stood before, also when no rule is for what it is now: one that is
 *  Won, then Lost by mistake and Won again a moment later was Won all along. `due`: a rule is. */
interface Doing { room: string; was: Fields | null | undefined; since: number; due: boolean; timer: ReturnType<typeof setTimeout> }
const doing = new Map<string, Doing>();
const resting = new Map<string, number>();
function drop(id: string): void { clearTimeout(doing.get(id)?.timer); doing.delete(id); paid(id); }

function did(r: Room, e: CoreEntry, was: Fields | null | undefined, rules: readonly RecordRule[]): void {
  const room = keyOf(r), id = `record ${room} ${e.id}`, had = doing.get(id), first = had ? had.was : was, now = Date.now();
  if (!isObj(e.value)) return;
  const value = e.value, due = rules.some((x) => comes(x, first, value, e.at)), since = had?.since ?? now;
  if (due && now < (resting.get(room) ?? 0)) { resting.set(room, now + REST_MS); drop(id); return; }
  const fields = rules.flatMap((x) => (asksBefore(x) ? [x.when.field] : [])), { account, orgId, workspaceId } = r.scope;
  const it: Owed = { id, at: since, record: { account: account ?? "", org: orgId ?? "", workspace: workspaceId ?? "", app: r.app, table: r.table, id: e.id, seq: e.seq, ts: e.at, was: first ? Object.fromEntries(fields.map((f) => [f, first[f] ?? null])) : first === null ? null : undefined } };
  if (due) owe(it); else if (had?.due) paid(id);
  clearTimeout(had?.timer);
  doing.set(id, { room, was: first, since, due, timer: setTimeout(() => { doing.delete(id); if (due) void see(it); }, Math.max(0, Math.min(SETTLE_MS, since + SETTLE_MAX_MS - now))) });
  const all = [...doing].filter(([, d]) => d.room === room && d.due);
  if (all.length <= BULK) return;
  for (const [k] of all) drop(k);
  resting.set(room, now + REST_MS);
  toast(`That is a lot in ${rules[0]?.when.app.name ?? "one app"} at once, so your team’s rules leave it alone`, { icon: "info" });
}

/** Take in what was written, by anyone, and see to what this person did. */
async function take(r: Room, entries: readonly CoreEntry[], gone: readonly string[], head: number, rules: readonly RecordRule[], mine: boolean): Promise<void> {
  const copy = copies.get(keyOf(r)), me = r.scope.self?.id;
  for (const e of [...entries].sort((a, b) => a.seq - b.seq)) {
    // Written before the table was read, it is in what was read, and what it was before is not known.
    const fresh = copy && e.seq > copy.head ? copy : undefined, was = fresh ? fresh.had.get(e.id) ?? null : undefined;
    if (isObj(e.value)) fresh?.had.set(e.id, e.value);
    const theirs = isObj(e.value) && typeof e.value.addedById === "string" && e.value.addedById !== me;
    // Somebody else's new record is theirs, also when this person was the first to write in it.
    if (mine && e.by === me && Date.now() - e.at < LATE_MS && !ruledHere(r.app, e.id, e.seq)) did(r, e, was, theirs ? rules.filter(asksBefore) : rules);
  }
  for (const id of gone) copy?.had.delete(id);
  if (copy) copy.head = Math.max(copy.head, head);
}
async function hear(ev: MiniEvent): Promise<void> {
  const e = ev as unknown as Fields, at = isObj(e.scope) ? e.scope : {}, m = ROOM.exec(isObj(e.target) ? str(e.target.id) : ""), data = isObj(e.data) ? e.data : {};
  const scope = at.kind === "workspace" ? teamOfRow({ account: str(e.account), org: str(e.orgId), note: { workspaceId: str(at.workspaceId), projectId: null } as never }) : null;
  if (!m?.[1] || !m[2] || !m[3] || !scope?.self) return;
  const r: Room = { scope, app: m[1], team: m[2], table: m[3] }, key = keyOf(r), copy = copies.get(key), mine = e.mine === true && !byRule(data.session);
  const rules = rulesOn(await rulesFor(scope), r.app, r.table);
  if (!rules.length) { copies.delete(key); return; }
  if (Array.isArray(data.ops)) { const doc = parseCoreDoc(data); await take(r, await named(r, doc.entries), doc.gone, doc.head, rules, mine); }
  // A lot was written at once: the notice only says so.
  else { await again(r, copy, rules, mine); return; }
  if (!copy && rules.some(asksBefore)) copies.set(key, (await read(r)).copy);
}
/** Read a table anew, and see to what this person wrote since it was last heard of. */
async function again(r: Room, copy: Copy | undefined, rules: readonly RecordRule[], mine: boolean): Promise<void> {
  const now = await read(r);
  if (copy) await take(r, now.entries.filter((e) => e.seq > copy.head), [], now.copy.head, rules, mine);
  if (rules.some(asksBefore)) copies.set(keyOf(r), now.copy); else copies.delete(keyOf(r));
}

/** One thing after the other, or what a record was before would be what it is now. */
let line: Promise<unknown> = Promise.resolve();
const next = (work: () => Promise<unknown>): Promise<unknown> => { line = line.then(work).catch(() => undefined); return line; };
export const recordsWritten = (ev: MiniEvent): Promise<unknown> => next(async () => hear(await heardOps(ev)));

/** Read the tables that rules wait for a change in, before there is one; with `anew`, also those read before, because the feed was away. */
export const readyForRecords = (anew = false): Promise<unknown> => next(async () => {
  const known = anew ? [...copies.values()] : [];
  for (const c of known) await again(c, c, rulesOn(await rulesFor(c.scope), c.app, c.table), true).catch(() => copies.delete(keyOf(c)));
  let any = false;
  for (const scope of places()) {
    if (scope.kind !== "workspace") continue;
    for (const rule of recordRules(await rulesFor(scope).catch(() => []))) {
      any = true;
      const t = asksBefore(rule) ? (await sharedTables()).find((x) => x.appId === rule.when.app.id && x.table === rule.when.table) : undefined, r = t && { scope, app: t.appId, team: t.team, table: t.table };
      if (r && !copies.has(keyOf(r))) { const got = await read(r).catch(() => null); if (got) copies.set(keyOf(r), got.copy); }
    }
  }
  // Next time Mini opens, they are read before anything else is done.
  try { if (any) localStorage.setItem(RECORD_RULES_KEY, "1"); else localStorage.removeItem(RECORD_RULES_KEY); } catch { /* private mode: read a moment later */ }
});

/** What this person did to a record has come to rest: the rules for it. */
export async function lookRecord(it: NonNullable<Owed["record"]>): Promise<void> {
  const scope = teamOfRow({ account: it.account, org: it.org, note: { workspaceId: it.workspace, projectId: null } as never });
  const may = rulesOn(await rulesFor(scope), it.app, it.table);
  if (!scope || !may.length) return;
  const key = recordKeyOf({ table: it.table, id: it.id }), at = await recordAt(it.app, key), now = at && (await readRecord(scope, at.table, it.id));
  if (!now) return;
  const title = await nameForAll(scope, at.table, now.value), about = { item: { app: it.app, key, title }, words: title, now: null, from: now.value };
  // Added once for good; and it may become Won again next year.
  const what = (r: RecordRule): string => ["record", r.when.is, it.app, it.table, it.id, ...(asksBefore(r) ? [r.when.field, it.seq] : [])].join("\u0000");
  await eachRule(may.filter((r) => comes(r, it.was, now.value, it.ts)), (r) => runRule(scope, r, what(r as RecordRule), about));
}

/** A rule moved these numbers (teamRulesAmounts.ts): the rules that wait for one to come to its line. */
export async function cameToLine(scope: CollabScope, moved: readonly Moved[]): Promise<void> {
  const rules = await rulesFor(scope);
  for (const m of moved) {
    const t = (await sharedTables()).find((x) => x.appId === m.app && x.table === m.table), title = t && (await nameForAll(scope, t, m.now));
    if (!title) continue;
    const may = rulesOn(rules, m.app, m.table).filter((r) => isLine(r.when) && r.when.field === m.field && !onLine(r.when, m.was) && onLine(r.when, m.now[m.field]));
    await eachRule(may, (r) => runRule(scope, r, ["record", r.when.is, m.app, m.table, m.id, m.field, m.seq].join("\u0000"), { item: { app: m.app, key: recordKeyOf({ table: m.table, id: m.id }), title }, words: title, now: null, from: m.now }));
  }
}

export function resetRecordRulesForTests(): void { copies.clear(); resting.clear(); for (const d of doing.values()) clearTimeout(d.timer); doing.clear(); line = Promise.resolve(); }
