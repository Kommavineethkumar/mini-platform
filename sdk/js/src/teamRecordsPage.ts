// Shared records for a page with no SDK of its own: an app Builder made (docs/design/builder-team-data.md). Built as one
// self-contained script (dist/team-records.iife.js, not committed), exported as `@mini/sdk/team-records.iife`. Builder puts
// it in the page of an app that keeps records. It holds no credential: the page's own boot hands it a bridge.
import { parseCollabScope, personalCollabScope, type CollabScope, type Context, type MiniEvent } from "@mini/types";
import { pageApproval, waitsFor, type PageApproval } from "./approvalView";
import { makeKv, type CapCaller } from "./caps";
import type { CollabHost } from "./collab";
import { errorFrom } from "./http";
import { MiniApiError } from "./errors";
import { isRecord, sameData } from "./protocol";
import { askNumber, type NumberWords } from "./teamNumbers";
import { dayOf, dueLine, dueTitle, duesOf, whoNamed, type DueTable, type Person } from "./recordDue";
import { alsoOn, didWords, dueTable, fieldValue, itemTitle, labelOf, mountTeamBar, namesOf, personOn, titleOfAll, type BarApp, type DidWhat, type TableWords } from "./teamBar";
import { openOwnDevices, type OwnKept } from "./ownDevices";
import { ownHost } from "./ownDevicesHost";
import type { OwnFiles } from "./teamFiles";
import type { TeamReads } from "./teamJoin";
import { namesFor, offerNames } from "./teamNames";
import { pastWindow } from "./teamPastView";
import { everyoneSees } from "./teamRoles";
import { mountMeetings, type Listing } from "./teamMeetView";
import { openTeamRecords, type RecordStore, type RecordValue, type TeamRecords } from "./teamRecords";
import type { TeamKept } from "./teamKept";
import type { TeamReports } from "./teamReports";
import { inWords, foreign, say, speak, why, type TeamSaid } from "./teamSay";
import { teamShown, type RecordAt, type TeamShown } from "./teamShown";

/** What the page's boot gives. `raw` answers with the status and body as they came; it takes team room paths only. */
export interface PageBridge {
  init(): { context: Context; appId: string; collab?: unknown; /** The version of the app that is open. */ version?: string; /** This Mini tells people of due shared records itself. An older one does not, and the app's own reminders stay. */ remindsDue?: boolean };
  on(type: string, cb: (m: Record<string, unknown>) => void): void;
  post(type: string, payload: Record<string, unknown>): void;
  raw(method: string, path: string, body?: unknown): Promise<{ status: number; data: unknown; retryAfter?: string | null }>;
  cap(capability: string, op: string, args: Record<string, unknown>): Promise<unknown>;
  /** The person chose to share the records in Mini's own Share window: `cb` opens the question here. They still answer it. */
  onSharePressed?(cb: () => void): void;
  /** Opens Builder where the person can suggest a change to this app. Rejects, in words for them, when it did not open. */
  suggest?(): Promise<void>;
  /** Mini opened the app from the team's "What changed": `cb` shows what teammates changed here. */
  onNewsPressed?(cb: () => void): void;
  /** Mini opened the app at one shared record, by a teammate's hand-over, link or shelf: `cb` brings it up here. */
  onRecordPressed?(cb: (at: { table: string; record: string }) => void): void;
}

const EVENTS = ["portal.collab.ops", "portal.collab.presence", "portal.resync", "portal.feed", "events.lagged"];

