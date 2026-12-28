// The records that can go along with a copy of an app made in Builder (frame/CustomiseApp.tsx, docs/design/builder-carry.md, "With its
// records"). They are read with the person's own access, all of them or none: where the app shares its records with the workspace, the
// shared ones; otherwise the ones this person put in here. They go on as the app keeps them, and the Builder that takes them leaves out
// what does not belong in a copy (apps/builder/src/core/takeRecords.ts). Nothing read here is kept or logged.
import type { CollabScope, Context } from "@mini/types";
import { appWords, isFieldName, isRecordId } from "@mini/types/appRecords";
import { mayCopyTo } from "@mini/types/placeCopy";
import { timesHere } from "@mini/types/recordTimes";
import { api, req } from "../api/client";
import { rememberedKey, readSharing, roomKey } from "./appRecordsModel";
import type { CarryPlace } from "./carryApp";
import { parseCoreDoc, roomClosed, teamRoomPath } from "./coreRooms";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);

/** One list of an app: what its records are called, the field that names one, and those that hold a file. */
export interface CopyKind { table: string; one: string; many: string; title: string; files: readonly string[] }
export interface CopyList extends CopyKind { rows: Obj[] }
/** What a copy could take along. `refused`: they are shared, and not with this person. `failed`: they could not be read just now. `older`: the app does not say what its records are. */
export type CopyRecords = { state: "ready"; shared: boolean; lists: CopyList[] } | { state: "refused" } | { state: "failed" } | { state: "unopened" } | { state: "older" };

/** A copy with more than this is refused by Builder anyway (keptRows.ts `KEEP_MAX`), so it is said before the press. */
export const MOST_BYTES = 4 * 1024 * 1024;
/** How an app keeps its own records: `tb:<list>:<record>` (apps/builder/src/core/app/records.ts). */
const PREFIX = "tb:";
const AT_ONCE = 500;

/** Whether an app keeps records at all, by the names of its actions: all that the shell's own list of apps has of them. */
export const keepsRecords = (actions: unknown): boolean => Array.isArray(actions) && actions.some((a) => isObj(a) && typeof a.id === "string" && a.id.endsWith(".list.v1"));
/** The lists an app keeps, by its whole manifest, and whether it can share them and under which key. */
export function copyKinds(actions: unknown): { kinds: CopyKind[]; shares: boolean; key?: string } {
  const all = new Map((Array.isArray(actions) ? actions : []).flatMap((a) => (isObj(a) && typeof a.id === "string" ? [[a.id, a] as const] : [])));
  let shares = false, key: string | undefined;
  const kinds = [...all].flatMap(([id, list]): CopyKind[] => {
    const stem = /^(.+)\.list\.v1$/.exec(id)?.[1], said = isObj(list.output) ? list.output["x-record"] : undefined;
    if (!stem || !isObj(said) || !isObj(said.fields) || !isFieldName(said.table) || !isFieldName(said.title)) return [];
    const shared = all.get(`${stem}.change-shared.v1`), one = appWords(said.one), many = appWords(said.many);
    if (shared) { shares = true; key ??= roomKey(isObj(shared.output) ? shared.output["x-shared"] : undefined); }
    if (!one || !many) return [];
    return [{ table: said.table, one: lower(one), many: lower(many), title: said.title, files: Object.entries(said.fields).filter(([, t]) => t === "file" || t === "files").map(([f]) => f) }];
  });
  return { kinds, shares, ...(key ? { key } : {}) };
}
const lower = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1);

export interface CopyFrom { app: string; actions: unknown; /** The key its shared records are under, as its package says it. */ teamKey?: unknown; context: Context; /** Null in a personal workspace. */ scope: CollabScope | null }

