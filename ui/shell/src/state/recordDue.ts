// Records of made apps that are due, told to each person who should hear of them, once (docs/design/made-app-due-dates.md). The Mini of
// that person tells: whose it is comes from the record, which days count from the app's declaration (sdk/js/src/recordDue.ts). Before it
// says anything it writes in the workspace that this person was told, and only one of their devices can write that. What it says is one
// of Mini's own reminders, which waits until it is answered and opens the record.
import type { CollabScope, MiniEvent } from "@mini/types";
import type { CoreEntry } from "@mini/types/coreRoom";
import { recordKeyOf, recordsRoom } from "@mini/types/recordLinks";
import { REMIND_ACTION } from "@mini/types/remindMe";
import { joinedFrom } from "@mini/sdk/joinedRecords";
import { type Due, dueTitle, duesOf, dueWords, isLead, type Lead, LEADS, markOf, type Person, tellTimes, usualLead, whoHears } from "@mini/sdk/recordDue";
import { api } from "../api/client";
import { membersIn } from "./firstDayStore";
import { readCoreRoom, readTeamRoom, roomClosed, writeCoreRoom } from "./coreRooms";
import { appReaches } from "./inboxApps";
import { bareId, teamOfRow } from "./itemDiscussions";
import { asNow, recordAt, readRecord, recordScope, type SharedTable, sharedTables } from "./madeRecords";
import { openAbout } from "./reminderOpen";
import { DUE_ID, NOTICE_MS } from "./reminderTimersModel";
import { placePath } from "./starters";
import { randomWord } from "./starterValues";
import { contexts, toast } from "./store";

const session = `due-${randomWord(12)}`;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const DAY = 86_400_000, dayNo = (t: number): number => Math.floor(t / DAY);

// ---- what a person was told of, and when they want to hear

/** `told`: a mark for each due date they heard of, with the day nobody needs it any more. `leads`: what they chose for a record. */
interface Told { seq: number; told: Record<string, number>; leads: Record<string, Lead> }
const TOLD_MAX = 400, LEADS_MAX = 300;
const numbers = (v: unknown, ok: (n: unknown) => boolean): Record<string, number> => Object.fromEntries(Object.entries(isObj(v) ? v : {}).filter(([k, n]) => /^[0-9a-z]{1,16}$/.test(k) && ok(n))) as Record<string, number>;
function readTold(e: CoreEntry | undefined): Told {
  const v = isObj(e?.value) ? e.value : {};
  return { seq: e?.seq ?? 0, told: numbers(v.told, Number.isInteger), leads: numbers(v.leads, isLead) as Record<string, Lead> };
}
const entryOf = (scope: CollabScope): string => `due-${scope.self?.id}`;
/** Someone who may only look can't write in the workspace, so what they were told is kept on this computer. */
const HERE = "mini.due.told";
const local = (scope: CollabScope): boolean => !scope.capabilities.canWrite;
const localKey = (scope: CollabScope): string => `${HERE}.${scope.key}.${scope.self?.id}`;
const kept = new Map<string, Told>();

async function toldOf(scope: CollabScope, anew = false): Promise<Told> {
  const had = kept.get(scope.key);
  if (had && !anew) return had;
  let now: Told;
  if (local(scope)) {
    try { now = readTold({ value: JSON.parse(localStorage.getItem(localKey(scope)) ?? "null") } as CoreEntry); } catch { now = readTold(undefined); }
  } else now = readTold((await readCoreRoom(scope, "told"))?.entries.find((e) => e.id === entryOf(scope)));
  kept.set(scope.key, now);
  return now;
}
/** Changes it as it is now, whatever another device wrote in between. `change` answers null when there is nothing left to do. */
async function changeTold<T>(scope: CollabScope, change: (now: Told) => { next: Pick<Told, "told" | "leads">; out: T } | null): Promise<T | null> {
  for (let tries = 0; tries < 4; tries++) {
    const now = await toldOf(scope, tries > 0), did = change(now);
    if (!did) return null;
    const today = dayNo(Date.now()), told = Object.fromEntries(Object.entries(did.next.told).filter(([, until]) => until >= today).slice(-TOLD_MAX)), leads = Object.fromEntries(Object.entries(did.next.leads).slice(-LEADS_MAX));
    const value = { v: 1, told, leads };
    if (local(scope)) {
      try { localStorage.setItem(localKey(scope), JSON.stringify(value)); } catch { /* until this window closes */ }
      kept.set(scope.key, { seq: 0, told, leads });
      return did.out;
    }
    const mine = (await writeCoreRoom(scope, "told", session, [{ op: "set", id: entryOf(scope), value, ifSeq: now.seq }]))?.applied[0];
    if (mine) { kept.set(scope.key, { seq: mine.seq, told, leads }); return did.out; }
  }
  throw new Error("Another of your devices is changing this. Try again.");
}