export function pageHost(bridge: PageBridge): CollabHost {
  const start = bridge.init();
  let context = start.context;
  const read = (x: unknown): CollabScope | null => { const r = parseCollabScope(x); return r.ok ? r.scope : null; };
  // Mini said nothing, or something this page cannot read: a workspace of one, where nothing can be shared.
  let scope = read(start.collab) ?? personalCollabScope(context.workspace);
  const scopeSubs = new Set<(s: CollabScope) => void>(), visSubs = new Set<(v: boolean) => void>();
  const localSubs = new Set<(m: { room: string; scopeKey: string; payload: unknown }) => void>();
  const eventSubs = new Map<string, Set<(e: MiniEvent) => void>>(), leaving = new Set<() => void>();
  const tell = <T>(subs: Iterable<(v: T) => void>, v: T) => { for (const cb of [...subs]) { try { cb(v); } catch (e) { console.error("[mini] shared records listener failed", e); } } };
  bridge.on("context", (m) => { if (isRecord(m.context) && typeof m.context.workspace === "string") context = m.context as unknown as Context; });
  bridge.on("collab.scope", (m) => { const next = read(m.scope); if (next) { scope = next; tell(scopeSubs, next); } });
  bridge.on("collab.local", (m) => { if (typeof m.room === "string" && typeof m.scopeKey === "string") tell(localSubs, { room: m.room, scopeKey: m.scopeKey, payload: m.payload }); });
  bridge.on("visibility", (m) => { if (typeof m.visible === "boolean") tell(visSubs, m.visible); });
  bridge.on("lifecycle", (m) => { if (m.state === "discarding") for (const cb of leaving) cb(); });
  bridge.on("host.event", (m) => { const e = m.event; if (isRecord(e) && typeof e.type === "string") tell(eventSubs.get(e.type) ?? [], e as unknown as MiniEvent); });
  // Mini's own connection came back: anything said meanwhile was missed.
  bridge.on("events.status", (m) => { if (m.connected === true) tell(eventSubs.get("hello") ?? [], { type: "hello", at: Date.now() } as MiniEvent); });

  const request = async <R>(method: string, path: string, body?: unknown): Promise<R> => {
    let r: Awaited<ReturnType<PageBridge["raw"]>>;
    try { r = await bridge.raw(method, path, body); }
    catch (e) { throw new MiniApiError("network_error", e instanceof Error ? e.message : String(e)); }
    if (r.status >= 200 && r.status < 300) return r.data as R;
    throw errorFrom(r.status, "", r.data, r.retryAfter);
  };
  const caller = { cap: (c: string, op: string, args?: unknown) => bridge.cap(c, op, (args ?? {}) as Record<string, unknown>), request } as unknown as CapCaller;
  return {
    kv: makeKv(caller),
    scope: () => scope,
    workspace: () => context.workspace,
    appId: () => start.appId,
    onScope(cb) { scopeSubs.add(cb); return () => { scopeSubs.delete(cb); }; },
    request,
    post: (type, payload) => bridge.post(type, payload),
    onLocal(cb) { localSubs.add(cb); return () => { localSubs.delete(cb); }; },
    hostEvent(type, cb) {
      let subs = eventSubs.get(type);
      if (!subs) { subs = new Set(); eventSubs.set(type, subs); if (EVENTS.includes(type)) bridge.post("events.sub", { types: EVENTS }); }
      subs.add(cb);
      return () => { subs.delete(cb); };
    },
    onVisibility(cb) {
      visSubs.add(cb);
      // The page was told before this script listened: a view that Mini opened out of sight says so on its root.
      if (typeof document !== "undefined" && document.documentElement.hasAttribute("data-frame-hidden")) queueMicrotask(() => { if (visSubs.has(cb)) cb(false); });
      return () => { visSubs.delete(cb); };
    },
    onLeaving(cb) { leaving.add(cb); return () => { leaving.delete(cb); }; },
  };
}