/** Everything the app keeps here that this person may see. Never a part of it. */
export async function readForCopy(from: CopyFrom): Promise<CopyRecords> {
  const { kinds, shares, key: said } = copyKinds(from.actions), scope = from.scope && from.scope.kind !== "personal" ? from.scope : null;
  if (kinds.length === 0) return { state: "older" };
  try {
    if (scope && shares) {
      const key = roomKey(from.teamKey) ?? said ?? (await keyHere(from));
      // An app that never said where it shares: what it shows here may be the team's, so its own storage is not taken for all of it.
      if (!key) return { state: "unopened" };
      const sharing = await room(scope, from.app, `${key}.sharing`);
      if (sharing === "closed") return { state: "refused" };
      if (readSharing(sharing.entries).on) {
        if (sharing.can === "none") return { state: "refused" };
        const rooms = await Promise.all(kinds.map((k) => room(scope, from.app, `${key}.t-${k.table}`)));
        if (rooms.some((r) => r === "closed" || r.can === "none")) return { state: "refused" };
        return { state: "ready", shared: true, lists: kinds.map((k, i) => ({ ...k, rows: rowsOf((rooms[i] as Exclude<Room, "closed">).entries.map((e) => [e.id, e.value])) })) };
      }
    }
    const kept = await ownRows(from);
    return { state: "ready", shared: false, lists: kinds.map((k) => ({ ...k, rows: rowsOf([...kept].filter(([id]) => id.startsWith(`${PREFIX}${k.table}:`)).map(([id, v]) => [id.slice(PREFIX.length + k.table.length + 1), v])) })) };
  } catch { return { state: "failed" }; }
}

/** On this person's clock, as they see them in the app. The app's own examples are no records of anybody. */
const rowsOf = (all: readonly (readonly [string, unknown])[]): Obj[] => all.flatMap(([id, v]) => (isRecordId(id) && isObj(v) && v.demo !== true ? [{ ...timesHere(v), id }] : []));

type Room = "closed" | { entries: ReturnType<typeof parseCoreDoc>["entries"]; can?: unknown };
async function room(scope: CollabScope, app: string, name: string): Promise<Room> {
  const path = teamRoomPath(scope, app, name);
  if (!path) throw new Error("This workspace has no shared records.");
  try {
    const raw = await req<{ made?: { can?: unknown } } | null>("GET", path);
    return { entries: parseCoreDoc(raw).entries, can: raw?.made?.can };
  } catch (e) { if (roomClosed(e)) return "closed"; throw e; }
}

const kv = async <T,>({ app, context }: CopyFrom, asks: (call: (op: string, args: Obj) => Promise<Obj | null>) => Promise<T>): Promise<T> => {
  const at = { workspace: context.workspace, ...(context.account ? { account: context.account } : {}), ...(context.org ? { org: context.org } : {}) };
  const { token } = await api.appToken(app, { id: "records", instance: "records", context: at });
  return asks((op, args) => api.capAs<Obj | null>(token, "storage.kv", op, { ...args, expectedWorkspace: context.workspace }));
};
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((k): k is string => typeof k === "string") : []);
const keyHere = (from: CopyFrom) => kv(from, async (call) => {
  const [inUse, all] = await Promise.all([call("get", { key: "team/v1/in-use" }), call("list", { prefix: "team/v1/" })]);
  return rememberedKey(inUse?.value, strings(all?.keys));
});
const ownRows = (from: CopyFrom) => kv(from, async (call) => {
  const keys = strings((await call("list", { prefix: PREFIX }))?.keys), out = new Map<string, unknown>();
  for (let i = 0; i < keys.length; i += AT_ONCE) {
    const got = (await call("getMany", { keys: keys.slice(i, i + AT_ONCE) }))?.values;
    for (const [k, v] of Object.entries(isObj(got) ? got : {})) out.set(k, v);
  }
  return out;
});

// ------------------------------------------------------------------ may they go there?

