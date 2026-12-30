// Records an app made in Builder shares with its workspace (docs/design/builder-team-data.md).
//
// An app's table reads and writes through one `RecordStore`. Until a person turns sharing on for the app, that is the
// private store the app already had, on this device. Once it is on, and this person chose to join, it is a team room
// (`collab.ts`): the Portal checks who may read and write, fields merge, and changes made offline wait and go out later.
//
// What decides is one small entry beside the tables, `<key>.sharing` = {on, by, at}. It is only ever written while the
// Portal answers, so nobody finds an app shared hours after they pressed a button offline. `at` numbers the round: a choice
// to join counts for that round only, so turning sharing on again asks everyone again.
//
// `key` is made once per app and travels in its package, so two apps that happen to have the same id never share a room.
import { COLLAB_ROOM_NAME, capabilitiesFor, collabScopeKey, type CollabEntry, type CollabRole, type CollabScope, type MiniEvent } from "@mini/types";
import { NO_LINKS, RECORD, linkEntryOf, linksOf, linksRoom, recordKeyOf, type RecordApproval, type RecordLinks } from "@mini/types/recordLinks";
import { timesHere } from "@mini/types/recordTimes";
import { createCollabRoom, type CollabHost, type CollabRoom, type CollabRefusedWrite } from "./collab";
import { readKvPrefix } from "./collabOutbox";
import { talkOf } from "./commentTalk";
import { CollabConflictError, CollabError, MiniApiError } from "./errors";
import { ownWords } from "./ownWords";
import { homeIn, joinedFrom, joinedHomes } from "./joinedRecords";
import { isRecord, sameData } from "./protocol";
import { askNumber, type NumberWords, teamNumbers } from "./teamNumbers";
import { teamKept, type TeamKept } from "./teamKept";
import { MEET_LIMITS, teamMeets, type TeamMeets } from "./teamMeet";
import { teamFiles, type TeamFiles, type TeamFilesOptions } from "./teamFiles";
import { addClash, asksOf, onlyLight, readClashes, takeApart, wantedIn, weighty, withMine, type Clash, type TeamClash, type TeamReads } from "./teamJoin";
import { teamPast, type TeamPast } from "./teamPast";
import { teamReports, type TeamReports } from "./teamReports";
import { atLeast, everyoneSees, isLevel, isOwn, levelOf, readRoles, ROLE, ROLES, type TeamLevel, type TeamRoles } from "./teamRoles";
import { onThisClock, type TimedRoom } from "./teamTimes";

export type RecordValue = Record<string, unknown>;
/** `at`: when it was last changed, where the store knows. It is not part of the value: two people's edits of one record would otherwise always collide on it. */
export interface RecordRow { id: string; value: RecordValue; at?: number }

/** Where one table's records are kept. The private one and the shared one have the same shape. */
export interface RecordStore {
  load(): Promise<RecordRow[]>;
  /** `base` is the record the edit started from: with it, two people's changes to different fields are both kept. */
  set(id: string, value: RecordValue, base?: RecordValue): Promise<void>;
  remove(id: string): Promise<void>;
  /** The records changed somewhere else: another window, a teammate, or another store took over. Load again. */
  subscribe(cb: () => void): () => void;
  readonly readOnly: boolean;
}

export interface TeamState {
  /** This is a team workspace whose Portal answers for this app. When false there is nothing to share with. */
  available: boolean;
  /** The workspace's name, as people know it. */
  workspace: string;
  /** The project the app is open in. Records are shared with the whole workspace all the same, which is said before they are. */
  project?: string;
  shared: boolean;
  sharedBy?: string;
  using: "mine" | "team";
  /** Sharing is on and this person has not said yet which records they want. */
  undecided: boolean;
  readOnly: boolean;
  offline: boolean;
  /** This person was removed from the workspace, or lost access to it. */
  removed: boolean;
  /** The shared records are being fetched: until they are here there is nothing to show, and nothing can be changed. */
  opening: boolean;
  canShare: boolean;
  canStop: boolean;
  canDelete: boolean;
  /** Records were shared before and are still kept: turning sharing on brings them back. */
  kept: boolean;
  notice?: string;
  /** Changes to shared records the Portal did not keep: they are on this device until sent again or let go. */
  unsent: number;
  /** How many shared records other people added or changed since this person was last here (`TeamRecords.news`). */
  news: number;
  /** Who else has the shared records open now, by name. */
  here: string[];
  /** Comments on the shared records can be read here. */
  talk: boolean;
  /** How far this person goes with the shared records. While they are private there is nobody to ask: `manage`. */
  can: TeamLevel;
  /** How far this person goes with the shared records, also while they use their own. */
  there: TeamLevel;
  /** Who can do what can be said here: the Portal holds everybody to it, and this person may. */
  canSetRoles: boolean;
  /** The records are shared, and not with this person. */
  barred: boolean;
  /** Changes made with no connection that wait on this device (`TeamRecords.waiting`). */
  waiting?: number | undefined;
  /** What this person and somebody else both changed, and which of the two stays is not said yet (`TeamRecords.clashes`). */
  clashes?: number | undefined;
  /** For a moment after the connection came back: how many waiting changes went out, and how many of other people's came in. */
  back?: { sent: number; came: number };
  /** What the shared records were before can be read here (`TeamRecords.past`). */
  past: boolean;
}

/** A change this person made that the Portal does not have yet. */
export interface TeamWaiting { table: string; id: string; what: "added" | "changed" | "removed"; /** The record as it is to be; for a removed one, as it was. */ value: RecordValue; was?: RecordValue; at: number }

/** What someone said about one shared record, for everyone who sees the records. */
export interface TeamComment {
  key: string; table: string; id: string; by: string;
  /** Whoever said it, by id; "" while it is on its way. */
  who: string;
  mine: boolean; text: string;
  /** When it was said, also where its words were changed since. */
  at: number;
  /** On this device only: the Portal has not answered yet. */
  waiting?: true;
  /** It answers in the talk that the comment with this key began (commentTalk.ts). */
  re?: string;
  /** Its writer changed the words after it was said. */
  changed?: true;
  /** Somebody settled the talk it is in, and nothing was said there since. */
  done?: { by: string; mine: boolean };
  /** It was decided in this meeting (teamMeet.ts). */
  meet?: string;
}

/** One shared record that someone else added, changed or removed. */
export interface TeamChange {
  table: string; id: string;
  /** Their name, or "" when nothing here knows it. Of a new record: whoever added it. */
  by: string;
  /** Who else changed it since, where this device saw them do it. */
  also?: string[];
  at: number; added: boolean;
  /** The record now; for a removed one, as this device last had it. */
  value: RecordValue;
  /** Removed: `putBack` brings it back. */
  gone?: true;
  /** Removed, and someone put it back since. */
  back?: true;
  /** The record as it was before what is new, where this device had it. */
  was?: RecordValue;
  /** Not a change: someone said this about the record. */
  said?: { key: string; text: string; /** Decided in a meeting. */ decided?: true; /** It answers this person. */ answer?: true; /** No words: they settled a talk this person began. */ settled?: true };
}

export interface TeamRecords {
  state(): TeamState;
  /** Whether this person may do that now: add a record to a table, change or remove one (or, with no `id`, anyone's), or say who can do what. */
  may(what: "add" | "edit" | "remove" | "manage", table?: string, id?: string): boolean;
  /** What was said about who can do what; null while nobody said anything, and then everybody who can write here changes everything. */
  roles(): TeamRoles | null;
  /** Say how far everybody goes (`person` left out), or one person. `can` null takes back what was said about that person. */
  setRole(o: { can: TeamLevel | null; person?: { id: string; name: string } }): Promise<void>;
  onState(cb: () => void): () => void;
  /** The store an app's table uses. It stays the same object when sharing goes on or off. */
  store(table: string): RecordStore;
  /** One change, sent now or not at all: it settles only once the Portal has it. For a caller that is told the outcome. */
  now(table: string, id: string, value: RecordValue | null): Promise<void>;
  /** The Portal has the last change to this record; false while it waits to go out. */
  sent(table: string, id: string): boolean;
  /**
   * Many changes at once, for a caller that says how it went. Refused whole when they do not fit or cannot go out now; `saved`
   * hears which ones the Portal has, by their place, also when a later part fails.
   */
  many(table: string, ops: { id: string; value: RecordValue | null; base?: RecordValue }[], saved: (index: number) => void): Promise<number[]>;
  /** A record changed with no connection that the Portal would not take later, as it was written, and why. What came before anyone listened is told first. */
  onLost(cb: (table: string, id: string, value: RecordValue, why: string) => void): () => void;
  /** The changes that wait on this device for a connection, newest first. */
  waiting(): TeamWaiting[];
  /** Take a waiting change back: the record is as the others have it again. It fails when the change went out meanwhile. */
  takeBack(table: string, id: string): Promise<void>;
  /** What this person and somebody else both changed, one question each, oldest first. The other's is in the records until this person says. */
  clashes(): TeamClash[];
  /** Answer one of them, or several fields of one record in one change: put this person's own in its place, keep both texts, or leave the other's. */
  settleClash(key: string | readonly string[], keep: "mine" | "both" | "theirs"): Promise<void>;
  /** Records a shared table takes. */
  readonly room: number;
  /** Who uses the app here, as the workspace knows them. */
  me(): { id: string; name: string };
  /** Who uses the shared records and may change them, by name. Nobody while the records are private. */
  people(): { id: string; name: string; /** The newest version of the app they opened, where theirs says so. */ version?: string }[];
  /** The shared records other people added, changed or removed since this person was last here, newest first. */
  news(): TeamChange[];
  /** Brings back a record from `news` that someone removed, for everyone. Nothing happens when it is there again already. */
  putBack(table: string, id: string): Promise<void>;
  /** The same for many of one table, in one go: a spreadsheet that someone took back. */
  putAllBack(table: string, ids: readonly string[]): Promise<void>;
  /** What was said about the shared records that are there now, oldest first; about one record when it is named. */
  comments(table?: string, id?: string): TeamComment[];
  /** The task on the Board that goes with a shared record, and whether it was approved. Mini's window keeps both up to date. */
  links(table: string, id: string): RecordLinks;
  /** Every shared record that somebody was asked to approve, the last one asked or answered first. */
  approvals(): { table: string; id: string; value: RecordValue; approval: RecordApproval; at: number }[];
  /** The times of a shared record that were written on another clock than this one, as their writer had them ("2026-03-31T10:00+05:30"). Null when none were. */
  written(table: string, id: string): Record<string, string> | null;
  /** Some shared record has such a time. */
  abroad(): boolean;
  /** Say something about a shared record, or answer in a talk: `re` is a comment in it. Refused while the Portal is known to be away; when it goes at that moment, it waits like any change. */
  comment(table: string, id: string, text: string, re?: string): Promise<void>;
  /** Other words for something this person said. */
  recomment(key: string, text: string): Promise<void>;
  /** Settle the talk a comment is in, for everyone, or open it again. Anyone who may comment can. */
  settle(key: string, done: boolean): Promise<void>;
  /** The same for what a team decided about it in a meeting: it stands with the comments, marked. */
  decide(table: string, id: string, text: string, meet: string): Promise<void>;
  /** Take back something this person said. */
  uncomment(key: string): Promise<void>;
  /** The shared records with when they last changed, newest first. */
  records(): { table: string; id: string; value: RecordValue; at: number }[];
  /** One of them, without going through all: a page asks this for every row it draws. */
  record(table: string, id: string): { value: RecordValue; at: number } | undefined;
  /** Who changed what and when, and what goes back. */
  readonly past: TeamPast;
  /** This person has read what is new: it counts from here again. */
  readNews(): Promise<void>;
  /** How many private records there are, over every table. */
  countMine(): Promise<number>;
  share(o: { copy: boolean }): Promise<void>;
  join(): Promise<void>;
  leave(): Promise<void>;
  /** For everyone. `keepCopy` first copies the shared records this device does not have; `remove` deletes them from the Portal. */
  /** Delete what was shared before and is kept out of sight. */
  deleteKept(): Promise<void>;
  stop(o: { keepCopy?: boolean; remove?: boolean }): Promise<void>;
  /** Say something in the line above the app, until the person has read it. */
  say(message: string): void;
  dismiss(): void;
  /** Send the changes the Portal did not keep again, except where someone changed the same record since. */
  resend(): Promise<void>;
  letGo(): Promise<void>;
  /** The saved views of the shared records. */
  readonly views: TeamKept;
  /** What a new record can start from: the templates of the shared records. */
  readonly starts: TeamKept;
  /** The meetings a team holds over these records (teamMeet.ts). */
  readonly meets: TeamMeets;
  /** The files that the shared records name, for an app that keeps some. */
  readonly files?: TeamFiles;
  /** The reports on the shared records. */
  readonly reports: TeamReports;
  /** The shared records this person had open last time are here again (or there were none). */
  readonly opened: Promise<void>;
  /** What the Portal says about sharing has been read once. */
  readonly checked: Promise<void>;
  close(): void;
}

export interface TeamRecordsOptions {
  key: string;
  tables: readonly string[];
  mine(table: string): RecordStore;
  /** The version of the app this is, for the others to see who has another one. */
  version?: string;
  /** Which fields hold a file, and where this device keeps those. */
  files?: TeamFilesOptions;
  /** The tables whose records get a number, and how (teamNumbers.ts). */
  numbers?: Readonly<Record<string, NumberWords>>;
  /** How the app reads a table's records, where that is not as they are stored. */
  reads?(table: string): TeamReads | undefined;
}

const KEY_RE = /^[a-z0-9]{2,16}$/;
const TABLE_RE = /^[a-z0-9][a-z0-9_-]{0,40}$/;
const RETRY_MS = 30_000;
/** One answer that failed is mostly a moment's trouble, and until it is read again nobody is told of the team's records: the first looks come sooner. */
const SOON_MS = [2_000, 5_000, 15_000];
/** Away for longer than this, and what changed meanwhile is new. Coming back sooner is the same visit. */
const AWAY_MS = 30 * 60_000;
/** The records have to be on screen this long to count as seen: an agent's look at them does not. */
const SEEN_MS = 3000;
/** While it stays on screen with nothing new, that it is still there is kept this often. */
const BEAT_MS = AWAY_MS / 3;
/** What one room holds (crates/mini-portal/src/service/collab.rs `MAX_ROOM_ENTRIES`). */
const ROOM_ROWS = 2000, ENTRY_BYTES = 64 * 1024, ROOM_BYTES = 4 * 1024 * 1024;
/** How many changed or removed records are remembered as they were, and how much room they take on this device together. */
const WAS_ROWS = ROOM_ROWS, WAS_CHARS = 512 * 1024;
/** How long a record that this person removed is remembered, to say so when someone puts it back. */
const OWN_MS = 7 * 24 * 60 * 60_000;
/** The longest comment on a record. Within this many of a full room, the ones on records that are gone make place. */
export const COMMENT_CHARS = 1000;
const COMMENTS_SPARE = 50;
const FULL = "There is no more room in this shared table. Remove records nobody needs.";