/** A record as a built app keeps it (apps/builder/src/core/app/records.ts `AppRecord`), and the store its page works over. */
export type PageRecord = Record<string, unknown> & { id: string; createdAt: number; updatedAt: number };
export interface PageStore {
  load(table: string): Promise<unknown[]>;
  /** `from`: the record as it was before this change; the app's own store then keeps what an open copy changed on it meanwhile. */
  put(table: string, record: PageRecord, from?: PageRecord): void;
  drop(table: string, id: string): void;
  /** The record after one that comes back (sdk/types/recordRepeat.ts). Settled when it is there, whoever made it. */
  follow?(table: string, record: PageRecord): Promise<void>;
  flush(): Promise<void>;
  /** The same, for a caller that has to know: it rejects while something is not stored. */
  stored?(): Promise<void>;
  /** A change that will not be kept, and why: the page tells the person, with what they typed. Without it the line above the app says why. */
  lost?(table: string, record: PageRecord, why: string): void;
  /** One change to a shared record, for a caller that waits to hear whether it held: the app's own actions. Null removes. */
  changeShared?(table: string, id: string, record: PageRecord | null): Promise<void>;
  /** Whether the records are shared, once the Portal said so: a page opened just now has still to ask. */
  sharedNow?(): Promise<boolean>;
  /** Who uses the shared records and may change them; nobody while they are private. */
  people?(): { name: string; me: boolean }[];
  /** The teammates' names to choose from in this field, when it is one that says who does something. */
  names?(table: string, field: string): string[];
  /** The teammates whom shared records can be handed to from here, by name. None while they are private, or not to be changed now. */
  handTo?(): string[];
  /** Opens Mini's "Hand to a teammate" for these together: it shows the first, and a note says which others. Nothing is sent before the person presses there. */
  handOver?(table: string, ids: readonly string[], to: string): void;
  /** What is said about one shared record: how much, and a way to Mini's own comments on it. Null where nobody can comment or read any. */
  comments?(table: string, id: string): { count: number; open(): void; /** Opens Mini's "Hand to a teammate" for it. Missing where this person cannot. */ hand?(): void; /** Opens who changed it and what it was before. Missing where that is not kept. */ history?(): void } | null;
  /** What Mini's own apps have on one shared record, with the way to each. Null where the records are private. */
  links?(table: string, id: string): PageLinks | null;
  /** The times of a shared record that a teammate wrote on another clock, as they had them ("2026-03-31T10:00+05:30"). Null when there are none. Without `id`: not null when any record has one. */
  written?(table: string, id?: string): Record<string, string> | null;
  /** `fn` hears when this person handed a shared record to a teammate, by name, or took it back (null). For the field that says who does it. */
  handed?(fn: (table: string, id: string, to: string | null) => void): void;
  /** When one shared record is due. Null for a private one, and for one without such a date or that is finished. */
  due?(table: string, id: string): PageDue | null;
  /** The days Mini itself reminds somebody of, with what each record is called: the app's own reminders leave those out. Null while the records are opening. */
  reminded?(): { title: string; day: string }[] | null;
  /** The person has this record's page open, or none any more. Teammates see who has a shared one open; a private one is told to nobody. */
  showing?(on: { table: string; id: string } | null, by: "page" | "sheet"): void;
  /** A list of the app shows these records now, in this order: what a meeting can go through (teamMeetView.ts). */
  listing?(list: Listing): void;
  /** The app was opened at a record that this page does not have. True: it may be in the shared ones, and the line above the app offers those. */
  missing?(on: { table: string; id: string }): boolean;
  /** Many changes at once, settled when all are kept; `saved` hears of each part as it is, and the answer is what somebody else was first with (records.ts `RecordStore`). */
  saveAll?(moves: PageMove[], saved: (part: PageMove[], sure?: boolean) => void): Promise<PageMove[] | void>;
  /** While the records are shared: with whom, how many a table takes, and why nothing can be changed now. */
  /** The saved views the workspace shares on these records. Null while they are private or still opening. */
  views?(): TeamKept | null;
  /** What a new record can start from, on the same terms. */
  starts?(): TeamKept | null;
  sharing?(): { workspace: string; /** Who sees them, where that is not everyone in it. */ readers?: string; rows: number; problem?: string; me?: { id: string; name: string } } | null;
  /** Whether this person may do that now, to a table's records or to one of them; `manage`: say who can do what. Private records: always. */
  may?(what: "add" | "edit" | "remove" | "manage", table?: string, id?: string): boolean;
  /** The reports the workspace shares on these records. Null while they are private. */
  reports?(): TeamReports | null;
  watch(fn: (table?: string, id?: string, record?: unknown) => void): void;
  /** Where the page keeps the files of its records, for an app that has some. */
  ownFiles?: OwnFiles;
  /** The file of a shared record that is not on this device. Missing while the records are private. */
  teamFile?(note: unknown): Promise<string> | null;
}
/** `board` brings up its task, or adds one; `approve` asks a teammate; `answer` opens Mini's own window where this person says what they were asked. Missing where they cannot. */
export interface PageLinks { task: { title: string; column: string; done: boolean; who?: string } | null; approval: PageApproval | null; board?(): void; approve?(): void; answer?(): void }
/** `line` says when, and whom Mini reminds; empty for a date that says only when something is. `remind` lets the person choose when they hear. */
export interface PageDue { line: string; remind?(): void }
export interface PageMove { table: string; from: PageRecord | null; to: PageRecord | null }

const isRow = (r: unknown): r is PageRecord => isRecord(r) && typeof r.id === "string" && r.id !== "";
/** The id names the row and the time belongs to the change, so neither is part of what two people edit. */
const valueIn = ({ id: _id, updatedAt: _time, ...value }: PageRecord): RecordValue => value;

