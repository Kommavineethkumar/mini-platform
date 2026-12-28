// Reads the records of apps made in Builder for the launcher's search (recordFind.ts says what is made of them). What the workspace shares
// is read from its rooms with the person's own access, so the Portal decides what they find, and read again at each opening: a table that
// is not theirs to see any more is gone from the list with what was held of it. Their own records are asked of each app's list
// action, without the words typed. Nothing read here is stored or logged.
import { ARCHIVED } from "@mini/types/archivedRecords";
import type { ActionInfo, CollabScope, Context, MiniEvent } from "@mini/types";
import type { CoreEntry } from "@mini/types/coreRoom";
import { recordsRoom } from "@mini/types/recordLinks";
import { madeTables, recordName, type MadeAction, type MadeTable } from "@mini/sdk/madeRecords";
import { api, req } from "../api/client";
import { parseCoreDoc, readTeamRoom, roomClosed, teamRoomPath } from "./coreRooms";
import { eventIn } from "./itemDiscussions";
import { afterRead, type Held } from "./itemDiscussionsLogic";
import { lettingGo } from "./letGo";
import { asNow, named } from "./madeRecords";
import { recordRow, type FoundRecord, type ListState, type RecordList, type RecordRow } from "./recordFind";
import { eventTaps } from "./store";

/** An app that may be looked in, by the view that opens its records. */
export interface MadeApp { appId: string; view: string; tables: MadeTable[] }
/** The made apps among `apps` that keep records. */
export function madeApps(apps: readonly { appId: string; view?: string }[], actions: readonly ActionInfo[]): MadeApp[] {
  const tables = madeTables(actions as unknown as MadeAction[]).map(named);
  return apps.flatMap(({ appId, view }) => { const own = tables.filter((t) => t.appId === appId); return view && own.length ? [{ appId, view, tables: own }] : []; });
}

/** Rooms and apps read at once, the pages of one app's list (the ones changed last come first), and how long several changes are told as one. */
const LANES = 4, OWN_LANES = 3, PAGE = 200, PAGES = 5, TELL_MS = 120, /** A made app may have to start first. */ OWN_MS = 10_000, ROOMS_KEPT = 60;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
export const listKey = (t: Pick<MadeTable, "appId" | "table">): string => `${t.appId} ${t.table}`;

/** What this window holds of the rooms of the workspace in front, so that the next opening asks only for what is new. */
const rooms = new Map<string, Held<CoreEntry>>();
let roomsOf = "";
/** The person's own records as they were asked for in this opening. */
let own: { of: string; lists: Map<string, { usesTeam: boolean; records: FoundRecord[] }> } = { of: "", lists: new Map() };
/** Mini was locked, or the person is somewhere else. */
export function forgetFound(): void { rooms.clear(); roomsOf = ""; own = { of: "", lists: new Map() }; }

/** An example the app came with is nobody's record. */
const real = (e: CoreEntry): CoreEntry | null => (isObj(e.value) && e.value.demo !== true ? e : null);
async function readRoom(scope: CollabScope, app: string, room: string): Promise<ReadonlyMap<string, CoreEntry>> {
  const key = `${app}/${room}`, was = rooms.get(key), since = was?.head ?? 0, path = teamRoomPath(scope, app, room, "", since ? { since: String(since) } : {});
  if (!path) return new Map();
  try {
    const doc = parseCoreDoc(await req<unknown>("GET", path)), now = afterRead(rooms.get(key) ?? { head: 0, entries: new Map() }, since, doc, real);
    if (roomsOf === scope.key) {
      rooms.delete(key);
      rooms.set(key, now);
      for (const k of rooms.keys()) { if (rooms.size <= ROOMS_KEPT) break; rooms.delete(k); }
    }
    return now.entries;
  } catch (e) { if (roomClosed(e)) rooms.delete(key); throw e; }
}

export interface Found { lists: ReadonlyMap<string, RecordList>; rows: readonly RecordRow[]; /** Every list has been read, or could not be. */ settled: boolean; /** The apps with a list that could not be read at all. */ failed: readonly string[] }
export const NONE_FOUND: Found = { lists: new Map(), rows: [], settled: true, failed: [] };
export interface RecordSearch { stop: () => void; again: () => void }