/** Why records from here may not go to `place`, or "". `exportOff`: the organisation keeps what is its own where it is, or could not be asked. */
export function recordsStay(records: CopyRecords | null, from: Context | null, place: CarryPlace | undefined, exportOff: string): string {
  if (!records || !place) return "";
  if (records.state === "refused") return "The shared records are not shown to you, so they can’t go along.";
  if (records.state === "failed") return "The records could not be read, so they can’t go along now.";
  if (records.state === "unopened") return "Open the app here once, so that Mini finds its records.";
  if (records.state === "older") return "This version of the app doesn’t say what its records are, so they can’t go along.";
  if (!records.lists.some((l) => l.rows.length)) return "There are no records in it yet.";
  const may = mayCopyTo(from, place.context);
  if (may === "organisation") return "Records of a team stay in its organisation.";
  if (may !== "same" && exportOff) return exportOff;
  return tooMuch(records) ? "There are too many records to take along." : "";
}
const sizeOf = (records: Extract<CopyRecords, { state: "ready" }>): number => new TextEncoder().encode(JSON.stringify(records.lists.map((l) => l.rows))).length;
/** What Builder leaves out makes them smaller, so only what is far too much is refused here. */
const tooMuch = (records: Extract<CopyRecords, { state: "ready" }>): boolean => sizeOf(records) > MOST_BYTES * 1.5;

/** What the Builder that takes the app is given of them. */
export const recordsInput = (records: Extract<CopyRecords, { state: "ready" }>, from: Context): Obj => ({
  of: { workspace: from.workspace, ...(from.account ? { account: from.account } : {}), ...(from.org ? { org: from.org } : {}) },
  tables: records.lists.map((l) => ({ table: l.table, rows: l.rows })),
});

// ------------------------------------------------------------------ in words

const counted = (n: number, k: Pick<CopyKind, "one" | "many">): string => `${n.toLocaleString()} ${n === 1 ? k.one : k.many}`;
/** "42 repairs, like “Broken chair”", one for each list that has any. */
export const recordWords = (records: Extract<CopyRecords, { state: "ready" }>): string[] => records.lists.filter((l) => l.rows.length).map((l) => {
  const name = l.rows.map((r) => r[l.title]).find((v): v is string => typeof v === "string" && !!v.trim());
  return `${counted(l.rows.length, l)}${name ? `, like “${short(name)}”` : ""}`;
});
/** The same in one line: "42 repairs and 7 rooms". */
export const recordCount = (records: Extract<CopyRecords, { state: "ready" }>): string => {
  const all = records.lists.filter((l) => l.rows.length).map((l) => counted(l.rows.length, l));
  return all.length < 2 ? all.join("") : `${all.slice(0, -1).join(", ")} and ${all.at(-1)}`;
};
const short = (s: string): string => { const line = appWords(s, 200), all = [...line]; return all.length > 40 ? `${all.slice(0, 38).join("").trimEnd()}…` : line; };
/** How many files the records hold. They stay: a copy has no way to them. */
export const filesIn = (records: Extract<CopyRecords, { state: "ready" }>): number => records.lists.reduce((n, l) => n + l.rows.reduce((m, r) => m + l.files.reduce((k, f) => k + (Array.isArray(r[f]) ? r[f].length : r[f] ? 1 : 0), 0), 0), 0);

/** Teammates whose whole name is written in the app itself. That is part of the app, so it goes along with every copy. */
export function namedIn(texts: readonly string[], people: readonly string[]): string[] {
  const all = texts.join("\n").toLowerCase();
  const edge = (c: string | undefined) => !c || !/[\p{L}\p{N}]/u.test(c);
  const found = people.filter((p) => {
    const name = p.trim().toLowerCase();
    if (!/\S\s+\S/.test(name)) return false;
    for (let i = all.indexOf(name); i !== -1; i = all.indexOf(name, i + 1)) if (edge(all[i - 1]) && edge(all[i + name.length])) return true;
    return false;
  });
  return [...new Set(found)];
}