export const READ_ONLY = "You can look at these records but not change them.";
export const OWN_ONLY = "You can add records here and change the ones you added, not other people's.";
const BARRED = "These records are shared, but not with you.";
const OLD_MINI = "Update Mini to see what these records were before.";
/** Two people changed the same words of a record. Who was first is what the other one wants to know. */
const FIRST = " changed this first, so your change was not saved.";
const changedFirst = (who: string) => `${who || "Someone else"}${FIRST}`;
/** Two people did the same thing: finished one task and made the same next one, say. Who wrote it, and when, is not what they did. */
const alike = (mine: unknown, theirs: unknown): boolean => {
  const said = (v: unknown) => { const { createdAt: _at, updatedAt: _on, addedBy: _by, addedById: _id, ...rest } = v as RecordValue; return rest; };
  return isRecord(mine) && isRecord(theirs) && sameData(said(mine), said(theirs));
};
/** The one that comes back after another (sdk/types/recordRepeat.ts `nextId`). Two who finish the same record make it between them: the first one's is everybody's. */
const isNext = (id: string): boolean => /_r\d{1,6}$/.test(id);
const OFFLINE = "You are offline. Try again when you are connected.";
/** How long the line says that the connection is back, and what that brought. */
const BACK_MS = 20_000;
const OPENING = "The shared records are still opening. Try again in a moment.";
const NO_TEAM = "Open this app in a team workspace to share its records.";

interface Sharing { on: boolean; by: { id: string; name: string }; at: number; /** Stopped, and the records were deleted. */ gone?: true; /** Who stopped it. */ stopped?: { id: string; name: string } }
/** What this device remembers about the app in this workspace: enough to open the app offline as it was. */
interface Remembered { choice?: { round: number; using: "mine" | "team" }; sharing?: Sharing | null; seq?: number; role?: CollabRole; canWrite?: boolean; canManage?: boolean; seen?: true; /** Shared records may be on this device. */ cached?: true; /** Who uses the shared records: their id and name. */ people?: Record<string, string>; /** The version of the app each of them has, by id. */ versions?: Record<string, string>; /** The round this person shared with their own records, until those are on their way. */ copying?: number; /** How far this person goes, as the Portal said. Missing: it knows no levels. */ can?: TeamLevel; roles?: TeamRoles | null; /** The Portal keeps what a record was before. */ past?: true }
/**
 * What this person has seen of the shared records, in one round of sharing. `since`: changes after it are new. `seen`: the last
 * change that was on screen. Both are the Portal's times. `left`: when they were last on screen, by this device.
 */
interface Visit { round: number; since: number; seen: number; left: number }
const readVisit = (x: unknown): Visit | null =>
  isRecord(x) && [x.round, x.since, x.seen, x.left].every((v) => typeof v === "number" && Number.isFinite(v)) ? (x as unknown as Visit) : null;

/**
 * What the room no longer tells about a record someone else touched since `Visit.since`: what it was, or, for a removed one, what
 * it held. `at`: the Portal's time of what happened. `by`: everyone who changed it since, the last one last. `fresh`: this device
 * never had it, so it is new, whatever day its maker's clock gave it. What this person removed is kept too, though it is no
 * news: it says that the record was put back when it returns.
 */
interface Was { at: number; value: RecordValue; by?: string[]; fresh?: true; gone?: { by: string }; back?: true }
/** The most people that are kept for one change. */
const WAS_BY = 6;
function readWas(x: unknown, round: number): Map<string, Was> {
  const out = new Map<string, Was>();
  if (!isRecord(x) || x.round !== round || !isRecord(x.rows)) return out;
  for (const [k, w] of Object.entries(x.rows)) {
    if (!isRecord(w) || typeof w.at !== "number" || !isRecord(w.value)) continue;
    const by = Array.isArray(w.by) ? w.by.filter((p): p is string => typeof p === "string").slice(-WAS_BY) : [];
    out.set(k, { at: w.at, value: w.value, ...(by.length ? { by } : {}), ...(w.fresh === true ? { fresh: true as const } : {}), ...(isRecord(w.gone) ? { gone: { by: String(w.gone.by ?? "") } } : {}), ...(w.back === true ? { back: true as const } : {}) });
  }
  return out;
}

function readSharing(x: unknown): Sharing | null {
  if (!isRecord(x) || typeof x.on !== "boolean" || typeof x.at !== "number" || !isRecord(x.by)) return null;
  return { on: x.on, at: x.at, by: { id: String(x.by.id ?? ""), name: String(x.by.name ?? "").slice(0, 80) }, ...(x.on === false && x.gone === true ? { gone: true } : {}), ...(x.on === false && isRecord(x.stopped) ? { stopped: { id: String(x.stopped.id ?? ""), name: String(x.stopped.name ?? "").slice(0, 80) } } : {}) };
}

/** The people who use the shared records, one entry each beside `sharing`: `p-<id>`. */
const PERSON = "p-";
const VERSION_RE = /^\d{1,6}(?:\.\d{1,6}){0,2}$/;
/** Whether version `a` came after `b`. Anything that is no version is not newer than another, nor older. */
export function newerVersion(a: unknown, b: unknown): boolean {
  if (typeof a !== "string" || typeof b !== "string" || !VERSION_RE.test(a) || !VERSION_RE.test(b)) return false;
  const x = a.split(".").map(Number), y = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
}
/** The version of the app each of those people has, by id, where their entry says one. */
function readVersions(entries: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  for (const id of Object.keys(readPeople(entries))) {
    const e = (entries as Record<string, { value: { version?: unknown } }>)[PERSON + id]?.value.version;
    if (typeof e === "string" && VERSION_RE.test(e)) out[id] = e;
  }
  return out;
}
function readPeople(entries: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!isRecord(entries)) return out;
  for (const [id, e] of Object.entries(entries)) {
    if (!id.startsWith(PERSON) || !isRecord(e) || e.tomb === true || !isRecord(e.value) || typeof e.value.name !== "string") continue;
    const name = e.value.name.trim().slice(0, 80);
    if (name) out[id.slice(PERSON.length)] = name;
  }
  return out;
}

/** The whole workspace, also when the app is open in one of its projects: a table is shared with the workspace. */
export function workspaceScope(s: CollabScope, role: CollabRole, canWrite: boolean): CollabScope {
  const { projectId: _project, ...rest } = s;
  const caps = capabilitiesFor(role, "workspace");
  return {
    ...rest, kind: "workspace",
    key: collabScopeKey("workspace", { account: s.account, orgId: s.orgId, workspaceId: s.workspaceId }),
    label: { workspace: s.label.workspace, ...(s.label.org ? { org: s.label.org } : {}) },
    role, capabilities: { ...caps, canWrite: caps.canWrite && canWrite, canArrange: caps.canArrange && canWrite },
  };
}

const nameIn = (x: Record<string, unknown>): string => (typeof x.by === "string" ? x.by.trim().slice(0, 80) : "");
/** One comment as its room keeps it. Who said it is the Portal's word (`by` of the entry), not part of it. `first`: when it was said, once it was changed. */
function readComment(x: unknown): { table: string; id: string; text: string; name: string; re?: string; first?: number; meet?: string } | null {
  if (!isRecord(x) || typeof x.t !== "string" || typeof x.r !== "string" || typeof x.text !== "string") return null;
  const text = x.text.slice(0, COMMENT_CHARS).trim();
  return text ? { table: x.t, id: x.r, text, name: nameIn(x), ...(typeof x.re === "string" && x.re ? { re: x.re } : {}), ...(typeof x.said === "number" && x.said > 0 ? { first: x.said } : {}), ...(typeof x.meet === "string" && x.meet ? { meet: x.meet.slice(0, 60) } : {}) } : null;
}
/** Beside the comments: somebody settled a talk, or opened it again. Everyone writes marks of their own, and the last one counts. */
const MARK = "d-";
function readMark(x: unknown): { table: string; id: string; talk: string; open: boolean; name: string } | null {
  return isRecord(x) && typeof x.t === "string" && typeof x.r === "string" && typeof x.done === "string" && x.done ? { table: x.t, id: x.r, talk: x.done, open: x.open === true, name: nameIn(x) } : null;
}
const inTalkRoom = (id: string, v: unknown) => (id.startsWith(MARK) ? readMark(v) : readComment(v));

