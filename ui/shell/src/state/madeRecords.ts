// The records of apps made in Builder that a workspace shares, as Mini's window reads and changes them (docs/design/made-app-links.md).
// What a table keeps comes from the app's own declaration (sdk/js/src/madeRecords.ts), and a change is written as the person, into the
// room the app itself keeps the record in. It asks for nothing the person could not do in the app: a viewer gets the Portal's no.
import type { CollabScope, Context } from "@mini/types";
import type { CoreEntry } from "@mini/types/coreRoom";
import { recordOfKey, recordsRoom, type RecordAt } from "@mini/types/recordLinks";
import type { RecordFields, RecordSet } from "@mini/types/sharedItem";
import { changesFor, type MadeAction, type MadeTable, madeTables, tableOf } from "@mini/sdk/madeRecords";
import { api } from "../api/client";
import { scopeFor } from "./collabScope";
import { readTeamRoom, roomClosed, writeTeamRoom } from "./coreRooms";
import { workspaceOf } from "./savedSets";
import { randomWord } from "./starterValues";
import { contexts, eventTaps } from "./store";

export type SharedTable = MadeTable & { team: string };
const session = `records-${randomWord(12)}`;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

let known: Promise<SharedTable[]> | null = null;
eventTaps.add((ev) => { if (ev.type === "apps.changed" || ev.type === "events.lagged") known = null; });
/** Every table that an app here shares with its workspace. */
export function sharedTables(): Promise<SharedTable[]> {
  known ??= api.actions().then((list) => madeTables(list as unknown as MadeAction[]).filter((t): t is SharedTable => !!t.team));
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
export async function readRecord(scope: CollabScope, table: SharedTable, id: string): Promise<(CoreEntry & { value: Record<string, unknown> }) | null> {
  const e = (await readTeamRoom(scope, table.appId, recordsRoom(table.team, table.table))).find((x) => x.id === id);
  return e && isObj(e.value) ? { ...e, value: e.value } : null;
}

const same = (a: unknown, b: unknown): boolean => (a ?? null) === (b ?? null);
/** Change fields of one record. `fields` may come from an app or a teammate's rule: each is held to what the table declares. */
export async function setRecord(scope: CollabScope, app: string, key: string, fields: RecordFields, expect?: RecordFields): Promise<RecordSet> {
  const no = (why: string, moved?: true): RecordSet => ({ ok: false, why, ...(moved ? { moved } : {}) });
  try {
    const at = await recordAt(app, key);
    if (!at) return no("This app does not share its records with the workspace.");
    const { table, on } = at, emptied = Object.keys(fields).filter((f) => fields[f] === null), rest = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== null));
    const set = Object.keys(rest).length ? changesFor(table, rest) : {};
    if (!set || !emptied.every((f) => f !== table.title && table.fields.some((x) => x.name === f))) return no(`${table.app} has no such field in its ${table.many}.`);
    if (!scope.capabilities.canWrite) return no("You can look at this and not change it.");
    // A teammate may save the same record in between: it is read again, and only what is asked for is set.
    for (let tries = 0; tries < 3; tries++) {
      const now = await readRecord(scope, table, on.id);
      if (!now) return no(`This ${table.one} is not there any more.`);
      if (expect && !Object.entries(expect).every(([f, v]) => same(now.value[f], v))) return no(`Somebody has changed this ${table.one} since.`, true);
      const was = Object.fromEntries(Object.keys(fields).map((f) => { const v = now.value[f]; return [f, typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? v : null]; }));
      if (Object.keys(fields).every((f) => same(now.value[f], fields[f]))) return { ok: true, was };
      const value: Record<string, unknown> = { ...now.value, ...set };
      for (const f of emptied) delete value[f];
      const r = await writeTeamRoom(scope, table.appId, recordsRoom(table.team, table.table), session, [{ op: "set", id: on.id, value, ifSeq: now.seq }]);
      if (r?.applied.length) return { ok: true, was };
    }
    return no(`Somebody is changing this ${table.one} right now. Try again.`, true);
  } catch (e) {
    return no(roomClosed(e) ? "You can look at this and not change it." : "Mini could not reach your team. Try again.");
  }
}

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