/** Who added a record goes with it from the moment others can see it. An app that has a field of that name keeps its own. */
const signed = (value: RecordValue, me: { id: string; name: string }): RecordValue => ("addedBy" in value ? value : { ...value, addedBy: me.name, addedById: me.id });
/** The app's own store as the private side of the shared one. */
export function privateSide(own: PageStore, table: string, me: () => { id: string; name: string }): RecordStore {
  let saving: Promise<void> | null = null;
  // Many records at once are saved together, and each call settles when they are stored.
  const saved = () => (saving ??= Promise.resolve().then(() => { saving = null; return own.stored ? own.stored() : own.flush(); }));
  return {
    // What was typed a moment ago is still on its way: counted and shared like the rest. What cannot be saved is said elsewhere.
    async load() { await saved().catch(() => {}); return (await own.load(table)).filter(isRow).map((r) => ({ id: r.id, value: askNumber(signed(valueIn(r), me())), at: r.updatedAt })); },
    async set(id, value) { own.put(table, { createdAt: Date.now(), ...value, id, updatedAt: Date.now() }); await saved(); },
    async remove(id) { own.drop(table, id); await saved(); },
    // A change to the private records reaches the page from the app's own store, with the record it was (`watch` below).
    subscribe: () => () => {},
    readOnly: false,
  };
}

/** Tells the team's "What changed" that this person did something to the shared records of a table, or of all of them. */
export type Did = (what: DidWhat, table: string | null, many?: number) => void;
const NONE: Record<DidWhat, number> = { added: 0, changed: 0, removed: 0, "put back": 0, "commented on": 0, shared: 0 };
/** Whether a change comes from a press or a key just now. What the app does by itself, on a timer or when it opens, is nobody's news. */
const byHand = (): boolean => (typeof navigator === "undefined" ? undefined : navigator.userActivation)?.isActive ?? true;

/** The key of the item "What changed" names for a table's records. Mini gives it back when someone presses it there. */
const itemKey = (table: string | null) => (table && table.length <= 100 ? `records:${table}` : "records");