// ---- the records that are due

interface Open { id: string; value: Record<string, unknown>; dues: Due[]; by: string; at: number }
/** What each shared table had when it was last read. The feed says when to read it again. */
const seen = new Map<string, { open: Open[]; read: number }>();
const REREAD_MS = 12 * 3_600_000;
const tableKey = (scope: CollabScope, app: string, room: string): string => `${scope.key} ${app}/${room}`;

/** Something changed that may change whom to tell. False when it is nothing to do with that. */
export function dueHeard(ev: MiniEvent): boolean {
  if (ev.type !== "portal.collab.ops") { seen.clear(); kept.clear(); return true; }
  const at = isObj(ev.scope) ? ev.scope : {}, target = isObj(ev.target) ? String(ev.target.id) : "";
  if (at.kind !== "workspace") return false;
  const scope = teamOfRow({ account: String(ev.account), org: String(ev.orgId), note: { workspaceId: String(at.workspaceId), projectId: null } as never });
  if (!scope) return false;
  if (target === "core/told") { if (ev.mine === true) kept.delete(scope.key); return false; }
  if (target.endsWith(".sharing")) { for (const k of [...seen.keys()]) if (k.startsWith(`${scope.key} ${target.slice(0, -"sharing".length)}`)) seen.delete(k); return true; }
  seen.delete(`${scope.key} ${target}`);
  return true;
}
/** Every workspace of a team this person is in, also where they may only look. */
function* workspaces(): Generator<CollabScope> {
  for (const a of contexts.peek()?.accounts ?? []) for (const o of a.orgs) for (const w of o.workspaces) {
    const s = teamOfRow({ account: a.id, org: o.id, note: { workspaceId: w.id, projectId: null } as never });
    if (s?.self && s.kind === "workspace") yield s;
  }
}
async function openIn(scope: CollabScope, t: SharedTable): Promise<Open[]> {
  const room = recordsRoom(t.team, t.table), key = tableKey(scope, t.appId, room), had = seen.get(key);
  if (had && Date.now() - had.read < REREAD_MS) return had.open;
  // Not theirs to see: then it is not theirs to hear of either.
  const entries = await readTeamRoom(scope, t.appId, room).catch((e: unknown) => { if (roomClosed(e)) return []; throw e; });
  const open = entries.map((e) => asNow(t, e)).flatMap((e): Open[] => { const dues = duesOf(t, e.value); return dues.length && isObj(e.value) ? [{ id: e.id, value: e.value, dues, by: e.by, at: e.at }] : []; });
  seen.set(key, { open, read: Date.now() });
  return open;
}
const peopleIn = async (scope: CollabScope): Promise<Person[]> => (await membersIn(scope, placePath(scope))).map((m) => ({ id: m.userId, name: m.name }));
const markOfRecord = (t: SharedTable, id: string): string => markOf(t.appId, t.table, id);
/** The ids a record is known by: its own, then those of the ones that were joined into it. */
const idsOf = (r: { id: string; value: unknown }): string[] => [r.id, ...joinedFrom(r.value)];
/** What a person chose for a record, or for one that was joined into it. The one that stayed goes first, then the one that wants to hear. */
function choiceOf(had: Told, t: SharedTable, r: { id: string; value: unknown }): Lead | undefined {
  const [own, ...others] = idsOf(r).map((id) => had.leads[markOfRecord(t, id)]);
  return own ?? others.find((x) => x !== undefined && x >= 0) ?? others.find((x) => x !== undefined);
}