/**
 * Starts reading, and tells `on` of everything found so far as it comes and changes. `scope`: the workspace whose shared records are
 * looked in, null in a personal one. `opening`: what the person's own are believed for.
 */
export function searchRecords(apps: readonly MadeApp[], scope: CollabScope | null, context: Context | undefined, opening: string, on: (f: Found) => void): RecordSearch {
  interface Slot { app: MadeApp; t: MadeTable; own: ListState; usesTeam: boolean; mine: readonly FoundRecord[]; team: ListState; /** Changed while it was being read. */ late?: boolean; shared: readonly FoundRecord[]; teamRows?: RecordRow[]; ownRows?: RecordRow[] }
  const here = scope?.key ?? "";
  if (roomsOf !== here) { rooms.clear(); roomsOf = here; }
  if (own.of !== opening) own = { of: opening, lists: new Map() };
  const slots: Slot[] = apps.flatMap((app) => app.tables.map((t): Slot => {
    const known = own.lists.get(listKey(t));
    return { app, t, own: known ? "ready" : "reading", usesTeam: known?.usesTeam ?? false, mine: known?.records ?? [], team: scope && t.team ? "reading" : "closed", shared: [] };
  }));
  let live = true, telling: ReturnType<typeof setTimeout> | undefined;
  const asked = lettingGo(api.invoke, OWN_MS);

  const tellNow = () => {
    telling = undefined;
    if (!live) return;
    const names = new Map<string, Map<string, string>>();
    const linked = (app: string) => (id: string): string | undefined => {
      let of = names.get(app);
      if (!of) { of = new Map(slots.filter((s) => s.app.appId === app).flatMap((s) => s.shared.map((r) => [r.id, recordName(s.t, r.value)] as const))); names.set(app, of); }
      return of.get(id);
    };
    const rows = slots.flatMap((s) => {
      s.teamRows ??= s.shared.map((r) => recordRow(s.t, r, "team", s.app.view, linked(s.app.appId)));
      // The app's list action names what a link goes to.
      s.ownRows ??= s.mine.map((r) => recordRow(s.t, r, s.usesTeam ? "copy" : "own", s.app.view, () => undefined));
      // A copy waits until it is known that the workspace cannot be asked. A record that both have is the one everybody sees.
      const there = new Set(s.shared.map((r) => r.id)), mine = s.usesTeam && s.team !== "away" ? [] : s.ownRows;
      return [...s.teamRows, ...mine.filter((r) => !there.has(r.id))];
    });
    const missed = (s: Slot) => s.own === "away" || (s.team === "away" && !s.usesTeam) || (s.team === "away" && s.usesTeam && !s.mine.length);
    on({
      lists: new Map(slots.map((s) => [listKey(s.t), { t: s.t, own: s.own, usesTeam: s.usesTeam, team: s.team }])), rows,
      settled: slots.every((s) => s.own !== "reading" && s.team !== "reading"), failed: [...new Set(slots.filter(missed).map((s) => s.app.appId))],
    });
  };
  const tell = () => { telling ??= setTimeout(tellNow, TELL_MS); };

  // ---- what the workspace shares
  const setTeam = (s: Slot, team: ListState, shared: readonly FoundRecord[]) => {
    s.team = team; s.shared = shared;
    // A link says the name of what it goes to, which may be in this list.
    for (const o of slots) if (o.app === s.app) o.teamRows = undefined;
    if (team === "ready" || team === "closed") dropCopy(s);
    tell();
  };
  /** What the app had of shared records is a copy: it stands only while the workspace cannot be asked. */
  const dropCopy = (s: Slot) => { if (s.usesTeam && s.mine.length) { s.mine = []; s.ownRows = undefined; } };
  const readTable = async (s: Slot): Promise<void> => {
    if (!scope || !s.t.team) return;
    try {
      const entries = await readRoom(scope, s.app.appId, recordsRoom(s.t.team, s.t.table));
      if (live) setTeam(s, "ready", [...entries.values()].map((e) => ({ id: e.id, value: asNow(s.t, e).value as Record<string, unknown>, at: e.at })));
      if (live && s.late) { s.late = false; await readTable(s); }
    } catch (e) { if (live) setTeam(s, roomClosed(e) ? "closed" : "away", []); }
  };
  /** Whether an app shares anything comes first: what is left in its rooms after its people stopped is nobody's to find. */
  const readApp = async (app: MadeApp): Promise<void> => {
    const mine = slots.filter((s) => s.app === app && s.t.team), key = mine[0]?.t.team;
    if (!scope || !key) return;
    let shares: boolean;
    try { shares = (await readTeamRoom(scope, app.appId, `${key}.sharing`)).some((e) => e.id === "sharing" && isObj(e.value) && e.value.on === true); }
    catch (e) { if (live) for (const s of mine) setTeam(s, roomClosed(e) ? "closed" : "away", []); return; }
    if (!live) return;
    if (!shares) for (const s of mine) { rooms.delete(`${app.appId}/${recordsRoom(key, s.t.table)}`); setTeam(s, "closed", []); }
    else await Promise.all(mine.map(readTable));
  };

  // ---- the person's own
  const readOwn = async (s: Slot): Promise<void> => {
    try {
      const records: FoundRecord[] = [];
      let usesTeam = false;
      for (let page = 0; page < PAGES && live; page++) {
        const r = await asked.invoke({ action: s.t.list, input: { limit: PAGE, skip: page * PAGE, sort: "updatedAt", descending: true, [ARCHIVED]: true }, ...(context ? { context } : {}) });
        const out = r.status === "ok" && isObj(r.output) ? r.output : null;
        if (!out || !Array.isArray(out.items)) throw new Error("no list");
        usesTeam ||= typeof out.note === "string" && !!out.note;
        for (const v of out.items) if (isObj(v) && typeof v.id === "string" && v.demo !== true) records.push({ id: v.id, value: v, at: typeof v.updatedAt === "number" ? v.updatedAt : 0 });
        if (out.items.length < PAGE) break;
        // Of what is shared the workspace has all of it: the first page is enough for when it is out of reach.
        if (usesTeam) break;
      }
      if (!live) return;
      Object.assign(s, { own: "ready", usesTeam, mine: usesTeam && !s.t.team ? [] : records, ownRows: undefined });
      if (own.of === opening) own.lists.set(listKey(s.t), { usesTeam, records: [...s.mine] });
      if (s.team === "ready" || s.team === "closed") dropCopy(s);
    } catch { if (live) s.own = "away"; }
    if (live) tell();
  };

  const lanes = <T>(n: number, queue: T[], work: (x: T) => Promise<void>) => { for (let i = 0; i < n; i++) void (async () => { for (let x = queue.shift(); x !== undefined && live; x = queue.shift()) await work(x); })(); };
  const start = (fresh: boolean) => {
    if (fresh) for (const s of slots) { if (s.own === "away") s.own = "reading"; if (s.team === "away") s.team = "reading"; }
    lanes(LANES, apps.filter((a) => scope && a.tables.some((t) => t.team)), readApp);
    lanes(OWN_LANES, slots.filter((s) => s.own === "reading"), readOwn);
    tell();
  };

  const heard = (ev: MiniEvent) => {
    if (ev.type === "events.lagged" || (ev.type === "portal.resync" && (!ev.account || ev.account === scope?.account))) { lanes(LANES, apps.filter((a) => a.tables.some((t) => t.team)), readApp); return; }
    if (ev.type !== "portal.collab.ops" || !scope || !eventIn(ev, scope)) return;
    const room = isObj(ev.target) && typeof ev.target.id === "string" ? ev.target.id : "", app = apps.find((a) => room.startsWith(`${a.appId}/`)), key = app?.tables.find((t) => t.team)?.team;
    if (!app || !key) return;
    if (room === `${app.appId}/${key}.sharing`) { void readApp(app); return; }
    const s = slots.find((x) => x.app === app && room === `${app.appId}/${recordsRoom(key, x.t.table)}`);
    if (s?.team === "ready") void readTable(s);
    else if (s?.team === "reading") s.late = true;
  };
  eventTaps.add(heard);
  start(false);
  return {
    stop: () => { live = false; clearTimeout(telling); eventTaps.delete(heard); asked.stop(); },
    again: () => start(true),
  };
}