export async function openTeamRecords(host: CollabHost, opts: TeamRecordsOptions): Promise<TeamRecords> {
  const { key, tables } = opts;
  if (!KEY_RE.test(key)) throw new CollabError("collab_invalid", "An app's sharing key is 2 to 16 lower-case letters and digits.");
  for (const t of tables) if (!TABLE_RE.test(t) || !COLLAB_ROOM_NAME.test(`${key}.t-${t}`)) throw new CollabError("collab_invalid", `"${String(t).slice(0, 60)}" is not a table name: use lower-case letters, digits, "-" or "_".`);

  const stateSubs = new Set<() => void>(), scopeSubs = new Set<(s: CollabScope) => void>();
  const tableSubs = new Map<string, Set<() => void>>(tables.map((t) => [t, new Set()]));
  const call = (subs: Iterable<() => void>) => { for (const cb of [...subs]) { try { cb(); } catch (e) { console.error("[mini] shared records listener failed", e); } } };

  let closed = false;
  /** The team scope while there is one; null in a personal workspace. Everything below is about this one workspace. */
  let team: CollabScope | null = null;
  let known: Remembered = {};
  let offline = false, removed = false, notice: string | undefined;
  /** Shared rooms that are open, one per table, while this person uses the team's records. */
  let rooms: Map<string, TimedRoom> | null = null;
  let using: "mine" | "team" = "mine";
  /** What people say about the records, in a room beside the tables. Null where it could not be opened: the records do without. */
  let talk: CollabRoom<RecordValue, unknown> | null = null;
  /** What Mini's own apps know of the records (`@mini/types/recordLinks`). Mini writes it; this page only reads it. */
  let links: CollabRoom<unknown, unknown> | null = null;

  const workspace = () => host.workspace?.() ?? host.scope().workspaceId;
  const memoryKey = (s: CollabScope) => `team/v1/${key}/${s.key}`;
  const wasKey = (s: CollabScope) => `${memoryKey(s)}/was`;
  const clashKey = (s: CollabScope) => `${memoryKey(s)}/clash`;
  // Apart from what the person chose: this is written while they only look, and must never put an older choice back.
  const visitKey = (s: CollabScope) => `${memoryKey(s)}/visit`;
  const roomName = (table: string) => `${key}.t-${table}`;
  const CONTROL = `${key}.sharing`, TALK = `${key}.comments`, LINKS = linksRoom(key), REPORTS = `${key}.reports`, VIEWS = `${key}.views`, STARTS = `${key}.starts`, MEETS = `${key}.meets`;
  const path = (s: CollabScope, room: string, action = "") => {
    const q = new URLSearchParams();
    if (s.account) q.set("account", s.account);
    if (s.orgId) q.set("org", s.orgId);
    return `/api/v1/collab/workspace/${encodeURIComponent(s.workspaceId)}/${encodeURIComponent(room)}${action}?${q}`;
  };

  /** What is kept could not be written: then what this pane knows is newer than what is kept. */
  let unkept = false;
  /** What this person chose is one choice for the app, also when it is open twice on this device: the last one said holds. */
  const recall = async (s: CollabScope) => {
    if (unkept) return;
    try { const saved = await host.kv.get<Remembered>(memoryKey(s), workspace()); if (isRecord(saved) && team === s) known = saved as Remembered; } catch { /* the workspace moved on */ }
  };
  /** Change some of it, on top of what the app's other pane kept meanwhile: the Portal may have taken its time to answer here. */
  const amend = (s: CollabScope, change: (k: Remembered) => Remembered): Promise<void> => {
    // One after another: two at once would both start from the same, and the last would undo the first.
    const run = amending.then(() => amendNow(s, change));
    amending = run.catch(() => {});
    return run;
  };
  let amending: Promise<unknown> = Promise.resolve();
  const amendNow = async (s: CollabScope, change: (k: Remembered) => Remembered) => {
    await recall(s);
    if (team !== s) return;
    const next = change(known), same = !unkept && sameData(next, known);
    known = next;
    if (same) return;
    try { await host.kv.set(memoryKey(s), known, workspace()); unkept = false; } catch { unkept = true; /* the workspace moved on, or storage is full: only offline opens lose by it */ }
  };
  /**
   * `team/v1/in-use` says where the shared copy is on this device while it is what this person uses. The app's actions run with no
   * page open (apps/builder/src/core/app/records.ts), and this is how they know which records are meant.
   */
  const mark = async () => {
    const want = using === "team" && team ? `collab/v1/t/${team.key}/${key}.t-` : "", k = "team/v1/in-use";
    try {
      // Read each time: the app may be open twice here, and both keep this.
      const m = await host.kv.get<{ at?: string }>(k, workspace());
      if ((m?.at ?? "") !== want) await (want ? host.kv.set(k, { at: want }, workspace()) : host.kv.delete(k, workspace()));
    } catch { /* the workspace moved on: it is looked at again there */ }
  };
  let visit: Visit | null = null, visiting: Promise<unknown> = Promise.resolve();
  /** Change what was seen, on top of what the app's other pane kept. True when it became something else for this pane. */
  const see = (s: CollabScope, change: (v: Visit | null) => Visit | null): Promise<boolean> => {
    const run = visiting.then(async () => {
      const ws = workspace(), were = JSON.stringify([visit?.round, visit?.since]);
      let saved: Visit | null = null;
      try { saved = readVisit(await host.kv.get(visitKey(s), ws)); } catch { /* the workspace moved on, or nothing can be kept: what this pane knows holds */ }
      if (team?.key !== s.key) return false;
      const from = saved ?? visit, next = change(from);
      visit = next;
      if (next && next !== from) { try { await host.kv.set(visitKey(s), next, ws); } catch { /* storage is full: known while the app stays open */ } }
      return JSON.stringify([next?.round, next?.since]) !== were;
    });
    visiting = run.catch(() => {});
    return run;
  };
  const teamHost: CollabHost = {
    ...host,
    scope: () => team ?? host.scope(),
    onScope(cb) { scopeSubs.add(cb); return () => { scopeSubs.delete(cb); }; },
    request: (method, p, body) => request(method, p, body),
  };

  /**
   * One call to the Portal. The Portal says `access_removed` for a project; for a workspace it says only "not found". Once
   * this device has seen the app's shared state, "not found" means the person can no longer see the workspace. Without
   * this the room would call it "offline" and go on showing what it has.
   */
  async function request<R>(method: string, p: string, body?: unknown): Promise<R> {
    if (!host.request) throw new MiniApiError("network_error", "No host connection.");
    try { return await host.request<R>(method, p, body); }
    catch (e) {
      if (e instanceof MiniApiError && e.status === 404 && known.seen) throw new MiniApiError(e.code, e.message, 404, { ...(isRecord(e.detail) ? e.detail : {}), code: "access_removed" });
      // What waited goes out before this device read that the records are closed to this person. It is not refused: it waits
      // on, and `sayWaiting` tells of it once that is read.
      if (method === "POST" && e instanceof MiniApiError && e.status === 403 && isRecord(e.detail) && e.detail.can === "none") {
        void check();
        throw new MiniApiError("internal", e.message, 500);
      }
      throw e;
    }
  }

  const files = opts.files && Object.values(opts.files.fields).some((f) => f.length) ? teamFiles({
    ...opts.files, key, kv: host.kv, workspace,
    memory: () => (team ? memoryKey(team) : null),
    request,
    path: (room, action) => { if (!team) throw new Error(NO_TEAM); return path(team, room, action); },
    rows: () => (using === "team" && rooms ? [...rooms].flatMap(([table, room]) => room.entries().map((e) => ({ table, id: e.id, value: e.value, at: e.at, sent: !e.pending }))) : null),
    open: () => canAdd(),
    edits: () => atLeast(level(), "edit"),
    offline: () => offline || [...(rooms?.values() ?? [])].some((r) => r.status === "offline"),
    changed: () => call(stateSubs),
    arrived: (t) => call(tableSubs.get(t) ?? []),
    say: (m) => { notice = m; call(stateSubs); },
  }) : undefined;

  const canAdd = () => using === "team" && !!rooms && !offline && known.canWrite === true && atLeast(level(), "add") && [...rooms.values()].every((r) => r.status === "live");
  const numbers = teamNumbers({
    key, tables: opts.numbers ?? {}, request,
    path: (room, action) => { if (!team) throw new Error(NO_TEAM); return path(team, room, action); },
    rows: (t) => (using === "team" ? rooms?.get(t)?.entries().map((e) => ({ id: e.id, value: e.value, sent: !e.pending, own: isOwn(e.value, e.by, team?.self?.id ?? "") })) ?? null : null),
    open: canAdd,
    edits: () => atLeast(level(), "edit"),
    async write(t, moves) {
      const room = rooms?.get(t);
      // One that did not fit is tried again by itself.
      try { await room?.batch(moves.map((m) => ({ op: "set" as const, ...m }))); } finally { if (room) await answered(room, moves.map((m) => m.id)); }
    },
  });

  // ---- what the Portal says about sharing

  let retry: ReturnType<typeof setTimeout> | null = null, failed = 0;
  let visible = true;
  const later = () => {
    if (retry || closed || !visible) return;
    retry = setTimeout(() => { retry = null; void check(); }, offline ? SOON_MS[failed++] ?? RETRY_MS : RETRY_MS);
  };
  /** The newest read wins; an older answer that arrives late changes nothing. */
  let reads = 0;
  async function read(): Promise<void> {
    const s = team, mine = ++reads;
    if (!s) return;
    await recall(s);
    if (mine !== reads || team !== s) return;
    let r: Record<string, unknown>;
    try { r = await request<Record<string, unknown>>("GET", path(s, CONTROL)); }
    catch (e) {
      if (mine !== reads || team !== s) return;
      if (e instanceof MiniApiError && e.status === 404) {
        // Never seen here: an older Portal, or a person who can see a project but not its workspace.
        if (known.seen) { removed = true; offline = false; } else offline = false;
      } else if (e instanceof MiniApiError && e.status === 403) { removed = !!known.seen; offline = false; }
      else offline = true;
      later();
      return;
    }
    if (mine !== reads || team !== s) return;
    const doc = isRecord(r.doc) ? r.doc : r;
    const entry = isRecord(doc.entries) ? doc.entries.sharing : undefined;
    const caps = isRecord(r.capabilities) ? r.capabilities : isRecord(doc.capabilities) ? doc.capabilities : null;
    const role = (typeof r.role === "string" ? r.role : s.role) as CollabRole;
    const table = capabilitiesFor(role, "workspace");
    const people = readPeople(doc.entries), versions = readVersions(doc.entries), roles = readRoles(doc.entries);
    const said = isRecord(r.made) ? r.made : isRecord(doc.made) ? doc.made : null, can = said ? (isLevel(said.can) ? said.can : "view") : undefined;
    const were = JSON.stringify([known.people ?? {}, known.can, known.roles ?? null]);
    await amend(s, ({ can: _was, past: _past, ...k }) => ({
      ...k, seen: true, role, people, versions, roles, ...(can ? { can } : {}), ...(said?.past === true ? { past: true as const } : {}),
      sharing: isRecord(entry) && entry.tomb !== true ? readSharing(entry.value) : null,
      seq: isRecord(entry) && entry.tomb !== true && typeof entry.seq === "number" ? entry.seq : 0,
      canWrite: caps ? caps.canWrite === true : table.canWrite,
      canManage: caps ? caps.canManage === true : role === "owner" || role === "admin",
    }));
    if (mine !== reads || team !== s) return;
    offline = false; removed = false; failed = 0;
    stoppedAt = known.sharing?.on === false && isRecord(entry) && typeof entry.at === "number" ? entry.at : Number.POSITIVE_INFINITY;
    narrow(s);
    // An app may offer these names, and draws by who can do what, so it draws again when they change.
    if (using === "team" && JSON.stringify([people, can, roles]) !== were) for (const subs of tableSubs.values()) call(subs);
  }
  /** Be among the people the others see, or not any more. A name that did not arrive is written the next time the app looks. */
  async function enrol(s: CollabScope, inIt: boolean) {
    const id = s.self?.id, name = s.self?.name ?? "";
    if (!id || known.canWrite !== true || offline) return;
    // Someone with the app on two devices is there with the newer of the two, so the devices do not write over each other.
    const has = known.versions?.[id], version = opts.version && VERSION_RE.test(opts.version) && !newerVersion(has, opts.version) ? opts.version : has;
    if (inIt ? !name || (known.people?.[id] === name && version === has) : known.people?.[id] === undefined) return;
    const op = inIt ? { op: "set", id: PERSON + id, value: { name, ...(version ? { version } : {}) } } : { op: "del", id: PERSON + id };
    try { await request("POST", path(s, CONTROL, "/ops"), { session: `share_${Math.random().toString(36).slice(2)}`, ops: [op] }); }
    catch { return; }
    await amend(s, (k) => {
      const { [id]: _me, ...others } = k.people ?? {}, { [id]: _mine, ...theirs } = k.versions ?? {};
      return { ...k, people: inIt ? { ...others, [id]: name } : others, versions: inIt && version ? { ...theirs, [id]: version } : theirs };
    });
  }
  /** How far this person goes. An older Portal knows no levels: whoever may write changes everything. */
  const level = (): TeamLevel => {
    const by = known.sharing?.by.id;
    return known.can ?? (known.canWrite !== true ? "view" : known.canManage === true || (!!by && by === team?.self?.id) ? "manage" : "edit");
  };
  /** A room beside the records for small things that say something about them and hold none of them. */
  const keptIn = (room: string, what: Parameters<typeof teamKept>[0]["what"]) => teamKept({
    what,
    open: () => createCollabRoom<RecordValue>(teamHost, room, { scope: "team", presenceMs: 0, validate: (_id, v) => (isRecord(v) ? null : `a ${what.one} is an object`) }),
    on: () => using === "team" && !!rooms,
    offline: () => offline || [...(rooms?.values() ?? [])].some((r) => r.status === "offline"),
    level, me: () => me(), nameOf: (id) => nameOf(id, {}),
    async send(op) {
      if (!team) return "forbidden";
      let r: Record<string, unknown>;
      try { r = await request<Record<string, unknown>>("POST", path(team, room, "/ops"), { session: `kept_${Math.random().toString(36).slice(2)}`, ops: [op] }); } catch (e) { throw plain(e); }
      if (Array.isArray(r.applied) && r.applied.length === 1) return undefined;
      return Array.isArray(r.rejected) && isRecord(r.rejected[0]) && typeof r.rejected[0].code === "string" ? r.rejected[0].code : "invalid";
    },
    words: { offline: OFFLINE, closed: OPENING },
  });
  const views = keptIn(VIEWS, { one: "view", many: "views", rows: 60, bytes: 8 * 1024 });
  const starts = keptIn(STARTS, { one: "template", many: "templates", rows: 60, bytes: 8 * 1024 });
  // Who is in a meeting is said where the app says who has it open.
  const meets = teamMeets(keptIn(MEETS, { one: "meeting", many: "meetings", rows: MEET_LIMITS.kept, bytes: MEET_LIMITS.bytes }), () => (using === "team" && tables[0] !== undefined ? rooms?.get(tables[0]) : undefined), () => team?.self?.id ?? "");
  const reports = teamReports({
    open: () => createCollabRoom<RecordValue>(teamHost, REPORTS, { scope: "team", presenceMs: 0, validate: (_id, v) => (isRecord(v) ? null : "a report is an object") }),
    on: () => using === "team" && !!rooms,
    offline: () => offline || [...(rooms?.values() ?? [])].some((r) => r.status === "offline"),
    level, me: () => me(), nameOf: (id) => nameOf(id, {}), plain,
    words: { readOnly: "You can look at this report but not change it.", offline: OFFLINE, closed: OPENING },
  });
  /** Hand the role the Portal gave to the open rooms. */
  function narrow(s: CollabScope) {
    if (!known.role) return;
    const next = workspaceScope(s, known.role, known.canWrite === true && atLeast(level(), "add"));
    if (next.role === s.role && next.capabilities.canWrite === s.capabilities.canWrite) return;
    team = next;
    for (const cb of [...scopeSubs]) cb(next);
  }

  /** Write the shared state: one attempt, now or not at all. False when someone else wrote it first. */
  async function write(s: CollabScope, value: Sharing): Promise<boolean> {
    let r: Record<string, unknown>;
    try { r = await request<Record<string, unknown>>("POST", path(s, CONTROL, "/ops"), { session: `share_${Math.random().toString(36).slice(2)}`, ops: [{ op: "set", id: "sharing", value, ifSeq: known.seq ?? 0 }] }); }
    catch (e) { throw plain(e); }
    if (Array.isArray(r.applied) && r.applied.length === 1) {
      const a = r.applied[0] as { seq?: unknown };
      await amend(s, (k) => ({ ...k, sharing: value, seq: typeof a.seq === "number" ? a.seq : k.seq }));
      return true;
    }
    const why = Array.isArray(r.rejected) && isRecord(r.rejected[0]) ? r.rejected[0].code : undefined;
    if (why === "conflict") return false;
    throw new Error("The change was not saved. Try again.");
  }

  // ---- the shared rooms

  /** Why the Portal said that a change is not this person's to make. */
  const notYours = () => (atLeast(level(), "add") ? OWN_ONLY : level() === "none" ? BARRED : READ_ONLY);
  /** A record that this person may not change, though they may add: told before anything is sent. */
  const theirs = (t: string, id: string): boolean => {
    const e = level() === "add" ? rooms?.get(t)?.get(id) : undefined;
    return !!e && !e.pending && !isOwn(e.value, e.by, team?.self?.id ?? "");
  };
  function plain(e: unknown): Error {
    if (e instanceof CollabError && e.collabCode === "collab_invalid" && e.message.includes("(not_yours)")) return new Error(notYours());
    if (e instanceof CollabConflictError) return new Error(wasFirst(e.current as CollabEntry<RecordValue> | undefined));
    if (e instanceof CollabError && e.collabCode === "collab_too_large" && isRecord(e.detail) && "maxEntries" in e.detail) return new Error(FULL);
    if (e instanceof CollabError && e.collabCode === "collab_too_large") return new Error("This record is too large to share.");
    if (e instanceof MiniApiError && !(e instanceof CollabError)) {
      if (e.status === 413) return new Error(FULL);
      if (e.status === 403) return new Error(READ_ONLY);
      if (e.status === 0 || e.status >= 500 || e.code === "timeout") return new Error(OFFLINE);
    }
    return e instanceof Error ? e : new Error(String(e));
  }
  type Lost = [table: string, id: string, value: RecordValue, why: string];
  let lost: Lost[] = [];
  const lostSubs = new Set<(...l: Lost) => void>();
  /** Records being put back from here. When somebody else does it first there is nothing to say: it is back, as asked. */
  const backing = new Set<string>();
  const tellLost = () => {
    if (!lostSubs.size) return;
    const now = lost;
    lost = [];
    for (const l of now) for (const cb of [...lostSubs]) { try { cb(...l); } catch (e) { console.error("[mini] shared records listener failed", e); } }
  };
  const live = (r: CollabRoom<RecordValue, unknown>) => r.status === "live";
  /** The revision of the record beside each change that was not kept, when this device heard so. */
  const stoodAt = new Map<string, number>();
  /**
   * A change made on top of one that was not taken is not sent, and the room keeps it for later. Whoever made it has its answer here: what
   * fits went along, and the rest was told. So it is not kept: sent again whole, it would go over what others changed meanwhile.
   */
  const answered = async (room: TimedRoom, ids: readonly string[]) => {
    const kept = room.unsent().filter((w) => w.after && w.code === "conflict" && ids.includes(w.id));
    if (kept.length) await room.discardUnsent(kept).catch(() => {});
  };
  /** The tables, and what is said about them. */
  const everyRoom = () => [...(rooms?.values() ?? []), ...(talk ? [talk] : [])];
  async function openRooms(): Promise<Map<string, TimedRoom>> {
    if (rooms) return rooms;
    if (team && !known.cached) await amend(team, (k) => ({ ...k, cached: true }));
    const opened = new Map<string, TimedRoom>();
    if (team) await remember(team);
    try {
      // Who has the app open is said once, in the room of its first table.
      await Promise.all(tables.map(async (t, i) => { opened.set(t, onThisClock(await createCollabRoom<RecordValue>(teamHost, roomName(t), { scope: "team", ...(i ? { presenceMs: 0 } : {}), maxEntryBytes: 64 * 1024, validate: (_id, v) => (isRecord(v) ? null : "a record is an object") }))); }));
    } catch (e) { for (const r of opened.values()) r.close(); throw e; }
    if (closed) { for (const r of opened.values()) r.close(); return opened; }
    for (const [t, room] of opened) {
      const had = [...shown.keys()].filter((k) => k.startsWith(`${t}/`)).map((k) => k.slice(t.length + 1));
      track(t, room, new Set([...had, ...room.entries().map((e) => e.id)]));
      // One that went, or took in another, can be the one whose comments are open: that is told also when it is no news.
      room.subscribe("change", (e) => { if (clashing.size) rehome(t); track(t, room, [...e.entries.map((x) => x.id), ...e.removed]); if (using === "team") { call(tableSubs.get(t) ?? []); if (e.removed.length || e.entries.some((x) => joinedFrom(x.value).length)) call(stateSubs); } look(); });
      room.subscribe("presence", () => { look(); meets.came(); });
      room.subscribe("waiting", look);
      room.subscribe("unsent", (e) => { for (const w of e.writes) { const k = `${room.name}/${w.id}/${w.at}`; if (!stoodAt.has(k)) stoodAt.set(k, room.get(w.id)?.seq ?? 0); } });
      // The change on this device was not kept: what it said is not what the record was.
      room.subscribe("conflict", (e) => { const k = `${t}/${e.id}`, there = room.get(e.id); const w = was.get(k); if (!w?.gone || w.gone.by === team?.self?.id) was.delete(k); if (there) shown.set(k, there.value); if (!backing.has(k) && !alike(e.mine, (e.theirs ?? there)?.value) && !settled(k, there, e.mine)) notice = wasFirst(there); call(stateSubs); });
      // Changed with no connection, and not taken now: `set` settled long ago, so nobody else has the words any more.
      const refused = (e: { writes: CollabRefusedWrite[] }) => {
        for (const w of e.writes) {
          if (w.code === "conflict" && w.op === "set" && alike(w.value, room.get(w.id)?.value)) continue;
          if (w.code === "conflict" && w.op === "set" && !w.base && isNext(w.id) && room.get(w.id)) { if (notice?.endsWith(FIRST)) notice = undefined; continue; }
          if (w.code === "conflict" && w.op !== "arr" && !w.base && settled(`${t}/${w.id}`, room.get(w.id), w.op === "set" ? w.value : undefined)) continue;
          if (w.code === "conflict" && (w.op === "del" ? clashed(t, w.id) : w.op === "set" && isRecord(w.value) && isRecord(w.base) && clashed(t, w.id, w.value, w.base))) { if (notice?.endsWith(FIRST)) notice = undefined; continue; }
          const why = w.code === "conflict" ? wasFirst(room.get(w.id)) : w.code === "forbidden" ? `${READ_ONLY} What you changed while offline was not saved.` : w.code === "not_yours" ? `${notYours()} What you changed while offline was not saved.` : w.code === "too_large" ? "This record is too large to share." : "What you changed while offline was not saved.";
          if (w.code !== "conflict") notice = why;
          if (w.op === "set" && isRecord(w.value)) lost.push([t, w.id, w.value, why]);
        }
        tellLost();
        call(stateSubs);
      };
      room.subscribe("refused", (e) => {
        for (const w of e.writes) held.refused(t, w.id);
        // Refused as somebody else's to change, though as far as is known here this person changes everything: that was changed meanwhile.
        // The Portal is asked first, or they would be told something that is not so.
        if (atLeast(level(), "edit") && e.writes.some((w) => w.code === "not_yours")) void check().finally(() => { if (!closed) refused(e); });
        else refused(e);
      });
      room.subscribe("unsent", (e) => { notice = e.writes.length ? e.message : undefined; call(stateSubs); });
      room.subscribe("status", (e) => {
        if (e.status === "access-removed") void check();
        else if (e.status === "live" && offline) void check();
        else call(stateSubs);
        look();
      });
      room.subscribe("access", () => { call(stateSubs); call(tableSubs.get(t) ?? []); });
    }
    const said = await createCollabRoom<RecordValue>(teamHost, TALK, { scope: "team", presenceMs: 0, validate: (id, v) => (inTalkRoom(id, v) ? null : "not a comment") }).catch(() => null);
    if (closed) { for (const r of opened.values()) r.close(); said?.close(); return opened; }
    // A page that says how many comments a record has draws again too.
    said?.subscribe("change", () => { call(stateSubs); look(); for (const subs of tableSubs.values()) call(subs); });
    said?.subscribe("status", (e) => { if (e.status === "access-removed") void check(); look(); });
    said?.subscribe("unsent", (e) => { notice = e.writes.length ? e.message : undefined; call(stateSubs); });
    talk = said;
    // An app that waits for its records does not wait for this as well.
    void createCollabRoom<unknown>(teamHost, LINKS, { scope: "team", presenceMs: 0 }).then((room) => {
      if (closed || rooms !== opened) { room.close(); return; }
      links = room;
      const drawn = () => { call(stateSubs); for (const subs of tableSubs.values()) call(subs); };
      room.subscribe("change", drawn);
      drawn();
    }, () => {});
    rooms = opened;
    meets.came();
    look();
    // The records were there before the comments: a page that leads to them can now.
    if (using === "team") for (const subs of tableSubs.values()) call(subs);
    return opened;
  }

  // ---- what is new, and who is here

  /** Each shared record as this device last had it, and what became of those others touched. By `<table>/<id>`. */
  let shown = new Map<string, RecordValue>(), was = new Map<string, Was>(), wasIn = "";
  /** When a record that was here got its number, or another place in the list, which is no news. */
  const light = new Map<string, number>();
  /** The copy on this device was read, so what is not in `shown` was never here. */
  let recalled = false;
  let keeping: ReturnType<typeof setTimeout> | null = null;
  /** Before the rooms open and take the Portal's word: what the copy on this device holds is how the person last had it. */
  async function remember(s: CollabScope) {
    shown = new Map(); was = new Map(); wasIn = workspace(); recalled = false;
    const ws = workspace(), round = known.sharing?.at ?? 0;
    try {
      was = readWas(await host.kv.get(wasKey(s), ws), round);
      for (const t of tables) {
        const prefix = `collab/v1/t/${s.key}/${roomName(t)}/e/`;
        for (const [k, row] of await readKvPrefix(host.kv, prefix, ws)) if (isRecord(row) && row.tomb !== true && isRecord(row.value)) shown.set(`${t}/${k.slice(prefix.length)}`, timesHere(row.value));
      }
      recalled = true;
    } catch { /* the workspace moved on, or nothing is kept: then a change is named without what it was */ }
    await recallClashes(s, round);
  }

  // ---- changes made with no connection

  /** What this person and somebody else both changed, until this person says which stays. By `<table>/<id>`. */
  let clashing = new Map<string, Clash>(), clashesKept: Promise<void> = Promise.resolve();
  async function recallClashes(s: CollabScope, round = known.sharing?.at ?? 0) {
    try { const x = await host.kv.get(clashKey(s), workspace()); if (team?.key === s.key) clashing = readClashes(x, round); } catch { /* the workspace moved on */ }
  }
  async function keepClashes(next: Map<string, Clash>) {
    const s = team, round = known.sharing?.at;
    clashing = next;
    if (!s || round === undefined) return;
    // One write after another: two that go out at once may arrive the other way round, and the question that came last would be gone.
    const write = async () => {
      try { await (next.size ? host.kv.set(clashKey(s), { round, rows: [...next.values()] }, workspace()) : host.kv.delete(clashKey(s), workspace())); } catch { /* storage is full, or the workspace moved on: known while the app stays open */ }
    };
    clashesKept = clashesKept.then(write);
    await clashesKept;
    host.post?.("collab.local", { room: CONTROL, scopeKey: s.key, payload: { k: "clash" } });
  }
  /** A record as everyone had it when this person removed it. */
  const stood = new Map<string, RecordValue>();
  /** Somebody was first, and nothing of this person's is lost by it: both removed it, or it was removed here and put back as it was. */
  const settled = (k: string, there: unknown, mine: unknown) => (mine === undefined ? !there : alike(mine, stood.get(k)));
  /** A change was not taken because somebody else changed the same record. True when it is looked after here, and nothing has to be given back. */
  function clashed(t: string, id: string, value?: RecordValue, base?: RecordValue): boolean {
    const room = rooms?.get(t), there = room?.get(id), k = `${t}/${id}`, self = team?.self?.id;
    if (!room) return false;
    const by = there?.by ?? room.removedBy?.(id)?.by ?? "", who = { by, name: nameOf(by, there?.value), at: Date.now() };
    if (!value || !base) {
      if (!there) return true;
      // Only this person changed it since, on another device: they wanted it gone. Nor is it kept for a new place in the list.
      if (by === self || !weighty(wantedIn(gone.get(k), there.value)).length) { room.remove(id, { seen: true }).catch(() => {}); return true; }
      void keepClashes(addClash(clashing, { table: t, id, op: "del", mine: gone.get(k) ?? there.value, fields: [], ...who }));
      return true;
    }
    if (!there) {
      // Archiving or pinning something that somebody removed meanwhile has nothing left to do.
      const wanted = weighty(wantedIn(base, value));
      if (wanted.length) { void keepClashes(addClash(clashing, { table: t, id, op: "set", mine: value, fields: wanted, base: Object.fromEntries(wanted.map((f) => [f, base[f] ?? null])), ...who })); rehome(t); }
      return true;
    }
    const { send, fields } = takeApart(base, value, there.value), tried = joins.get(k), times = tried && Date.now() - tried.at < 60_000 ? tried.times + 1 : 1;
    // Somebody may be changing it at this very moment too: then it is taken apart once more, a few times at most.
    if (send && times > 3) { joins.delete(k); return false; }
    if (fields.length) void keepClashes(addClash(clashing, { table: t, id, op: "set", mine: value, fields, ...who }));
    if (send) {
      joins.set(k, { times, at: Date.now() });
      room.update(id, send, { base: there.value }).then(() => { if (!room.get(id)?.pending) joins.delete(k); }, (e) => {
        if (e instanceof CollabConflictError && clashed(t, id, send, there.value)) { if (notice?.endsWith(FIRST)) notice = undefined; }
        else { lost.push([t, id, value, plain(e).message]); tellLost(); }
        call(stateSubs);
      });
    }
    return true;
  }
  /** What was changed in a record that somebody joined into another meanwhile is a change to that one: said when it is known here which. */
  function rehome(t: string) {
    const room = rooms?.get(t);
    for (const [k, c] of room ? clashing : []) {
      const { base, mine } = c, into = c.table === t && c.op === "set" && base && !room?.get(c.id) ? homeIn(room?.entries() ?? [], c.id) : undefined;
      if (!into || !base) continue;
      const next = new Map(clashing), of = (v: RecordValue) => ({ ...into.value, ...Object.fromEntries(c.fields.map((f) => [f, v[f]])) });
      next.delete(k);
      void keepClashes(next);
      clashed(t, into.id, of(mine), of(base));
    }
  }
  const clashes = (): TeamClash[] => (using !== "team" || !rooms ? [] : [...clashing.values()].sort((a, b) => a.at - b.at).flatMap((c) => {
    const room = rooms?.get(c.table), now = room?.get(c.id), by = now?.by ?? room?.removedBy?.(c.id)?.by ?? c.by;
    return room ? asksOf(c, now?.value, by === team?.self?.id ? c.name : nameOf(by, now?.value), opts.reads?.(c.table)) : [];
  }));
  /** How often the part nobody else touched was sent again lately, by record. */
  const joins = new Map<string, { times: number; at: number }>();
  /** What a record this person removed was, while its removal waits. */
  const gone = new Map<string, RecordValue>();
  const waiting = (): TeamWaiting[] => (using !== "team" || !rooms ? [] : [...rooms].flatMap(([table, room]) => room.waiting().flatMap((w): TeamWaiting[] => {
    const was = isRecord(w.was) ? w.was : undefined, value = w.op === "del" ? was : isRecord(w.value) ? w.value : undefined;
    return value ? [{ table, id: w.id, what: w.op === "del" ? "removed" : was ? "changed" : "added", value, ...(was ? { was } : {}), at: w.at }] : [];
  })).sort((a, b) => b.at - a.at));
  /** What waited when the connection was gone, to say how it went when it is back. */
  const held = (() => {
    let keys = new Set<string>(), no = new Set<string>(), newest = 0, away = false, timer: ReturnType<typeof setTimeout> | null = null;
    const others = () => [...rooms?.values() ?? []].flatMap((r) => r.entries()).filter((e) => !e.pending && e.by !== team?.self?.id);
    const self = {
      back: undefined as TeamState["back"],
      refused(t: string, id: string) { no.add(`${t}/${id}`); },
      tookBack(t: string, id: string) { keys.delete(`${t}/${id}`); },
      clear() { keys = new Set(); no = new Set(); away = false; if (timer) clearTimeout(timer); timer = null; self.back = undefined; },
      /** Looked at after every change here and in the connection. */
      look() {
        if (using !== "team" || !rooms) { self.clear(); return; }
        const now = waiting();
        if (offline || [...rooms.values()].some((r) => r.status === "offline")) {
          if (!away) { self.clear(); newest = others().reduce((at, e) => Math.max(at, e.at), 0); }
          away = true;
          // One that went out leaves the list a moment before the connection is called back.
          for (const w of now) keys.add(`${w.table}/${w.id}`);
          return;
        }
        if (!away || now.length || everyRoom().some((r) => !live(r))) return;
        const back = { sent: [...keys].filter((k) => !no.has(k)).length, came: others().filter((e) => e.at > newest).length };
        self.clear();
        if (!back.sent && !back.came) return;
        self.back = back;
        timer = setTimeout(() => { self.clear(); call(stateSubs); }, BACK_MS);
      },
    };
    return self;
  })();
  /** These records are now as the room has them: keep what they were, where someone else changed or removed them. */
  function track(t: string, room: CollabRoom<RecordValue, unknown>, ids: Iterable<string>) {
    const self = team?.self?.id, since = sinceNow();
    let changed = false;
    for (const id of ids) {
      const k = `${t}/${id}`, now = room.get(id), had = shown.get(k), kept = was.get(k), old = kept && (kept.gone?.by === self || kept.at > since) ? kept : undefined;
      if (now) {
        // One's own change starts from what one saw: nothing about the record is new any more.
        if (now.pending || now.by === self) changed = was.delete(k) || changed;
        // Mini gave it its number, or somebody put the list in order: that says nothing of the record.
        else if (had && onlyLight(had, now.value)) {
          if (old) { was.set(k, { ...old, at: now.at }); changed = true; } else if (!madeSince(had, since)) light.set(k, now.at);
        }
        else if (old?.gone) { was.set(k, { at: now.at, value: old.value, by: [now.by], back: true }); changed = true; }
        else if (old && old.at !== now.at) {
          // Put back, and then changed: what is new is the change, by whoever made it.
          was.set(k, old.back ? { at: now.at, value: had ?? old.value, by: [now.by] } : { ...old, at: now.at, by: [...(old.by ?? []).filter((p) => p !== now.by), now.by].slice(-WAS_BY) });
          changed = true;
        } else if (!old && had && !sameData(had, now.value)) { was.set(k, { at: now.at, value: had, by: [now.by] }); changed = true; }
        // Made some time ago on a device that was offline, or brought along when its maker shared: new here all the same.
        else if (!old && !had && recalled && since && now.at > since && now.value.addedById === now.by && !madeSince(now.value, since)) { was.set(k, { at: now.at, value: {}, by: [now.by], fresh: true }); changed = true; }
        shown.set(k, now.value);
      } else {
        const by = room.removedBy?.(id) ?? (had && self ? { by: self, at: Date.now() } : undefined);
        // Without a word of who removed it, it went some other way: the whole table was deleted, or it is long ago.
        if (by?.by) { if (had) { was.set(k, { at: by.by === self ? Date.now() : by.at, value: had, gone: { by: by.by } }); changed = true; } }
        else changed = was.delete(k) || changed;
        shown.delete(k);
      }
    }
    if (changed && !keeping) keeping = setTimeout(() => { keeping = null; void keepWas(); }, 300);
  }
  const madeSince = (v: RecordValue, since: number) => typeof v.createdAt === "number" && v.createdAt > since;
  const sinceNow = () => (visit && visit.round === known.sharing?.at ? visit.since : 0);
  /** Keep it for the next time the app opens: the newest, and no more than fits. */
  async function keepWas() {
    const s = team, round = known.sharing?.at, since = sinceNow();
    if (!s || !rooms || round === undefined) return;
    let size = 0;
    // What this person removed waits a while for someone to put it back (its time is this device's), after what is news to them.
    const own = (w: Was) => w.gone?.by === s.self?.id;
    const rows = [...was].filter(([, w]) => (own(w) ? Date.now() - w.at < OWN_MS : w.at > since)).sort((a, b) => Number(own(a[1])) - Number(own(b[1])) || b[1].at - a[1].at).slice(0, WAS_ROWS).filter(([, w]) => { size += JSON.stringify(w.value).length; return size <= WAS_CHARS; });
    was = new Map(rows);
    try { await (rows.length ? host.kv.set(wasKey(s), { round, rows: Object.fromEntries(rows) }, wasIn) : host.kv.delete(wasKey(s), wasIn)); } catch { /* storage is full, or the workspace moved on: known while the app stays open */ }
    look();
  }
  const nameOf = (id: string, value?: RecordValue): string => {
    const found = known.people?.[id] ?? here().find((p) => p.id === id)?.name;
    return found ?? (value && value.addedById === id && typeof value.addedBy === "string" ? value.addedBy.slice(0, 80) : "");
  };
  /** That somebody was first, with who it was where that is known: never this person, who may have it open twice. */
  const wasFirst = (e?: CollabEntry<RecordValue>): string => changedFirst(!e || e.pending || !e.by || e.by === team?.self?.id ? "" : nameOf(e.by, isRecord(e.value) ? e.value : undefined));
  /** Everyone else in the first table's room, once each, also when they have the app open twice. */
  const here = (): { id: string; name: string }[] => {
    const room = using === "team" && tables[0] !== undefined ? rooms?.get(tables[0]) : undefined;
    const by = new Map((room?.presence() ?? []).map((p) => [p.id, p.name.trim().slice(0, 80)]));
    by.delete(team?.self?.id ?? "");
    return [...by].filter(([, name]) => name).map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  };
  const toldOf = (w: Was | undefined) => (w && !w.gone && !w.fresh ? { was: w.value, ...(w.back ? { back: true as const } : {}) } : {});
  /** On records that are there: one that was removed takes its comments out of sight, and brings them along when it is put back. One that was joined into another has them there. */
  const comments = (table?: string, id?: string): TeamComment[] => {
    const self = team?.self?.id, out: TeamComment[] = [];
    if (using !== "team" || !rooms || !talk) return out;
    const home = joinedHomes(rooms);
    const marks = lastMarks(), latest = new Map<string, number>();
    for (const e of talk.entries()) {
      const c = e.id.startsWith(MARK) ? null : readComment(e.value), now = c && home(c.table, c.id);
      if (!c || !now || (table !== undefined && (c.table !== table || now !== id))) continue;
      c.id = now;
      // On its way it carries no name yet: it is this person's.
      const mine = e.pending === true || e.by === self;
      // Whoever wrote it may have left since: then the name they had, which only says what to call them.
      const { name, first, ...what } = c, at = first === undefined ? e.at : Math.min(first, e.at);
      out.push({ key: e.id, ...what, by: mine ? team?.self?.name ?? "" : nameOf(e.by) || name, who: e.pending ? "" : e.by, mine, at, ...(first === undefined ? {} : { changed: true as const }), ...(e.pending ? { waiting: true as const } : {}) });
      latest.set(talkOf({ key: e.id, ...what }), Math.max(latest.get(what.re ?? e.id) ?? 0, at));
    }
    for (const c of out) {
      const m = marks.get(talkOf(c));
      if (m && !m.open && (m.waiting || m.at >= (latest.get(talkOf(c)) ?? 0))) c.done = { by: m.mine ? team?.self?.name ?? "" : nameOf(m.who) || m.name, mine: m.mine };
    }
    return out.sort((a, b) => a.at - b.at);
  };
  /** For each talk somebody settled or opened again: the last who did. */
  const lastMarks = () => {
    const self = team?.self?.id, out = new Map<string, { key: string; talk: string; open: boolean; name: string; who: string; mine: boolean; at: number; waiting: boolean }>();
    for (const e of talk?.entries() ?? []) {
      const m = e.id.startsWith(MARK) ? readMark(e.value) : null, had = m && out.get(m.talk);
      if (m && (!had || (!had.waiting && (e.pending || e.at > had.at)))) out.set(m.talk, { key: e.id, talk: m.talk, open: m.open, name: m.name, who: e.by, mine: !!e.pending || e.by === self, at: e.at, waiting: !!e.pending });
    }
    return out;
  };
  const news = (): TeamChange[] => {
    const v = visit, self = team?.self?.id;
    if (using !== "team" || !rooms || !v || v.round !== known.sharing?.at) return [];
    const out: TeamChange[] = [];
    for (const [table, room] of rooms) for (const e of room.entries()) {
      if (e.at <= v.since || !e.by || e.by === self || e.pending || light.get(`${table}/${e.id}`) === e.at) continue;
      const w = was.get(`${table}/${e.id}`), maker = typeof e.value.addedById === "string" ? e.value.addedById : e.by;
      // New to this person only when a teammate made it: one's own that Sam changed is a change by Sam.
      const added = maker !== self && !w?.back && (w?.fresh === true || madeSince(e.value, v.since)), first = added ? maker : e.by;
      const also = w?.back ? [] : [...new Set([...(w?.by ?? []), e.by])].filter((p) => p !== first && p !== self).map((p) => nameOf(p)).filter(Boolean);
      out.push({ table, id: e.id, by: nameOf(first, e.value), ...(also.length ? { also } : {}), at: e.at, ...toldOf(w), added, value: e.value });
    }
    const all = comments(), recordOf = (c: TeamComment) => rooms?.get(c.table)?.get(c.id)?.value ?? {};
    for (const c of all) if (!c.mine && c.at > v.since) {
      const to = c.re !== undefined && all.some((x) => x.mine && talkOf(x) === c.re && x.at <= c.at);
      out.push({ table: c.table, id: c.id, by: c.by, at: c.at, added: false, value: recordOf(c), said: { key: c.key, text: c.text, ...(to ? { answer: true as const } : {}), ...(c.meet ? { decided: true as const } : {}) } });
    }
    // Whoever asked hears that it is settled.
    const marks = lastMarks();
    for (const c of all) {
      const m = c.mine && c.re === undefined && c.done && !c.done.mine ? marks.get(c.key) : undefined;
      if (m && m.at > v.since) out.push({ table: c.table, id: c.id, by: c.done?.by ?? "", at: m.at, added: false, value: recordOf(c), said: { key: m.key, text: c.text, settled: true } });
    }
    for (const [k, w] of was) {
      const cut = k.indexOf("/");
      if (w.gone && w.gone.by !== self && w.at > v.since) out.push({ table: k.slice(0, cut), id: k.slice(cut + 1), by: nameOf(w.gone.by, w.value), at: w.at, added: false, value: w.value, gone: true });
    }
    return out.sort((a, b) => b.at - a.at);
  };
  /**
   * The time of the last change a teammate made, or undefined while a table has not arrived. Not one's own: they are never new, and
   * until the Portal tells of them they carry this device's time, which may run ahead of what others do next.
   */
  const last = (): number | undefined => {
    if (!rooms || everyRoom().some((r) => !live(r))) return undefined;
    const self = team?.self?.id;
    let at = 0;
    for (const r of everyRoom()) for (const e of r.entries()) if (!e.pending && e.by !== self && e.at > at) at = e.at;
    for (const w of was.values()) if (w.gone && w.gone.by !== self && w.at > at) at = w.at;
    return at;
  };
  let seeing: ReturnType<typeof setTimeout> | null = null, beat: ReturnType<typeof setTimeout> | null = null, said = "", looking = false;
  /** What is new and who is here is worked out once for a burst of changes, and told only when it is something else than before. */
  function look() {
    if (looking || closed) return;
    looking = true;
    queueMicrotask(() => {
      looking = false;
      if (closed) return;
      held.look();
      const now = using === "team" ? JSON.stringify([news().map((n) => [n.said?.key ?? n.id, n.at]), here(), waiting().map((w) => [w.table, w.id, w.at]), clashes().map((c) => c.key), held.back]) : "";
      if (now !== said) { said = now; call(stateSubs); }
      files?.look();
      numbers.look();
      if (visible && using === "team" && !seeing) seeing = setTimeout(() => { seeing = null; void seen(); }, SEEN_MS);
    });
  }
  /** What is on screen now has been seen. The first time there is nothing to compare with, so nothing is new. */
  async function seen() {
    const s = team, at = last(), round = known.sharing?.at;
    if (closed || !visible || !s || using !== "team" || at === undefined || round === undefined) return;
    // Written when something came, and now and then: an app that stays open does not write to the disk all day.
    const other = await see(s, (v) => {
      if (v?.round !== round) return { round, since: at, seen: at, left: Date.now() };
      return at > v.seen || Date.now() - v.left > BEAT_MS / 2 ? { ...v, seen: Math.max(v.seen, at), left: Date.now() } : v;
    });
    if (beat) clearTimeout(beat);
    beat = closed || !visible ? null : setTimeout(() => { beat = null; void seen(); }, BEAT_MS);
    if (other) look();
  }
  /** The app is on screen again, or was opened: after a while away, what came since it was last on screen is what is new. */
  const arrive = (v: Visit | null): Visit | null => (v && Date.now() - v.left > AWAY_MS ? { ...v, since: Math.max(v.since, v.seen), left: Date.now() } : v);
  function closeRooms() {
    const open = [...everyRoom(), ...(links ? [links] : [])];
    if (keeping) { clearTimeout(keeping); keeping = null; void keepWas(); }
    rooms = null; talk = null; links = null;
    shown = new Map(); was = new Map(); clashing = new Map(); gone.clear(); joins.clear(); held.clear();
    files?.reset();
    numbers.reset();
    for (const r of open) r.close();
    views.reset();
    starts.reset();
    meets.reset();
    reports.reset();
  }
  /** Take the shared records off this device. Changes that never reached the Portal stay, for the SDK to settle. */
  async function forget(s: CollabScope) {
    const ws = workspace();
    for (const room of [...numbers.rooms, ...tables.map(roomName), TALK, LINKS, REPORTS, VIEWS, STARTS, MEETS]) {
      const prefix = `collab/v1/t/${s.key}/${room}`;
      try {
        const rows = [...await readKvPrefix(host.kv, `${prefix}/e/`, ws), ...await readKvPrefix(host.kv, `${prefix}/a/`, ws)];
        await Promise.all([...rows.map(([k]) => host.kv.delete(k, ws)), host.kv.delete(`${prefix}/meta`, ws)]);
      } catch { return; /* the workspace moved on: the guard refused, and the copy goes the next time the app opens there */ }
    }
    try { await host.kv.delete(wasKey(s), ws); await host.kv.delete(clashKey(s), ws); await files?.forget(); } catch { return; }
    await amend(s, ({ cached: _gone, ...rest }) => rest);
  }

  // ---- one step at a time

  let chain: Promise<unknown> = Promise.resolve();
  const step = <R>(fn: () => Promise<R>): Promise<R> => { const run = chain.then(fn); chain = run.catch(() => {}); return run; };

  /** Make what is open agree with what is known: which records this person uses, and what may stay on the device. */
  const barred = () => known.sharing?.on === true && known.can === "none";
  /** When sharing stopped, by the Portal's clock. */
  let stoppedAt = Number.POSITIVE_INFINITY;
  /**
   * Somebody else stopped sharing while this person used the shared records. What they added that never got there, or got there
   * after the stop, is on no screen any more: it goes to their own records. What they made of someone else's is said as lost.
   */
  async function takeBack(): Promise<number> {
    const who = known.sharing?.stopped?.name || "Someone", self = team?.self?.id ?? "", why = `${who} stopped sharing these records before your change was sent.`;
    let kept = 0;
    for (const [t, room] of rooms ?? []) {
      const late = new Map(room.entries().filter((e) => e.pending || (e.by === self && e.at > stoppedAt)).map((e) => [e.id, e.value]));
      for (const w of room.unsent()) if (w.op === "set" && isRecord(w.value)) late.set(w.id, w.value);
      for (const [id, value] of late) {
        const own = isOwn(value, room.get(id)?.by ?? self, self) && await mine(t).set(id, value).then(() => true, () => false);
        if (own) kept++; else lost.push([t, id, value, why]);
      }
    }
    // Which of two stays is nobody's question any more. What this person wrote goes back to them.
    for (const c of clashing.values()) if (c.op === "set") lost.push([c.table, c.id, c.mine, why]);
    return kept;
  }
  /**
   * The records are not this person's to see any more, and changes of theirs still wait. They stay on the device and go out if
   * the records are shared with them again, but no screen shows them until then: the words are given back now.
   */
  function sayWaiting() {
    const say = (what: string) => `These records are not shared with you any more, so your ${what} was not sent. It goes out if you can see them again.`, why = say("change");
    const waits = [...rooms ?? []].flatMap(([t, room]) => room.entries().filter((e) => e.pending).map((e) => ({ t, e }))), said = (talk?.entries() ?? []).filter((e) => e.pending);
    if (removed) {
      // Mini leaves the workspace, and this app with it: the window says it, where the person is by then.
      const self = team?.self?.id ?? "", words = [...waits.filter(({ e }) => isOwn(e.value, self, self)).map(({ e }) => e.value), ...said.map((e) => e.value)].map((v) => ownWords(v)).filter(Boolean).join("\n\n");
      if (waits.length || said.length) host.post?.("toast", { tone: "error", text: `You can no longer see the records shared in ${team?.label.workspace || "that workspace"}, so your ${waits.length ? "change" : "comment"} was not sent. It goes out if you can see them again.`, ...(words ? { copy: words } : {}) });
      return;
    }
    if (said.length) notice = say("comment");
    for (const { t, e } of waits) lost.push([t, e.id, e.value, why]);
    for (const c of clashing.values()) if (c.op === "set") lost.push([c.table, c.id, c.mine, "These records are not shared with you any more, so your change was not saved."]);
  }
  const wanted = () => !!team && !removed && !barred() && known.sharing?.on === true && known.choice?.round === known.sharing.at && known.choice.using === "team";
  /** What was last said of sharing that somebody else stopped. */
  let stopped: string | undefined;
  async function settle() {
    const was = using, sharing = known.sharing;
    if (wanted()) {
      if (!rooms) {
        // Until they are here the app shows none of either: a private record must not be taken for a shared one.
        using = "team";
        if (was !== using) { call(stateSubs); for (const subs of tableSubs.values()) call(subs); }
        try { await openRooms(); }
        catch (e) { using = "mine"; closeRooms(); notice = plain(e).message; }
        await mark();
        call(stateSubs);
        for (const subs of tableSubs.values()) call(subs);
        return;
      }
      using = "team";
    } else {
      const over = was === "team" && !removed && known.seen && sharing?.on === false && sharing.stopped?.id !== team?.self?.id ? await takeBack() : null;
      if (was === "team" && (removed || barred())) sayWaiting();
      using = "mine";
      closeRooms();
      if (over !== null) notice = stopped = `${sharing?.stopped?.name || "Someone"} stopped sharing these records, so you see your own again.${over ? ` What you added and nobody got is with them.` : ""}`;
      // Shared again: the way back to them is worth more than the news that they stopped.
      else if (sharing?.on && notice === stopped) notice = undefined;
      if (team && known.cached && (removed || barred() || (known.seen && !sharing?.on))) await forget(team);
    }
    await mark();
    tellLost();
    call(stateSubs);
    if (was !== using) for (const subs of tableSubs.values()) call(subs);
  }
  /** Only an owner or admin can delete, so the files that an earlier Mini left when it deleted the records wait for one who has this one. */
  const sweep = async () => { if (files && known.sharing?.gone && known.canWrite === true && known.canManage === true && !offline && !removed && Number.isFinite(stoppedAt)) await files.swept(stoppedAt).catch(() => {}); };
  /**
   * This person uses the shared records on another computer already, and has none of their own here: they go on with the same
   * ones, without being asked again. With records of their own here they are asked, and what they chose on this device holds.
   */
  const goOn = async (s: CollabScope) => {
    const round = known.sharing?.on ? known.sharing.at : undefined, self = s.self?.id;
    if (round === undefined || known.choice || barred() || !self || !known.people?.[self]) return;
    if ((await Promise.all(tables.map((t) => mine(t).load()))).some((rows) => rows.length)) return;
    await amend(s, (k) => (k.choice ? k : { ...k, choice: { round, using: "team" } }));
  };
  const check = () => step(async () => { if (closed) return; await read(); if (closed) return; if (team && !offline && !removed) await goOn(team).catch(() => {}); await settle(); await sweep(); if (team && using === "team" && rooms) { await enrol(team, true); await copyIn(team).catch((e) => { notice = plain(e).message; call(stateSubs); }); } });

  /** The workspace this app is open in: what this device remembers of it. The Portal is asked after, so an app never waits for it to open. */
  async function enter() {
    closeRooms();
    reads++;
    using = "mine"; known = {}; visit = null; unkept = false; offline = false; removed = false; notice = undefined;
    const s = host.scope();
    if (s.kind === "personal" || !s.account || !s.self?.id) { team = null; return; }
    team = workspaceScope(s, s.role, s.capabilities.canWrite);
    try { const saved = await host.kv.get<Remembered>(memoryKey(team), workspace()); if (isRecord(saved)) known = saved as Remembered; } catch { /* nothing kept */ }
    narrow(team);
    if (wanted()) { using = "team"; await see(team, arrive); }
  }

  const offs: (() => void)[] = [];
  const hear = (type: string, cb: (e: MiniEvent) => void) => { try { const off = host.hostEvent?.(type, cb); if (off) offs.push(off); } catch { /* no event stream yet: opening the app and the retry still read it */ } };
  hear("portal.collab.ops", (e) => {
    const id = isRecord(e.target) ? String(e.target.id ?? "") : "";
    const room = id.slice(id.lastIndexOf("/") + 1);
    if (room === CONTROL) void check();
    else files?.heard(room);
  });
  for (const type of ["portal.resync", "hello", "events.lagged"]) hear(type, () => { if (team) void check(); });
  const offLocal = host.onLocal?.((m) => {
    if (m.room !== CONTROL || !team || m.scopeKey !== team.key) return;
    if (isRecord(m.payload) && m.payload.k === "clash") void recallClashes(team).then(() => { call(stateSubs); look(); });
    else if (isRecord(m.payload) && m.payload.k === "read") void see(team, (v) => v).then((other) => { if (other) { call(stateSubs); look(); } });
    else void check();
  });
  if (offLocal) offs.push(offLocal);
  offs.push(host.onScope((s) => {
    const next = s.kind === "personal" ? null : workspaceScope(s, s.role, s.capabilities.canWrite).key;
    if (next !== (team?.key ?? null)) void step(async () => { await enter(); call(stateSubs); for (const subs of tableSubs.values()) call(subs); await settle(); await read(); await settle(); });
    else if (team) void check();
  }));
  const offVisible = host.onVisibility?.((v) => {
    visible = v;
    if (!v && retry) { clearTimeout(retry); retry = null; }
    if (!v && seeing) { clearTimeout(seeing); seeing = null; }
    if (!v && beat) { clearTimeout(beat); beat = null; }
    const s = team;
    if (s && using === "team") void (v ? see(s, arrive).then(look) : see(s, (x) => (x ? { ...x, left: Date.now() } : x)));
    if (v && (offline || removed)) void check();
  });
  if (offVisible) offs.push(offVisible);
  await step(enter);
  const opened = step(settle), checked = team ? check() : opened;

  // ---- what the app and the bar use

  const mineStores = new Map<string, RecordStore>();
  const mine = (t: string) => {
    let s = mineStores.get(t);
    if (!s) {
      s = opts.mine(t);
      mineStores.set(t, s);
      offs.push(s.subscribe(() => { if (using === "mine") call(tableSubs.get(t) ?? []); }));
    }
    return s;
  };
  const roomOf = (t: string) => (using === "team" ? rooms?.get(t) : undefined);
  /** What is changed while the shared records are still on their way waits for them. Undefined: this person uses their own. */
  const arriving = async (t: string): Promise<TimedRoom | undefined> => {
    if (using !== "team") return undefined;
    await chain;
    const room = roomOf(t);
    // They could not be opened after all. It is not put among this person's own instead: it was meant for everyone.
    if (!room) throw new Error(OPENING);
    return room;
  };
  const stores = new Map<string, RecordStore>();
  const store = (t: string): RecordStore => {
    if (!tableSubs.has(t)) throw new CollabError("collab_invalid", `This app has no table called "${String(t).slice(0, 60)}".`);
    let s = stores.get(t);
    if (s) return s;
    mine(t);
    s = {
      async load() {
        const room = roomOf(t);
        if (room) return room.entries().map((e) => ({ id: e.id, value: e.value, ...(e.at ? { at: e.at } : {}) }));
        return using === "team" ? [] : mine(t).load();
      },
      async set(id, value, base) {
        const room = roomOf(t) ?? await arriving(t);
        if (!room) return mine(t).set(id, value, base);
        if (room.readOnly) throw new Error(READ_ONLY);
        if (theirs(t, id)) throw new Error(OWN_ONLY);
        files?.wrote(t, value, base);
        try {
          try { await room.update(id, value, base ? { base } : undefined); }
          catch (e) {
            // Somebody changed it at the same moment. Where both changes fit, as when each put a photo on it, both are kept.
            const there = e instanceof CollabConflictError && base ? room.get(id) : undefined, both = there && base ? takeApart(base, value, there.value) : undefined;
            if (!there || !both || both.fields.length) throw e;
            // Nothing to send: both did the very same, such as the same step before the record is finished.
            if (both.send) await room.update(id, both.send, { base: there.value });
            if (notice?.endsWith(FIRST)) { notice = undefined; call(stateSubs); }
            await answered(room, [id]);
          }
          files?.look();
        } catch (e) {
          const said = plain(e);
          if (room.unsent().some((w) => w.id === id)) { await answered(room, [id]); if (said.message.endsWith(FIRST) && !notice) { notice = said.message; call(stateSubs); } }
          throw said;
        }
      },
      async remove(id) {
        const room = roomOf(t) ?? await arriving(t);
        if (!room) return mine(t).remove(id);
        if (room.readOnly) throw new Error(READ_ONLY);
        if (theirs(t, id)) throw new Error(OWN_ONLY);
        const k = `${t}/${id}`, had = room.get(id);
        if (had) gone.set(k, had.value);
        if (had && !had.pending) stood.set(k, had.value); else stood.delete(k);
        try {
          // As this person saw it: when it goes out later and somebody changed it meanwhile, they are asked.
          for (let times = 0; ; times++) try { await room.remove(id, { seen: true }); break; }
          catch (e) {
            const there = room.get(id);
            const mine = !there || there.by === team?.self?.id || (!!had && !weighty(wantedIn(had.value, there.value)).length);
            if (!(e instanceof CollabConflictError) || (there && (times > 2 || !mine))) throw e;
            // What stands in the way is their own last change, or only its place in the list: as they see it now, then. Or somebody else removed it too: it is gone, as this person wants it.
            if (notice?.endsWith(FIRST)) { notice = undefined; call(stateSubs); }
            if (!there) break;
          }
          await answered(room, [id]);
        }
        // Not taken: it was never gone, so nobody put it back.
        catch (e) { was.delete(k); look(); await answered(room, [id]); throw plain(e); }
      },
      subscribe(cb) { const subs = tableSubs.get(t); subs?.add(cb); return () => { subs?.delete(cb); }; },
      get readOnly() { return roomOf(t)?.readOnly ?? mine(t).readOnly; },
    };
    stores.set(t, s);
    return s;
  };

  const me = () => ({ id: team?.self?.id ?? "", name: team?.self?.name || "Someone" });
  const state = (): TeamState => {
    const s = known.sharing ?? null, shared = !!team && !removed && s?.on === true;
    const canWrite = !!team && !removed && known.canWrite === true;
    const open = using === "team" && rooms ? [...rooms.values()] : [];
    // These go through every shared record or everyone here, and most who ask for the state (each row of a page) want something else.
    const once = <V>(work: () => V): (() => V) => { let got: { v: V } | undefined; return () => { got ??= { v: work() }; return got.v; }; };
    const fresh = once(() => news().length), waits = once(() => waiting().length), asks = once(() => clashes().length), others = once(() => here().map((p) => p.name));
    return {
      available: !!team && known.seen === true, workspace: team?.label.workspace ?? "", ...(host.scope().label.project ? { project: host.scope().label.project } : {}), shared,
      ...(shared && s.by.name ? { sharedBy: s.by.name } : {}),
      using, undecided: shared && !barred() && known.choice?.round !== s.at,
      readOnly: open.length > 0 && open.every((r) => r.readOnly), offline: offline || open.some((r) => r.status === "offline"), removed, opening: using === "team" && !rooms,
      // Once somebody said who can do what, sharing again is for who manages.
      canShare: canWrite && (!known.roles || level() === "manage"), canStop: shared && canWrite && level() === "manage", canDelete: canWrite && known.canManage === true,
      kept: !!team && s?.on === false && !s.gone,
      ...(notice ? { notice } : {}),
      get waiting() { return waits() || undefined; }, get clashes() { return asks() || undefined; }, ...(held.back ? { back: held.back } : {}),
      unsent: using === "team" ? everyRoom().reduce((n, r) => n + r.unsent().length, 0) : 0,
      get news() { return fresh(); }, get here() { return others(); }, talk: using === "team" && !!talk,
      can: using === "team" ? level() : "manage", there: level(), barred: !!team && !removed && barred(), past: using === "team" && !!rooms && known.past === true && level() !== "none",
      canSetRoles: !!team && !removed && known.can !== undefined && canWrite && (level() === "manage" || (!shared && !known.roles)),
    };
  };
  const needTeam = (): CollabScope => {
    if (!team || !known.seen) throw new Error(NO_TEAM);
    if (removed) throw new Error("You no longer have access to this workspace.");
    return team;
  };
  async function choose(s: CollabScope, which: "mine" | "team") {
    const round = known.sharing?.on ? known.sharing.at : undefined;
    if (round === undefined) throw new Error("Nobody is sharing this app's records.");
    await amend(s, (k) => ({ ...k, choice: { round, using: which } }));
    // The app's other panes here follow at once.
    host.post?.("collab.local", { room: CONTROL, scopeKey: s.key, payload: { k: "choice" } });
    await settle();
    await enrol(s, which === "team");
  }

  /** Refused before anything is sent: more than a shared table takes. */
  async function fits() {
    for (const t of tables) {
      const rows = await mine(t).load();
      if (rows.length > ROOM_ROWS) throw new Error(`A shared table holds ${ROOM_ROWS.toLocaleString("en-US")} records, and this app has ${rows.length.toLocaleString("en-US")} in one. Remove some, or share without them.`);
      const sizes = rows.map((r) => new TextEncoder().encode(JSON.stringify(r.value)).length);
      if (sizes.some((n) => n > ENTRY_BYTES)) throw new Error("One of your records is too large to share. Make it shorter, or share without them.");
      if (sizes.reduce((n, x) => n + x, 0) > ROOM_BYTES) throw new Error("Your records are too large to share together. Remove some, or share without them.");
    }
  }
  /** This person's own records, into the ones they just shared. Offline they wait like any change; after a crash it goes on. */
  async function copyIn(s: CollabScope) {
    if (known.copying === undefined || known.copying !== known.sharing?.at || !rooms) return;
    try {
      const home = joinedHomes(rooms);
      for (const t of tables) {
        const room = rooms.get(t), rows = (await mine(t).load()).filter((r) => {
          // Shared before, and changed here since: the newer of the two goes, as it stays when a copy is kept.
          const there = room?.get(r.id);
          // The team made it one with another since: that one has it, and it would be there twice again.
          if (!there && home(t, r.id)) return false;
          // Somebody who joins brings what is not there yet, and never writes over what the team made of a record.
          return !there || (known.sharing?.by.id === team?.self?.id && (r.at ?? 0) > there.at);
        });
        for (const r of rows) files?.wrote(t, r.value);
        if (room && rows.length) await room.batch(rows.map((r) => ({ op: "set" as const, id: r.id, value: r.value })));
        files?.look();
      }
    } catch (e) { throw new Error(`${known.sharing?.by.id === team?.self?.id ? "Sharing is on" : "The shared records are open"}, but not all of your records went along: ${plain(e).message} They are still on this device.`); }
    finally {
      await amend(s, ({ copying: _done, ...rest }) => rest);
    }
  }
  async function erase(s: CollabScope) {
    const left = "Sharing is off, but the shared records could not be deleted. Press Share to find Delete the ones shared before.";
    try { await files?.erase(); for (const room of [TALK, LINKS, REPORTS, VIEWS, STARTS, MEETS, ...numbers.rooms, ...tables.map(roomName)]) await request("DELETE", path(s, room)); } catch { throw new Error(left); }
    if (known.sharing && !(await write(s, { ...known.sharing, on: false, gone: true }).catch(() => false))) throw new Error(left);
    // Who could do what goes with the records: whoever shares next starts anew.
    if (known.roles) {
      const ops = [...Object.keys(known.roles.people).map((id) => ({ op: "del", id: ROLE + id })), { op: "del", id: ROLES }];
      for (let i = 0; i < ops.length; i += 50) await sayBeside(s, ops.slice(i, i + 50)).catch(() => {});
      await amend(s, (k) => ({ ...k, roles: null }));
    }
    call(stateSubs);
  }

  /** Mini lets go of the names it keeps of these records for the team: on the shelf, in "What changed", in its list of discussions. */
  const letGoOfNames = () => host.post?.("shared.gone", { under: RECORD });

  /** What `now` last had the Portal keep of a record, until the room has it too. */
  const sent = new Map<string, number>();

  /** Say something beside the switch, straight to the Portal: a limit that waits in a queue is none. */
  async function sayBeside(s: CollabScope, ops: Record<string, unknown>[]) {
    let r: Record<string, unknown>;
    try { r = await request<Record<string, unknown>>("POST", path(s, CONTROL, "/ops"), { session: `share_${Math.random().toString(36).slice(2)}`, ops }); }
    catch (e) { throw plain(e); }
    const no = Array.isArray(r.rejected) && isRecord(r.rejected[0]) ? String(r.rejected[0].code) : "";
    if (no) throw new Error(no === "not_yours" ? "Only the people who manage this app can say who can do what." : no === "conflict" ? "Someone else changed this first. Try again." : "The change was not saved. Try again.");
  }

  /** The words of a comment, where they can be sent. */
  const words = (said: string): string => {
    const text = said.trim();
    if (!text) throw new Error("Write your comment first.");
    if (text.length > COMMENT_CHARS) throw new Error(`A comment takes ${COMMENT_CHARS.toLocaleString("en-US")} letters, and this one has ${text.length.toLocaleString("en-US")}. Make it shorter.`);
    return text;
  };
  /** The room of the comments, where something can be said now. */
  const talkable = () => {
    const room = talk;
    if (!room || using !== "team") throw new Error(using === "team" ? OPENING : "These records are not shared.");
    if (room.readOnly) throw new Error(READ_ONLY);
    // Said now or not at all: a question that arrives a day later answers nothing.
    if (offline || !live(room)) throw new Error(OFFLINE);
    return room;
  };
  const newKey = (lead: string) => `${lead}${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  const signed = () => (team?.self?.name ? { by: team.self.name.slice(0, 80) } : {});
  /** Close to full, what nobody sees any more makes place: what was said on records that are gone, and the marks of talks that are. */
  async function spare(room: CollabRoom<RecordValue, unknown>) {
    const all = room.entries();
    if (all.length < ROOM_ROWS - COMMENTS_SPARE || !everyRoom().every(live)) return;
    const talks = new Set(all.flatMap((e) => { const c = e.id.startsWith(MARK) ? null : readComment(e.value); return c ? [talkOf({ key: e.id, ...c })] : []; }));
    const home = joinedHomes(rooms ?? new Map());
    const idle = all.filter((e) => { const c = inTalkRoom(e.id, e.value); return !c || !home(c.table, c.id) || ("talk" in c && !talks.has(c.talk)); }).sort((a, b) => a.at - b.at).slice(0, COMMENTS_SPARE);
    if (idle.length) await room.batch(idle.map((e) => ({ op: "del" as const, id: e.id }))).catch(() => {});
    else if (all.length >= ROOM_ROWS) throw new Error("There is no room for more comments here. Take back ones nobody needs.");
  }
  /** Something said about a shared record: in a talk (`re`), or decided in a meeting (`meet`). */
  async function speak(t: string, id: string, said: string, { re, meet }: { re?: string | undefined; meet?: string }) {
    const text = words(said), room = talkable();
    // About one that was joined into another a moment ago: it is said about that one.
    const on = joinedHomes(rooms ?? new Map())(t, id);
    if (!on) throw new Error("Someone removed this record.");
    await spare(room);
    // An answer to an answer goes on in the same talk.
    const to = re === undefined ? undefined : readComment(room.get(re)?.value)?.re ?? re;
    try { await room.update(newKey("c-"), { t, r: on, text, ...(to ? { re: to } : {}), ...(meet ? { meet } : {}), ...signed() }); } catch (e) { throw plain(e); }
  }

  const linked = (table: string, id: string): RecordLinks => { const room = links; return using === "team" && room ? linksOf((k) => room.get(k)?.value, { table, id }, joinedFrom(roomOf(table)?.get(id)?.value), me().id) : NO_LINKS; };
  return {
    state, me,
    may(what, t, id) {
      if (using !== "team") return true;
      const can = level(), room = t === undefined ? undefined : roomOf(t);
      if (what === "manage") return can === "manage";
      if (!rooms || !atLeast(can, "add") || room?.readOnly) return false;
      return what === "add" || (id === undefined || t === undefined ? atLeast(can, "edit") : !theirs(t, id));
    },
    roles: () => known.roles ?? null,
    setRole: ({ can, person }) => step(async () => {
      await read();
      const s = needTeam();
      if (offline) { call(stateSubs); throw new Error(OFFLINE); }
      if (!state().canSetRoles) throw new Error(known.can === undefined ? "Your team's Portal has to be updated before you can say who can do what." : "Only the people who manage this app can say who can do what.");
      const said = known.roles, self = me(), on = known.sharing?.on ? known.sharing.by : null, owner = said?.owner ?? (on?.id ? on : self);
      if (person && person.id === owner.id) throw new Error(`${owner.id === self.id ? "You look" : `${owner.name || "This person"} looks`} after this app, so that stays as it is.`);
      const stamp = { by: self, at: Date.now() }, ops: Record<string, unknown>[] = [];
      if (!said || !person) ops.push({ op: "set", id: ROLES, value: { all: person ? "edit" : (can ?? "edit"), owner, ...stamp } });
      if (person) ops.push(can ? { op: "set", id: ROLE + person.id, value: { can, name: person.name.slice(0, 80), ...stamp } } : { op: "del", id: ROLE + person.id });
      await sayBeside(s, ops);
      await read();
      host.post?.("collab.local", { room: CONTROL, scopeKey: s.key, payload: { k: "roles" } });
      await settle();
      if (everyoneSees(said ?? null) && !everyoneSees(known.roles ?? null)) letGoOfNames();
    }),
    people: () => (using === "team" ? Object.entries(known.people ?? {}).filter(([id]) => levelOf(known.roles ?? null, id) !== "none").map(([id, name]) => { const version = known.versions?.[id]; return { id, name, ...(version ? { version } : {}) }; }).sort((a, b) => a.name.localeCompare(b.name)) : []),
    async now(t, id, given) {
      const s = team, room = roomOf(t), value = given && room ? room.sentAs(id, given) : given;
      if (!s || using !== "team") throw new Error("These records are not shared.");
      if (!room) throw new Error(OPENING);
      if (room.readOnly) throw new Error(READ_ONLY);
      if (theirs(t, id)) throw new Error(OWN_ONLY);
      if (offline || room.status === "offline") throw new Error("The workspace cannot be reached right now, so nothing was changed. Try again later.");
      const k = `${t}/${id}`, had = room.get(id), seen = had?.seq ?? 0;
      // Half a number: this device's own change to it is still on its way.
      if (!Number.isSafeInteger(seen)) throw new Error("This record is still being saved. Try again in a moment.");
      // The room hears of a change made this way a moment later, so a second one builds on what the Portal said of the first.
      const seq = Math.max(seen, sent.get(k) ?? 0);
      // With what it was changed from, a teammate's change of another field a moment ago is no reason to refuse this one: the Portal keeps both.
      const base = had && seq === seen ? room.sentAs(id, had.value) : undefined;
      /** Until the app shows it too: what is asked next may be about this record. */
      const shown = async (at: number) => { sent.set(k, at); for (let i = 0; i < 40 && !closed && (value ? (room.get(id)?.seq ?? 0) < at : !!room.get(id)); i++) await new Promise((r) => setTimeout(r, 50)); };
      let r: Record<string, unknown>;
      try { r = await request<Record<string, unknown>>("POST", path(s, roomName(t), "/ops"), { session: `now_${Math.random().toString(36).slice(2)}`, ops: [value ? { op: "set", id, value, ifSeq: seq, ...(base ? { base } : {}) } : { op: "del", id, ifSeq: seq }] }); }
      catch (e) {
        const why = plain(e);
        if (why.message !== OFFLINE) throw why;
        // No answer is not a no: look whether it arrived, so that nobody is told to do it twice.
        const unsure = new Error("The workspace stopped answering, so it is not known whether this change was saved. Look at the record before trying again.");
        let doc: Record<string, unknown>;
        try { const g = await request<Record<string, unknown>>("GET", path(s, roomName(t))); doc = isRecord(g.doc) ? g.doc : g; } catch { throw unsure; }
        const there = isRecord(doc.entries) ? doc.entries[id] : undefined, at = isRecord(there) && typeof there.seq === "number" ? there.seq : 0;
        const live = isRecord(there) && there.tomb !== true;
        if (value ? live && at > seq && sameData(there.value, value) : !live) return shown(at);
        throw unsure;
      }
      if (Array.isArray(r.applied) && r.applied.length === 1) { const a = r.applied[0] as { seq?: unknown }; return shown(typeof a.seq === "number" ? a.seq : seq); }
      const code = Array.isArray(r.rejected) && isRecord(r.rejected[0]) ? String(r.rejected[0].code) : "";
      throw new Error(code === "conflict" ? wasFirst(room.get(id)) : code === "forbidden" ? READ_ONLY : code === "not_yours" ? notYours() : "The change was not saved. Try again.");
    },
    past: teamPast({
      sent: (t, id, value) => roomOf(t)?.sentAs(id, value) ?? value,
      me: () => team?.self?.id ?? "",
      nameOf: (id) => known.people?.[id] ?? "",
      async ask(method, t, action, query, body) {
        const s = team;
        if (!s || using !== "team") throw new Error("These records are not shared.");
        if (offline) throw new Error(OFFLINE);
        const q = new URLSearchParams(query).toString();
        try { return await request<unknown>(method, path(s, roomName(t), action) + (q ? `&${q}` : ""), body); }
        catch (e) {
          // The Portal keeps it, but this person's own Mini is from before it could be asked for.
          if (action === "/past" && [404, 405].includes((e as { status?: number }).status ?? 0)) throw new Error(OLD_MINI);
          throw e instanceof MiniApiError && e.status === 403 && method === "GET" ? new Error(BARRED) : plain(e);
        }
      },
      writable(t) {
        const room = roomOf(t);
        if (!room) throw new Error(OPENING);
        if (room.readOnly) throw new Error(READ_ONLY);
        if (offline || room.status === "offline") throw new Error(OFFLINE);
      },
      async shown(t, at) {
        for (const [id, seq] of at) sent.set(`${t}/${id}`, seq);
        for (let i = 0; i < 40 && !closed && at.some(([id, seq]) => (roomOf(t)?.get(id)?.seq ?? 0) < seq); i++) await new Promise((r) => setTimeout(r, 50));
        // One of them may name a file again that was about to go.
        files?.look();
      },
      why: (code) => (code === "forbidden" ? READ_ONLY : code === "not_yours" ? notYours() : "The change was not saved. Try again."),
    }),
    comments,
    written: (table, id) => (using === "team" ? (roomOf(table)?.written(id) ?? null) : null),
    abroad: () => using === "team" && [...(rooms?.values() ?? [])].some((r) => r.abroad()),
    links: linked,
    approvals() {
      // What was asked of a record that was joined into another stands once, with that one.
      const all = new Map<string, ReturnType<TeamRecords["approvals"]>[number]>(), home = joinedHomes(rooms ?? new Map());
      for (const e of using === "team" && links ? links.entries() : []) {
        const on = linkEntryOf(e.id), id = on?.what === "approval" ? home(on.table, on.id) : undefined, r = on && id && roomOf(on.table)?.get(id), approval = on && r && linked(on.table, r.id).approval;
        if (approval) { const key = recordKeyOf({ table: on.table, id: r.id }); all.set(key, { table: on.table, id: r.id, value: r.value, approval, at: Math.max(e.at, all.get(key)?.at ?? 0) }); }
      }
      return [...all.values()].sort((a, b) => b.at - a.at);
    },
    comment: (t, id, said, re) => speak(t, id, said, { re }),
    decide: (t, id, said, meet) => speak(t, id, said, { meet }),
    async recomment(k, said) {
      const text = words(said), room = talkable(), e = room.get(k), was = readComment(e?.value);
      if (!e || !was) throw new Error("This comment was taken back.");
      if (!e.pending && e.by !== team?.self?.id) throw new Error("Only the person who said it can change it.");
      if (was.text === text) return;
      try { await room.update(k, { t: was.table, r: was.id, text, ...(was.re ? { re: was.re } : {}), ...(was.meet ? { meet: was.meet } : {}), said: was.first ?? e.at, ...signed() }); } catch (x) { throw plain(x); }
    },
    async settle(k, done) {
      const room = talkable(), c = comments().find((x) => x.key === k);
      if (!c) throw new Error("This comment was taken back.");
      if (!!c.done === done) return;
      await spare(room);
      const id = talkOf(c), self = team?.self?.id;
      // A mark is one's own, so that whoever may only add records can settle what they asked as well. One's older ones say nothing more.
      const older = room.entries().filter((e) => e.id.startsWith(MARK) && e.by === self && readMark(e.value)?.talk === id);
      try { await room.batch([{ op: "set", id: newKey(MARK), value: { t: c.table, r: c.id, done: id, ...(done ? {} : { open: true }), ...signed() } }, ...older.map((e) => ({ op: "del" as const, id: e.id }))]); } catch (e) { throw plain(e); }
    },
    async uncomment(k) {
      const room = talk, e = room?.get(k);
      if (!room || !e) return;
      if (!e.pending && e.by !== team?.self?.id) throw new Error("Only the person who said it can take it back.");
      if (offline || !live(room)) throw new Error(OFFLINE);
      try { await room.remove(k); } catch (x) { throw plain(x); }
    },
    records: () => (using === "team" && rooms ? [...rooms].flatMap(([table, room]) => room.entries().map((e) => ({ table, id: e.id, value: e.value, at: e.at }))).sort((a, b) => b.at - a.at) : []),
    record: (table, id) => roomOf(table)?.get(id),
    room: ROOM_ROWS,
    async many(t, ops, saved) {
      const room = roomOf(t);
      if (!room) throw new Error(using === "team" ? OPENING : "These records are not shared.");
      if (room.readOnly) throw new Error(READ_ONLY);
      if (ops.some((o) => theirs(t, o.id))) throw new Error(OWN_ONLY);
      if (offline || room.status !== "live") throw new Error(OFFLINE);
      const size = (v: RecordValue) => new TextEncoder().encode(JSON.stringify(v)).length;
      const after = new Map(room.entries().map((e) => [e.id, size(e.value)]));
      for (const o of ops) {
        if (!o.value) { after.delete(o.id); continue; }
        const n = size(o.value);
        if (n > ENTRY_BYTES) throw new Error("One of the records is too large to share. Make it shorter.");
        after.set(o.id, n);
      }
      if (ops.some((o) => o.value) && (after.size > ROOM_ROWS || [...after.values()].reduce((n, x) => n + x, 0) > ROOM_BYTES)) throw new Error(`A shared table holds ${ROOM_ROWS.toLocaleString("en-US")} records and 4 MB, and this is more. Bring in fewer.`);
      for (const o of ops) if (o.value) files?.wrote(t, o.value, o.base);
      // Somebody was there first: with one that is to go, or to come back, and stands otherwise than this act took it to be.
      const beaten: number[] = [], ask = ops.flatMap((o, i) => {
        const there = room.get(o.id);
        if (o.value ? there && !o.base : !there || (o.base && !sameData(there.value, o.base))) { beaten.push(i); return []; }
        return [{ i, op: o.value ? { op: "set" as const, id: o.id, value: o.value, ...(o.base ? { base: o.base } : { ifSeq: 0 }) } : { op: "del" as const, id: o.id, seen: true as const } }];
      });
      const send = async (list: typeof ask) => {
        const refused: { i: number; e: Error }[] = [];
        if (list.length) await room.batch(list.map((x) => x.op), { onApplied: (n) => { const x = list[n]; if (x) saved(x.i); }, onRefused: (n, e) => { const x = list[n]; if (x) refused.push({ i: x.i, e }); } });
        const other = refused.find((r) => !(r.e instanceof CollabConflictError));
        if (other) throw other.e;
        return refused.map((r) => r.i);
      };
      try {
        // Where both changes fit, both are kept, as in `set`. What stands in the way of a removal may be this person's own last change.
        const again = (await send(ask)).flatMap((i): typeof ask => {
          const o = ops[i], there = o && room.get(o.id), both = o?.value && o.base && there ? takeApart(o.base, o.value, there.value) : undefined;
          if (there && both?.send && !both.fields.length) return [{ i, op: { op: "set", id: there.id, value: both.send, base: there.value } }];
          if (there && !o?.value && there.by === team?.self?.id) return [{ i, op: { op: "del", id: there.id, seen: true } }];
          beaten.push(i);
          return [];
        });
        beaten.push(...(await send(again)));
        files?.look();
      } catch (e) { throw plain(e); }
      // Whoever asked for all this says how many stayed.
      finally { await answered(room, ops.map((o) => o.id)); if (notice?.endsWith(FIRST)) { notice = undefined; call(stateSubs); } }
      return beaten;
    },
    sent(t, id) { const room = roomOf(t); return !!room && !offline && live(room) && !room.get(id)?.pending; },
    news, waiting, clashes,
    async takeBack(t, id) {
      const room = roomOf(t);
      if (!room) throw new Error(using === "team" ? OPENING : "These records are not shared.");
      const was = waiting().find((w) => w.table === t && w.id === id);
      if (!was) return;
      if (!(await room.takeBack(id).catch((e) => { throw plain(e); }))) throw new Error("This change was just sent, so it cannot be taken back here.");
      gone.delete(`${t}/${id}`); held.tookBack(t, id);
      look();
    },
    async settleClash(key, keep) {
      const keys = typeof key === "string" ? [key] : key, [ask, ...more] = clashes().filter((c) => keys.includes(c.key));
      if (!ask) return;
      const fields = [ask, ...more].filter((c) => c.kind === "field" && c.table === ask.table && c.id === ask.id);
      const { table: t, id } = ask, k = `${t}/${id}`, room = roomOf(t), now = room?.get(id), as = opts.reads?.(t);
      if (keep !== "theirs") {
        if (!room) throw new Error(OPENING);
        if (room.readOnly) throw new Error(READ_ONLY);
        if (theirs(t, id)) throw new Error(OWN_ONLY);
        try {
          if (ask.kind === "removed") await room.remove(id, { seen: true });
          else if (ask.kind === "gone") { backing.add(k); try { await room.update(id, ask.value, { ifSeq: 0 }); } finally { setTimeout(() => backing.delete(k), 0); } }
          else if (now && fields.length) {
            const mine = clashing.get(k)?.mine ?? {}, both = (c: TeamClash) => (keep === "both" && !c.one && c.field && typeof c.mine === "string" && typeof c.theirs === "string" ? { [c.field]: `${c.theirs.trimEnd()}\n\n${c.mine.trimStart()}` } : {});
            await room.update(id, fields.reduce<RecordValue>((v, c) => ({ ...withMine(v, mine, c.field ?? "", as), ...both(c) }), now.value), { base: now.value });
          }
        } catch (e) { throw plain(e); }
      }
      const c = clashing.get(k);
      if (c) {
        const next = new Map(clashing), left = c.fields.filter((f) => !fields.some((x) => x.field === (as?.field(f) ?? f)));
        if (ask.kind === "field" && left.length) next.set(k, { ...c, fields: left }); else next.delete(k);
        await keepClashes(next);
      }
      call(stateSubs);
    },
    async readNews() {
      const s = team, at = news()[0]?.at;
      if (!s || at === undefined) return;
      await see(s, (v) => (v ? { ...v, since: Math.max(v.since, at), seen: Math.max(v.seen, at), left: Date.now() } : v));
      // The app's other panes here have read it too.
      host.post?.("collab.local", { room: CONTROL, scopeKey: s.key, payload: { k: "read" } });
      await keepWas();
      call(stateSubs);
    },
    async putBack(t, id) {
      const room = roomOf(t), w = was.get(`${t}/${id}`);
      if (!room) throw new Error(using === "team" ? OPENING : "These records are not shared.");
      if (room.readOnly) throw new Error(READ_ONLY);
      if (offline || !live(room)) throw new Error(OFFLINE);
      if (!w?.gone || w.gone.by === team?.self?.id || room.get(id)) return;
      if (level() === "add" && !isOwn(w.value, w.gone.by, team?.self?.id ?? "")) throw new Error(OWN_ONLY);
      // Only while it is gone: someone may have put it back and gone on with it a moment ago.
      const k = `${t}/${id}`;
      backing.add(k);
      try { await room.update(id, w.value, { ifSeq: 0 }); }
      catch (e) { if (e instanceof CollabConflictError) return; throw plain(e); }
      finally { setTimeout(() => backing.delete(k), 0); }
    },
    async putAllBack(t, ids) {
      const room = roomOf(t), self = team?.self?.id ?? "";
      const gone = ids.flatMap((id) => { const w = was.get(`${t}/${id}`); return w?.gone && w.gone.by !== self && !room?.get(id) ? [{ id, w, by: w.gone.by }] : []; });
      if (level() === "add" && gone.some(({ w, by }) => !isOwn(w.value, by, self))) throw new Error(OWN_ONLY);
      for (const { id } of gone) backing.add(`${t}/${id}`);
      try { if (gone.length || !room) await (this as TeamRecords).many(t, gone.map(({ id, w }) => ({ id, value: w.value })), () => undefined); }
      finally { setTimeout(() => { for (const { id } of gone) backing.delete(`${t}/${id}`); }, 0); }
    },
    onLost(cb) { lostSubs.add(cb); queueMicrotask(tellLost); return () => { lostSubs.delete(cb); }; },
    onState(cb) { stateSubs.add(cb); return () => { stateSubs.delete(cb); }; },
    store, ...(files ? { files } : {}),
    async countMine() { return (await Promise.all(tables.map((t) => mine(t).load()))).reduce((n, rows) => n + rows.length, 0); },
    share: ({ copy }) => step(async () => {
      needTeam();
      if (known.canWrite !== true) throw new Error("Your role in this workspace can look but not share.");
      await read();
      const s = needTeam();
      if (offline) { call(stateSubs); throw new Error(OFFLINE); }
      if (!known.sharing?.on && !state().canShare) throw new Error("Only the people who manage this app can share its records again.");
      if (!known.sharing?.on) {
        if (copy) await fits();
        // An app from before comments deleted the records alone: what was said about them must not come back with the same ones.
        if (known.sharing?.gone) for (const room of [TALK, LINKS, REPORTS, VIEWS, STARTS, MEETS]) await request("DELETE", path(s, room)).catch(() => {});
        const at = Math.max(Date.now(), (known.sharing?.at ?? 0) + 1);
        // The switch first, straight to the Portal: until everyone may see them, no record of this person leaves the device,
        // and none waits in a queue where a later share could send it.
        if (!(await write(s, { on: true, by: me(), at }))) { await read(); if (!known.sharing?.on) throw new Error("Someone else changed this first. Try again."); }
      }
      if (copy && known.sharing) { const round = known.sharing.at; await amend(s, (k) => ({ ...k, copying: round })); }
      await choose(s, "team");
      await copyIn(s);
    }),
    join: () => step(async () => { if (barred()) throw new Error(BARRED); await choose(needTeam(), "team"); }),
    leave: () => step(async () => choose(needTeam(), "mine")),
    stop: ({ keepCopy, remove }) => step(async () => {
      const s = needTeam(), can = state();
      if (!can.shared) return;
      if (!can.canStop) throw new Error("Only the people who manage these records can stop sharing them.");
      if (remove && !can.canDelete) throw new Error("Only an owner or admin can delete the shared records.");
      if (keepCopy) {
        const open = await openRooms();
        for (const t of tables) {
          // Records this person shared are here twice: the newer of the two stays, which is what the team made of it.
          const have = new Map((await mine(t).load()).map((r) => [r.id, r.at ?? 0]));
          const wantedRows = (open.get(t)?.entries() ?? []).filter((e) => (have.get(e.id) ?? -1) < e.at);
          try { await files?.keep(wantedRows.map((e) => ({ table: t, value: e.value }))); } catch { throw new Error("The files in these records could not be copied, so sharing is still on. Try again."); }
          await Promise.all(wantedRows.map((e) => mine(t).set(e.id, e.value)));
          const now = new Map((await mine(t).load()).map((r) => [r.id, r.value]));
          // A private record's number is read as the one it asks the team for.
          if (wantedRows.some((e) => { const kept = askNumber(now.get(e.id) ?? {}), value = askNumber(e.value); return !now.has(e.id) || Object.keys(value).some((k) => !sameData(kept[k], value[k])); })) throw new Error("Your copy could not be saved, so sharing is still on. Try again.");
          // The team made these one with others, which are in the copy now.
          const joined = new Set(wantedRows.flatMap((e) => joinedFrom(e.value)));
          await Promise.all([...joined].filter((id) => have.has(id) && !open.get(t)?.get(id)).map((id) => mine(t).remove(id)));
        }
      }
      const sharing = known.sharing;
      if (!sharing || !(await write(s, { ...sharing, on: false, stopped: me() }))) { await read(); await settle(); throw new Error("Someone else changed this first. Try again."); }
      await settle();
      letGoOfNames();
      // Sharing again asks everyone again: nobody counts as using them until they join.
      const ops = Object.keys(known.people ?? {}).map((id) => ({ op: "del", id: PERSON + id }));
      // The Portal takes 50 changes at a time.
      for (let i = 0; i < ops.length; i += 50) await request("POST", path(s, CONTROL, "/ops"), { session: `share_${Math.random().toString(36).slice(2)}`, ops: ops.slice(i, i + 50) }).catch(() => {});
      if (remove) await erase(s);
    }),
    deleteKept: () => step(async () => {
      await read();
      const s = needTeam(), can = state();
      if (offline) throw new Error(OFFLINE);
      if (!can.kept) return;
      if (!can.canDelete) throw new Error("Only an owner or admin can delete the shared records.");
      await erase(s);
      letGoOfNames();
    }),
    views,
    starts,
    meets,
    reports,
    opened: opened.then(() => {}), checked: checked.then(() => {}),
    say(message) { notice = message; call(stateSubs); },
    dismiss() { if (notice) { notice = undefined; call(stateSubs); } },
    resend: () => step(async () => {
      let newer = 0;
      for (const room of everyRoom()) for (const w of room.unsent()) {
        const there = room.get(w.id), stood = stoodAt.get(`${room.name}/${w.id}/${w.at}`);
        // Someone changed that record later. What this change started from is not known any more, so theirs stays. This device's clock may
        // be ahead of the Portal's, so a revision that came after the change was not kept tells it too.
        if (there && there.by !== me().id && (there.at > w.at || (stood !== undefined && there.seq !== stood))) { newer++; continue; }
        try {
          if (w.op === "set" && isRecord(w.value)) await room.update(w.id, w.value);
          else if (w.op === "del" && there) await room.remove(w.id);
          await room.discardUnsent([w]);
        } catch (e) { throw plain(e); }
      }
      notice = newer ? `${newer === 1 ? "1 change was" : `${newer} changes were`} not sent, because someone changed the same record since.` : undefined;
      call(stateSubs);
    }),
    letGo: () => step(async () => {
      for (const room of everyRoom()) if (room.unsent().length) await room.discardUnsent();
      notice = undefined;
      call(stateSubs);
    }),
    close() {
      if (closed) return;
      closed = true;
      if (retry) clearTimeout(retry);
      if (seeing) clearTimeout(seeing);
      for (const off of offs) off();
      closeRooms();
      files?.close();
      numbers.close();
      stateSubs.clear(); scopeSubs.clear();
      for (const subs of tableSubs.values()) subs.clear();
    },
  };
}