/** `dueLine` in the app's language: the field itself says what the day is for, as those words are made from its name in English. */
const dueSaid = (table: string, words: TableWords | undefined) => (at: DueTable, value: unknown, people: readonly Person[], me: string, now: Date): string | null => {
  const due = duesOf(at, value).filter((d) => d.sure).sort((a, b) => a.value.localeCompare(b.value))[0], f = words?.[table]?.fields?.find((x) => x.name === due?.field);
  if (!due || !f) return null;
  const ahead = (dayOf(due.value)?.getTime() ?? 0) + 86_400_000 > now.getTime();
  const names = ahead ? whoNamed(at, value, people).filter((p) => p.id !== me).map((p) => p.name.split(" ")[0] || p.name) : [];
  return [`${labelOf(f)}: ${fieldValue(due.value, f.type)}`, ...(names.length ? [say("Mini reminds {0} on the day.", namesOf(names))] : [])].join(" · ");
};
/** One store for the page over both: the app's own while records are private, the team's while they are shared. */
export function pageStore(own: PageStore, team: TeamRecords, tables: readonly string[], did: Did = () => {}, talk?: (table: string, id: string) => void, shown?: Pick<TeamShown, "at" | "can" | "hand" | "ask" | "onHanded">, kept: (on: RecordAt, was: RecordValue | undefined, now: RecordValue) => void = () => {}, mineNow: () => void = () => {}, history?: (on: RecordAt) => void, words?: TableWords, remindsDue = false): PageStore {
  /** What the page was last given of each shared record: what an edit started from. */
  const given = new Map<string, Map<string, RecordValue>>(tables.map((t) => [t, new Map()]));
  const seen = (t: string) => { const m = given.get(t) ?? new Map<string, RecordValue>(); given.set(t, m); return m; };
  const shared = () => team.state().using === "team";
  /** Tables with a field of the app's own called `mine`: there it is the app's, everywhere else this page works it out. */
  const ownMine = new Set<string>();
  /** A record as it is sent: signed when it is new, and without what only this page works out. */
  const outgoing = (t: string, record: PageRecord): RecordValue => {
    if ("mine" in record && typeof record.addedById !== "string") ownMine.add(t);
    const { mine, ...rest } = valueIn(record);
    const value = mine !== undefined && ownMine.has(t) ? { ...rest, mine } : rest;
    const was = seen(t).get(record.id);
    if (!was) return signed(value, team.me());
    // The page changes a record it has just added before it hears that it was signed: who added it stays.
    return "addedById" in was && !("addedById" in value) ? { ...value, addedBy: was.addedBy, addedById: was.addedById } : value;
  };
  let tell: Parameters<PageStore["watch"]>[0] = () => {};
  const said = (e: unknown) => (e instanceof Error ? e.message : String(e));
  const there = (t: string, id: string) => team.records().some((r) => r.table === t && r.id === id);
  /** The page already shows the change: say why it did not hold, and have the page read what is there. */
  const undo = (e: unknown, t?: string, record?: PageRecord) => {
    const what = said(e);
    // Said once: by the page where it can give the words back, and else in the line above it.
    if (record && t && own.lost) { own.lost(t, record, why(what)); if (team.state().notice === what) team.dismiss(); } else team.say(what);
    tell();
  };
  // What was written offline and did not hold: the page gives the words back, as for a change that is refused at once.
  team.onLost?.((t, id, value, why) => undo(new Error(why), t, { createdAt: 0, ...value, id, updatedAt: Date.now() }));
  return {
    async load(t) {
      if (!shared()) return own.load(t);
      const rows = await team.store(t).load();
      if (rows.some((r) => "mine" in r.value)) ownMine.add(t);
      given.set(t, new Map(rows.map((r) => [r.id, r.value])));
      return rows.map((r) => ({ ...r.value, ...(typeof r.value.addedById === "string" && !("mine" in r.value) ? { mine: r.value.addedById === team.me().id } : {}), id: r.id, updatedAt: r.at ?? 0 }));
    },
    put(t, record, from) {
      if (!shared()) { own.put(t, record, from); mineNow(); return; }
      const base = seen(t).get(record.id), value = outgoing(t, record), hand = byHand();
      seen(t).set(record.id, value);
      team.store(t).set(record.id, value, base).then(() => { if (hand && team.sent(t, record.id) && !(base && sameData(base, value))) { did(base ? "changed" : "added", t); kept({ table: t, id: record.id }, base, value); } }, (e) => {
        // Put back, or added, by two people at once: it is there, as the first one has it.
        if (base || !there(t, record.id)) return undo(e, t, record);
        if (team.state().notice === said(e)) team.dismiss();
        tell();
      });
    },
    drop(t, id) {
      if (!shared()) { own.drop(t, id); mineNow(); return; }
      seen(t).delete(id);
      const hand = byHand();
      team.store(t).remove(id).then(() => { if (hand && team.sent(t, id)) did("removed", t); }, (e) => undo(e));
    },
    async follow(t, record) {
      if (!shared()) { own.put(t, record); mineNow(); return; }
      const value = outgoing(t, record);
      seen(t).set(record.id, value);
      try { await team.store(t).set(record.id, value); } catch (e) {
        // Two people finished the same record: the first one's next is everybody's.
        if (!there(t, record.id)) { undo(e); throw e; }
        tell();
      }
    },
    flush: () => own.flush(),
    teamFile: (note) => (shared() && team.files ? team.files.url(note) : null),
    async saveAll(moves, saved) {
      if (!shared()) {
        if (!own.saveAll) throw new Error("Mini could not save them.");
        return own.saveAll(moves, saved);
      }
      const hand = byHand(), beaten: PageMove[] = [];
      // What the act started from, before any of it is sent: the page may be given somebody's newer change while it is.
      const all = moves.map((m) => { const id = (m.to ?? m.from)?.id ?? "", base = seen(m.table).get(id); return { m, id, base, value: m.to ? outgoing(m.table, m.to) : null }; });
      for (const { m, id, value } of all) if (value) seen(m.table).set(id, value); else seen(m.table).delete(id);
      for (const t of tables) {
        const part = all.filter(({ m }) => m.table === t), held: Record<DidWhat, number> = { ...NONE };
        if (!part.length) continue;
        const told = () => { if (hand) for (const what of ["removed", "changed", "added"] as const) if (held[what]) did(what, t, held[what]); };
        const first = await team.many(t, part.map(({ id, value, base }) => ({ id, value, ...(base ? { base } : {}) })), (i) => {
          const p = part[i];
          if (!p) return;
          held[!p.value ? "removed" : p.m.from ? "changed" : "added"]++;
          if (p.value && p.base && hand) kept({ table: t, id: p.id }, p.base, p.value);
          saved([p.m]);
        }).finally(told);
        for (const i of first) { const p = part[i]; if (p) beaten.push(p.m); }
      }
      return beaten;
    },
    sharing() {
      const s = team.state();
      if (s.using !== "team") return null;
      const problem = s.opening ? say("The shared records are still opening.") : s.readOnly ? say("You can look at these records but not change them.") : s.offline ? say("You are offline. Shared records can be changed here when you are connected.") : undefined;
      return { workspace: s.workspace, ...(!everyoneSees(team.roles()) ? { readers: say("Everyone who can see these records") } : foreign() ? { readers: say("Everyone in {0}", s.workspace) } : {}), rows: team.room, me: team.me(), ...(problem ? { problem } : {}) };
    },
    views: () => (shared() && !team.state().opening ? team.views : null),
    starts: () => (shared() && !team.state().opening ? team.starts : null),
    may: (what, t, id) => team.may(what, t, id),
    reports: () => (shared() ? team.reports : null),
    /** Whoever may only look is not among the names others can choose. The page still knows who they are, to say what is theirs. */
    people() {
      const me = team.me(), all = team.people().map((p) => ({ name: p.name, me: p.id === me.id }));
      return all.some((p) => p.me) || !me.id || !me.name || !team.state().readOnly || team.state().using !== "team" ? all : [...all, { name: me.name, me: true }];
    },
    comments(t, id) {
      const s = team.state();
      if (!talk || s.using !== "team" || !s.talk || !team.records().some((r) => r.table === t && r.id === id)) return null;
      const count = team.comments(t, id).length;
      return s.readOnly && !count ? null : { count, open: () => talk(t, id), ...(shown?.can({ table: t, id }) ? { hand: () => shown.hand({ table: t, id }) } : {}), ...(history && s.past ? { history: () => history({ table: t, id }) } : {}) };
    },
    written: (t, id) => (id === undefined ? (team.abroad() ? {} : null) : team.written(t, id)),
    links(t, id) {
      const s = team.state(), on = { table: t, id };
      const r = s.using === "team" ? team.records().find((x) => x.table === t && x.id === id) : undefined;
      if (!r) return null;
      const { task, approval } = team.links(t, id), may = !!shown?.can(on) && team.may("add", t);
      return {
        task: task && { title: task.title, column: task.column, done: task.done, ...(task.who ? { who: task.who } : {}) }, approval: approval && pageApproval(approval, team.me(), r.value),
        ...(shown && (may || task) ? { board: () => shown.ask(on, "board") } : {}), ...(shown && may ? { approve: () => shown.ask(on, "approve") } : {}), ...(shown && waitsFor(approval, team.me()) ? { answer: () => shown.ask(on, "answer") } : {}),
      };
    },
    ...(shown ? { handed: (fn) => shown.onHanded((on, to) => {
      // Somebody the app is not told of, as who may only look, goes by no name here.
      const name = to === null ? null : team.people().find((p) => p.id === to)?.name;
      if (name !== undefined && shared() && team.may("edit", on.table, on.id)) fn(on.table, on.id, name);
    }) } : {}),
    due(t, id) {
      const s = team.state(), at = dueTable(t, words), r = s.using === "team" && at ? team.records().find((x) => x.table === t && x.id === id) : undefined;
      if (!at || !r || !duesOf(at, r.value).length) return null;
      return { line: (foreign() ? dueSaid(t, words) : dueLine)(at, r.value, remindsDue ? team.people() : [], team.me().id, new Date()) ?? "", ...(shown && remindsDue && !s.offline ? { remind: () => shown.ask({ table: t, id }, "remind") } : {}) };
    },
    reminded() {
      const s = team.state();
      if (s.opening) return null;
      if (s.using !== "team" || !remindsDue) return [];
      return team.records().flatMap((r) => { const at = dueTable(r.table, words); return at ? duesOf(at, r.value).filter((d) => d.sure).map((d) => ({ title: dueTitle(at, r.value), day: d.value.slice(0, 10) })) : []; });
    },
    ...(shown ? { showing: (on: RecordAt | null, by: "page" | "sheet") => shown.at(by, on) } : {}),
    sharedNow: () => team.checked.then(shared),
    async changeShared(t, id, record) {
      // A page opened just for this has to know first whether sharing is still on and what this person may do.
      await team.checked;
      if (!shared()) throw new Error("These records are not shared.");
      // The page hears of it like of anyone's change, once the Portal has it.
      await team.now(t, id, record ? outgoing(t, record) : null);
    },
    watch(fn) {
      tell = fn;
      own.watch((t, id, record) => { if (!shared()) fn(t, id, record); });
      // One look for a burst of changes: every table is read again from memory, not from the Portal.
      let due = false;
      const look = () => { if (due) return; due = true; queueMicrotask(() => { due = false; fn(); }); };
      for (const t of tables) team.store(t).subscribe(look);
      // What this person may do is part of what the page draws, and so are the names it offers: its own comes a moment after the records.
      const drawn = () => JSON.stringify([team.state().can, team.people().map((p) => p.name), team.me().id]);
      let had = drawn();
      team.onState(() => { const now = drawn(); if (now !== had) { had = now; look(); } });
    },
  };
}

