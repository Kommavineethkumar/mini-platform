// Handing work over, for the records of the apps the team made in Builder (handRecordsLogic.ts has the rules): reading them, giving
// some to a teammate, and the way back. Each record is changed in its app's own room, with this person's own access and only while it
// still names whoever had it. What an app does with the name goes along by itself: its reminders, and work that repeats.
import type { CollabScope } from "@mini/types";
import { recordTimes } from "@mini/types/recordTimes";
import { isLevel } from "@mini/sdk/team-roles";
import { HostError, req } from "../api/client";
import { alongside, settled } from "./appRecordsModel";
import { sharedHere, type Shared } from "./appRecords";
import { parseCoreDoc, roomClosed, teamRoomPath, type CoreAnswer, type CoreOp } from "./coreRooms";
import type { Stayed } from "./handWork";
import { heldIn, holderFields, mayChange, swapped, type HeldRecord, type TableOf, type TableRead } from "./handRecordsLogic";
import { randomWord } from "./starterValues";

const session = `over-${randomWord(12)}`;
/** Tables read or changed side by side, how many changes one request takes, and how often a record is tried that others are changing too. */
const LANES = 6, AT_ONCE = 50, TRIES = 3;

const roomOf = (of: TableOf): string => `${of.key}.t-${of.kind.table}`;
async function readTable(scope: CollabScope, of: TableOf): Promise<TableRead> {
  const path = teamRoomPath(scope, of.kind.app, roomOf(of)), raw = path ? await req<{ made?: { can?: unknown } } | null>("GET", path) : null, can = raw?.made?.can;
  return { of, entries: parseCoreDoc(raw).entries, ...(raw?.made ? { can: isLevel(can) ? can : "view" } : {}) };
}
async function lanes<T>(all: readonly T[], each: (t: T) => Promise<void>): Promise<void> {
  const next = all[Symbol.iterator]();
  await Promise.all(Array.from({ length: Math.min(LANES, all.length) }, async () => { for (const t of next) await each(t); }));
}

/** The tables here that could name somebody. Made apps share with the whole workspace, so a project has none of its own. Null when nobody could be asked. */
export async function tablesHere(scope: CollabScope): Promise<Shared[] | null> {
  if (scope.kind !== "workspace" || !scope.account || !scope.orgId) return [];
  const all = await sharedHere({ scope, context: { workspace: scope.workspaceId, account: scope.account, org: scope.orgId } });
  return all?.filter((s) => holderFields(s.kind).length > 0) ?? null;
}
/** What is in them. `missed`: the apps that could not be read, by name. One this person may not see is none of theirs. */
export async function readTables(scope: CollabScope, of: readonly TableOf[]): Promise<{ read: TableRead[]; missed: string[] }> {
  const got = new Map<TableOf, TableRead>(), missed = new Set<string>();
  await lanes(of, async (t) => { try { got.set(t, await readTable(scope, t)); } catch (e) { if (!roomClosed(e)) missed.add(t.kind.appName); } });
  return { read: of.flatMap((t) => got.get(t) ?? []), missed: [...missed] };
}

// ------------------------------------------------------------------ changing them