/** One date of a record, by the first name its field had: an app that calls the field something else later does not say it again. */
const markOfDue = (t: SharedTable, id: string, due: Due, lead: Lead): string => markOf(t.appId, t.table, id, t.moved?.[due.field]?.at(-1) ?? due.field, due.value, lead);

interface Tell { mark: string; until: number; t: SharedTable; id: string; title: string; words: string }

let looking: Promise<number | null> | null = null, again = false;
/** Tell this person what is due now, in every workspace of theirs. Answers when to look next, or null for nothing in sight. */
export function tellDue(): Promise<number | null> {
  if (looking) { again = true; return looking; }
  looking = (async () => {
    let next: number | null;
    do { again = false; next = await look(); } while (again);
    return next;
  })().finally(() => { looking = null; });
  return looking;
}
async function look(): Promise<number | null> {
  const tables = await sharedTables();
  let next: number | null = null;
  for (const scope of tables.length ? workspaces() : []) {
    const n = await inPlace(scope, tables).catch(() => null);
    if (n !== null && (next === null || n < next)) next = n;
  }
  return next;
}
async function inPlace(scope: CollabScope, tables: readonly SharedTable[]): Promise<number | null> {
  const me = scope.self?.id, now = Date.now();
  let next: number | null = null, people: Person[] | null = null;
  const tells: Tell[] = [];
  for (const t of tables) {
    // One app that cannot be read now does not keep the others waiting.
    const open = await openIn(scope, t).catch((): Open[] => []);
    if (!open.length) continue;
    const mine = await toldOf(scope);
    for (const r of open) {
      const chose = choiceOf(mine, t, r);
      for (const due of r.dues) {
        const lead = chose ?? usualLead(due), when = tellTimes(due, lead);
        if (!when || now >= when.until) continue;
        if (now < when.from) { if (next === null || when.from < next) next = when.from; continue; }
        const mark = markOfDue(t, r.id, due, lead);
        // Whoever wrote it a moment ago, with the day it is due in front of them, knows.
        if (idsOf(r).some((id) => markOfDue(t, id, due, lead) in mine.told) || (r.by === me && r.at >= when.from)) continue;
        people ??= await peopleIn(scope);
        // Their own choice for a record goes before what they chose of the whole app ("Nothing").
        if (chose === undefined && !(appReaches(scope, t.appId) && whoHears(t, r.value, people).some((p) => p.id === me))) continue;
        tells.push({ mark, until: dayNo(when.until) + 1, t, id: r.id, title: dueTitle(t, r.value), words: dueWords(due, new Date(now)) });
      }
    }
  }
  if (!tells.length) return next;
  const left = await changeTold(scope, (had) => {
    const news = tells.filter((x) => !(x.mark in had.told));
    return news.length ? { next: { told: { ...had.told, ...Object.fromEntries(news.map((x) => [x.mark, x.until])) }, leads: had.leads }, out: news } : null;
  });
  if (left) await say(scope, left);
  return next;
}

// ---- saying it