/** How long an app whose records are shared waits for them before it starts without. */
const OPEN_WAIT_MS = 2500;
/** How long Mini has to open its window for who can do what. */
const ROLES_WAIT_MS = 3000;

/** How the app reads a table's records: which stored names belong to one field, with the marks (`~name`, `~~name`) that stand beside it. */
export function readsOf(w: TableWords[string] | undefined): TeamReads | undefined {
  const read = w?.read;
  if (!read) return undefined;
  const now = new Map((w.fields ?? []).flatMap((f) => (f.was ?? []).map((old) => [old, f.name] as const)));
  return { field: (name) => { const bare = name.replace(/^~+/, ""); return now.get(bare) ?? bare; }, read: (value) => read(value) ?? value };
}

/** Opens the app's shared records, draws the line that says who can see them, and answers with the store its page works over. */
export async function openTeamPage(bridge: PageBridge, o: { key: string; tables: string[]; store: PageStore; words?: TableWords; /** The words of the app's language. Missing: English. */ said?: TeamSaid; open?(table: string, id: string): void; doc?: Document; /** Where the app keeps the person's own things, for their other computers. */ kept?: OwnKept }): Promise<PageStore> {
  speak(o.said ?? null);
  const mine = new Map<string, RecordStore>(), fields = Object.fromEntries(o.tables.map((t) => [t, (o.words?.[t]?.fields ?? []).filter((f) => f.type === "file" || f.type === "files").map((f) => f.name)]));
  let who = () => ({ id: "", name: "" });
  const { version, remindsDue } = bridge.init();
  const host = pageHost(bridge);
  const team = await openTeamRecords(host, { key: o.key, ...(version ? { version } : {}), tables: o.tables, ...(o.store.ownFiles ? { files: { fields, own: o.store.ownFiles } } : {}), numbers: Object.fromEntries(o.tables.flatMap((t): [string, NumberWords][] => { const w = o.words?.[t]?.number; return w ? [[t, w]] : []; })), reads: (t) => readsOf(o.words?.[t]), mine: (t) => { const s = mine.get(t) ?? privateSide(o.store, t, () => who()); mine.set(t, s); return s; } });
  who = team.me;
  const own = o.kept ? openOwnDevices(ownHost(host), { key: o.key, tables: o.tables, kept: o.kept }) : undefined;
  // The shared records are the whole workspace's, also where the app is open in a project: `whole` has Mini tell it there.
  // One line for a table and never which record: the list is for all the team's apps, and what it says stays there after sharing ends.
  const did: Did = (what, table, many) => {
    const on = table ?? (o.tables.length === 1 ? (o.tables[0] ?? null) : null);
    bridge.post("shared.did", { words: didWords(what, on, o.words, many), item: { key: itemKey(on), title: titleOfAll(on ? [on] : o.tables, o.words) }, whole: true });
  };
  let talk: ((table: string, id: string) => void) | undefined;
  const told = teamShown(bridge, team, (table, value) => (value ? itemTitle(team.records(), table, value, o.words) : itemTitle([], table, {}, o.words)));
  // Somebody whose name is on the record is most likely whom it goes to: they are chosen already.
  let handed: Parameters<NonNullable<BarApp["onHand"]>>[0] | undefined;
  const shown: TeamShown = { ...told, hand: (on, to, note) => { told.hand(on, to ?? personOn(team, o.words, on), note); handed?.(on); } };
  let kept: Parameters<NonNullable<BarApp["onKept"]>>[0] | undefined;
  let counts: (() => void) | undefined;
  let turned: Parameters<NonNullable<BarApp["onOpened"]>>[0] | undefined;
  let missing: Parameters<NonNullable<BarApp["onMissing"]>>[0] | undefined;
  team.onState(() => shown.look());
  for (const t of o.tables) team.store(t).subscribe(() => shown.look());
  /** Mini's window for who can do what. An older Mini has none and does not answer. */
  let opened: (() => void) | undefined;
  bridge.on("shared.rolesOpen", () => opened?.());
  const roles = () => new Promise<void>((done, fail) => {
    const late = setTimeout(() => { opened = undefined; fail(new Error("Update Mini to choose who can do what.")); }, ROLES_WAIT_MS);
    opened = () => { opened = undefined; clearTimeout(late); done(); };
    bridge.post("shared.roles", { key: o.key });
  });
  const past = pastWindow(o.doc ?? document, team, { ...(o.words ? { words: o.words } : {}), tables: o.tables, did: (table, many) => did("put back", table, many) });
  const store = pageStore(o.store, team, o.tables, did, (t, id) => talk?.(t, id), shown, (on, was, now) => kept?.(on, was, now), () => counts?.(), (on) => past.open(on), o.words, remindsDue);
  // The line offers a meeting or a way into one, so it is drawn again when that changes.
  let drawLine = () => {};
  const meet = mountMeetings(team, o.doc ?? document, { ...(o.words ? { words: o.words } : {}), tables: o.tables, ...(o.open ? { open: o.open } : {}), did: (table) => did("commented on", table) }, () => drawLine());
  for (const t of o.tables) team.store(t).subscribe(() => meet.again());
  mountTeamBar(team, o.doc ?? document, bridge.onSharePressed, { did, roles, onTalk: (cb) => { talk = cb; }, onKept: (cb) => { kept = cb; }, onHand: (cb) => { handed = cb; }, onMine: (cb) => { counts = cb; }, onMissing: (cb) => { missing = cb; }, onOpened: (cb) => { turned = cb; }, onMeet: (cb) => { drawLine = cb; }, ...(own ? { devices: { own, files: Object.values(fields).some((f) => f.length > 0) } } : {}), ...(version ? { version } : {}), ...(bridge.onNewsPressed ? { onNews: bridge.onNewsPressed } : {}), ...(o.words ? { words: o.words } : {}), ...(o.open ? { open: o.open } : {}), ...(bridge.suggest ? { suggest: () => bridge.suggest?.() ?? Promise.resolve() } : {}),
    onShow: (on) => shown.at("line", on ?? null), meet: () => meet.offer(), can: shown.can, hand: shown.hand, ask: shown.ask, history: (on) => past.open(on), ...(bridge.onRecordPressed ? { onSent: bridge.onRecordPressed } : {}) });
  offerNames(o.doc ?? document, team, o.words);
  await Promise.race([team.opened, new Promise((r) => setTimeout(r, OPEN_WAIT_MS))]);
  const words = o.words;
  const others = () => team.people().filter((p) => p.id !== team.me().id);
  const views = store.views, reports = store.reports, starts = store.starts;
  return inWords<PageStore>({ ...store, ...(foreign() ? { views: () => { const v = views?.(); return v ? inWords(v) : null; }, reports: () => { const r = reports?.(); return r ? inWords(r) : null; }, starts: () => { const v = starts?.(); return v ? inWords(v) : null; } } : {}), listing: (list) => meet.listing(list), showing: (on, by) => { store.showing?.(on, by); meet.showing(on, by); turned?.(on, by); },
    handTo: () => { const s = team.state(); return s.using !== "team" || s.readOnly || s.offline || s.opening ? [] : [...new Set(others().map((p) => p.name.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b)); },
    handOver(t, ids, to) {
      const [first, ...rest] = ids.map((id) => ({ table: t, id })).filter(shown.can);
      if (!first) return;
      // Two with that name: Mini asks which of them.
      const [who, more] = others().filter((p) => p.name.trim() === to);
      shown.hand(first, who && !more ? { id: who.id, name: who.name } : undefined, alsoOn(team, words, rest));
      // The line above the app need not offer the others any more.
      for (const on of rest) handed?.(on);
    },
    names: (t, field) => namesFor(team, words?.[t] && { [t]: words[t] }, field), missing: (on) => missing?.({ table: on.table, record: on.id }) ?? false });
}