type Why = Stayed["why"];
interface Took { fields: Record<string, unknown> }
/** Change records of one table by `make`, which says what to put in and is null for one that stays. What came of each, by id. */
async function change(scope: CollabScope, of: TableOf, ids: readonly string[], make: (id: string, value: Record<string, unknown>) => Record<string, unknown> | null, came: (id: string, what: Took | Why) => void): Promise<void> {
  const path = teamRoomPath(scope, of.kind.app, roomOf(of), "/ops"), me = scope.self?.id ?? "";
  let todo = [...ids];
  for (let turn = 0; turn < TRIES && todo.length; turn++) {
    const ops: { op: CoreOp; fields: Record<string, unknown> }[] = [], again: string[] = [];
    try {
      const { entries, can } = await readTable(scope, of), times = recordTimes(), now = new Map(entries.map((e) => [e.id, e]));
      for (const id of todo) {
        const kept = now.get(id), e = kept && settled(kept, of);
        if (!e?.value || typeof e.value !== "object") { came(id, "gone"); continue; }
        if (!mayChange(can, e, me)) { came(id, "refused"); continue; }
        // Its other times go back as they came, whoever wrote them (sdk/types/recordTimes.ts).
        times.here(id, kept?.value as Record<string, unknown>);
        const was = e.value as Record<string, unknown>, fields = make(id, was);
        if (!fields) came(id, "moved"); else ops.push({ op: { op: "set", id, value: times.sent(id, { ...was, ...fields, ...alongside(fields, of.moved) }), ifSeq: e.seq }, fields });
      }
    } catch (e) { for (const id of todo) came(id, whyNot(e)); return; }
    for (let i = 0; i < ops.length; i += AT_ONCE) {
      const part = ops.slice(i, i + AT_ONCE);
      try {
        const r = path ? await req<Partial<CoreAnswer> | null>("POST", path, { session, ops: part.map((p) => p.op) }) : null, no = new Map((r?.rejected ?? []).map((x) => [x.i, x.code])), yes = new Set((r?.applied ?? []).map((x) => x.i));
        part.forEach((p, n) => {
          if (yes.has(n)) came(p.op.id, { fields: p.fields });
          else if (no.get(n) === "conflict") again.push(p.op.id);
          else came(p.op.id, no.has(n) ? "refused" : "lost");
        });
      } catch (e) { for (const p of part) came(p.op.id, whyNot(e)); }
    }
    todo = again;
  }
  // Somebody changes them all the time: that is theirs to finish.
  for (const id of todo) came(id, "moved");
}
const whyNot = (e: unknown): Why => (roomClosed(e) || (e instanceof HostError && e.status >= 400 && e.status < 500) ? "refused" : "lost");

/** A record that has another name in it now: what the fields said and what they say. */
export interface GivenRecord { of: TableOf; id: string; title: string; fields: readonly { name: string; was: unknown; now: unknown }[] }
const byTable = <T extends { of: TableOf }>(all: readonly T[]): T[][] => [...all.reduce((m, r) => m.set(r.of, [...(m.get(r.of) ?? []), r]), new Map<TableOf, T[]>()).values()];

/** Put `to` where a record names the person. `step`: one more was dealt with. */
export async function giveRecords(scope: CollabScope, records: readonly HeldRecord[], isThem: (name: string) => boolean, to: string, step: () => void): Promise<{ given: GivenRecord[]; stayed: Stayed[] }> {
  const given = new Map<HeldRecord, GivenRecord>(), stayed: Stayed[] = [];
  await lanes(byTable(records), async (list) => {
    const of = list[0].of, mine = new Map(list.map((r) => [r.id, r])), was = new Map<string, Record<string, unknown>>();
    await change(scope, of, [...mine.keys()], (id, value) => {
      const next = Object.fromEntries((mine.get(id)?.fields ?? []).flatMap((f) => { const v = swapped(value[f], isThem, to); return v === null ? [] : [[f, v]]; }));
      was.set(id, value);
      return Object.keys(next).length ? next : null;
    }, (id, what) => {
      const r = mine.get(id);
      if (!r) return;
      if (typeof what === "string") stayed.push({ title: r.title, why: what });
      else given.set(r, { of, id, title: r.title, fields: Object.entries(what.fields).map(([name, now]) => ({ name, was: was.get(id)?.[name], now })) });
      step();
    });
  });
  return { given: records.flatMap((r) => given.get(r) ?? []), stayed };
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
/** Put back the name each of them had, where nobody has put another in since. What stays, by title. */
export async function takeRecordsBack(scope: CollabScope, given: readonly GivenRecord[]): Promise<{ left: string[]; lost: boolean }> {
  const left: string[] = [];
  let lost = false;
  await lanes(byTable(given), async (list) => {
    const mine = new Map(list.map((r) => [r.id, r]));
    await change(scope, list[0].of, [...mine.keys()], (id, value) => {
      const back = (mine.get(id)?.fields ?? []).filter((f) => same(value[f.name], f.now));
      return back.length ? Object.fromEntries(back.map((f) => [f.name, f.was])) : null;
    }, (id, what) => { if (typeof what === "string") { left.push(mine.get(id)?.title ?? ""); lost ||= what === "lost"; } });
  });
  return { left, lost };
}

/** The records of these tables that name somebody. */
export const heldBy = (tables: readonly TableRead[], isThem: (name: string) => boolean, me: string): HeldRecord[] =>
  tables.flatMap((t) => heldIn(t, isThem, me)).sort((a, b) => a.of.kind.appName.localeCompare(b.of.kind.appName));