/** This many of one app at once are one notice. */
const MANY = 4;
async function say(scope: CollabScope, tells: readonly Tell[]): Promise<void> {
  const here = scope.key === placeInFront() ? "" : `, ${scope.label.workspace || "another workspace"}`;
  for (const t of new Set(tells.map((x) => x.t.appId))) {
    const all = tells.filter((x) => x.t.appId === t), app = all[0]?.t.app ?? "";
    // One record with two dates that are due is said once, by the first.
    const each = all.filter((x, i) => all.findIndex((y) => y.id === x.id && y.t.table === x.t.table) === i);
    if (each.length < MANY) for (const x of each) await notice(scope, x.mark, `${x.title}, ${x.words} (${app}${here})`, t, { sharedItem: recordKeyOf({ table: x.t.table, id: x.id }) });
    else await notice(scope, markOf(...each.map((x) => x.mark)), `${each.length} things in ${app}${here}: ${each.slice(0, 3).map((x) => `${x.title}, ${x.words}`).join("; ")}, and ${each.length - 3} more`, t, {});
  }
}
const placeInFront = (): string | undefined => {
  const at = contexts.peek()?.active, s = at?.workspace && at.account && at.org ? teamOfRow({ account: at.account, org: at.org, note: { workspaceId: at.workspace, projectId: null } as never }) : null;
  return s?.key;
};
/** As one of Mini's own reminders. Without Platform tools it is a message in this window. */
async function notice(scope: CollabScope, mark: string, text: string, app: string, params: Record<string, unknown>): Promise<void> {
  const about = { app, params, workspace: `${scope.account}/${bareId(scope.workspaceId)}` };
  const r = await api.invoke({ action: REMIND_ACTION, input: { id: `${DUE_ID}${mark}`, text: text.slice(0, 300), at: new Date(Date.now() + 1_000).toISOString(), about } }).catch(() => null);
  if (r?.status !== "ok") toast(text, { icon: "bell", ttl: NOTICE_MS, private: true, action: "Open", onAction: () => { openAbout(about); } });
}

// ---- a person's own choice for one record

export interface RemindersOf {
  title: string; app: string;
  /** Each date that is ahead or just past, in words. */
  dues: string[];
  /** Who hears without having asked, this person among them. */
  hears: Person[]; mine: boolean;
  lead: Lead;
  /** The choices whose time has come for every date of it: nothing is left to say then. */
  over: Lead[];
  /** Kept on this computer only: this person may not change anything in the workspace. */
  here: boolean;
}
/** What the dialog shows. Null when the record is gone or has no such date any more. */
export async function remindersOf(from: CollabScope, app: string, key: string): Promise<RemindersOf | null> {
  const scope = recordScope(from), at = scope && (await recordAt(app, key)), e = at && (await readRecord(scope, at.table, at.on.id));
  if (!scope || !at || !e) return null;
  const dues = duesOf(at.table, e.value);
  if (!dues.length) return null;
  const sure = dues.some((d) => d.sure), hears = sure ? whoHears(at.table, e.value, await peopleIn(scope)) : [], mine = appReaches(scope, app) && hears.some((p) => p.id === scope.self?.id);
  const chose = choiceOf(await toldOf(scope, true), at.table, e), now = new Date();
  return {
    title: dueTitle(at.table, e.value), app: at.table.app, dues: dues.map((d) => dueWords(d, now)), hears, mine, lead: chose ?? (mine ? 0 : -1), here: local(scope),
    over: LEADS.filter((lead) => lead >= 0 && dues.every((d) => (tellTimes(d, lead)?.from ?? 0) <= now.getTime())),
  };
}
/** Kept for this person on every device of theirs. What is due by then already is in front of them as they choose, so it is not said again. */
export async function setLead(from: CollabScope, app: string, key: string, lead: Lead): Promise<void> {
  const scope = recordScope(from), at = scope && (await recordAt(app, key)), e = at && (await readRecord(scope, at.table, at.on.id));
  if (!scope || !at || !e) throw new Error("This record is not there any more.");
  const { table: t } = at, mark = markOfRecord(t, e.id), now = Date.now();
  const known = duesOf(t, e.value).flatMap((d) => { const w = tellTimes(d, lead); return w && now >= w.from ? [[markOfDue(t, e.id, d, lead), dayNo(w.until) + 1]] : []; });
  await changeTold(scope, (had) => { const { [mark]: _, ...rest } = had.leads; return { next: { told: { ...had.told, ...Object.fromEntries(known) }, leads: { ...rest, [mark]: lead } }, out: true }; });
}
/** For tests: what was read is forgotten. */
export function forgetDue(): void { seen.clear(); kept.clear(); }
