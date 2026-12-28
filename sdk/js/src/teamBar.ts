// The one line in an app that shares records: who can see them, and the way to change that (docs/design/builder-team-data.md).
// Mini draws it, not the app, so every app says it the same way and no app can leave it out. Nothing is drawn where there is
// nothing to share with. The app may say where it goes with an element marked `data-mini-team`; otherwise it is the first
// thing on the page. Plain DOM: this runs inside a page that has no framework.
import { isArchived } from "@mini/types/archivedRecords";
import type { SharedTo } from "@mini/types/sharedItem";
import type { RecordLinks } from "@mini/types/recordLinks";
import { approvalInShort, approvalLines, askWords, askedBy, waitsFor } from "./approvalView";
import { namedIn, namePicker, type NamePicker } from "./atNames";
import { answeredBy, lastTalks, talkOf, talksOf } from "./commentTalk";
import { type BarDevices, devicesAsked, devicesAtRest, devicesClashes, devicesNews, devicesPanel } from "./ownDevicesView";
import { isRecord, sameData } from "./protocol";
import { numberIn, type NumberWords } from "./teamNumbers";
import { type DueTable, duesOf } from "./recordDue";
import { type ImportNews, withImports } from "./teamImports";
import { clashLine, clashRow, together, connectionWords, waitingRow, type JoinWords } from "./teamJoinView";
import { COMMENT_CHARS, newerVersion, type TeamChange, type TeamComment, type TeamRecords, type TeamState } from "./teamRecords";
import { atLeast, everyoneSees, type TeamRoles } from "./teamRoles";
import { fieldName, fieldValue, short } from "./fieldWords";
export { fieldName, fieldValue, short };
import { amount, and, aOne, foreign, plainAnd, say, why } from "./teamSay";

type Panel = "none" | "share" | "manage" | "stop" | "news" | "talks" | "talk" | "files" | "waiting" | "clash" | "asks" | "devices" | "devicesClash";
/** Where the line is: the record whose comments are open and the list they were opened from, and what stands in the box now. */
export interface BarAt { on?: { table: string; id: string }; from?: Panel; text?: () => string; /** This person opened a shared record while they use their own: puts that away. `unsure`: it was not among their own, so it may be a shared one. */ later?: () => void; unsure?: boolean; /** The app shows this record on a page of its own now: no button to open it. */ shown?: { table: string; id: string } | null; /** The person's own comment after which they handed the record over. */ handed?: string;
  /** What is being written: an answer in a talk (`key` is its first comment), or other words for one's own comment. None: a comment that begins a talk. */ mode?: Mode; /** The settled talks are shown too. */ settled?: boolean;
  /** This person just put teammates' names on shared records: which ones, and what puts the offer to hand these over away. */ given?: { rows: readonly Given[]; done(rows: readonly Given[]): void } }
/** A record, and the teammates whose names were just put on it. */
interface Given { on: { table: string; id: string }; to: readonly Named[] }
type Mode = { kind: "answer" | "change"; key: string };
/** Somebody of the team by name. No id: two of them have that name, so Mini lets the person choose. */
type Named = { name: string; id?: string };
interface Choice { label: string; /** What the button goes by in every language, for a script that looks for it (Builder's tour). */ key?: string; run?: () => Promise<void>; go?: Panel; on?: BarAt["on"]; /** What the person wrote is sent: the box is empty after it. */ sends?: true; primary?: true; danger?: true; /** What is open stays open after it. */ stay?: true; /** Where the keyboard goes on once it is done, by the button's key. Otherwise to the box. */ keep?: string; /** Goes on writing something else in the box, `text` to begin with; null: back to a comment of its own. */ mode?: Mode | null; text?: string; /** The person goes on in the app: the line stays as it is and leaves the keyboard alone. */ leaves?: true }
export interface BarView { icon: "mine" | "team"; text: string; more?: string; choices: Choice[]; /** What teammates changed, newest first, and how many more a press shows. */ rows?: NewsRow[]; rest?: number; /** The line at rest: it asks nothing, so it is drawn as a line also with more than one button. */ quiet?: true;
  /** Who was asked to approve the record and what they said. Above everything else in the list. */ stands?: NewsRow[];
  /** What is not shown is older and stands above the rows. */ earlier?: true;
  /** A box to write in: `find` narrows the rows under it, `say` stands under them and holds what is to be sent. `about`: what it answers or changes. */ box?: { kind: "find" | "say"; key: string; label: string; most: number; about?: string };
  /** How many talks are settled, and whether they are among the rows. */ settled?: { count: number; shown: boolean } }
export interface NewsRow { /** Which change it is, also when it is drawn again. */ key: string; text: string; when: string; /** What it is now, field by field: "Status: Done". */ more?: string; open?: () => void; /** A press opens the comments on this record. */ on?: BarAt["on"];
  /** A word beside it that says why it matters to this person. */ tag?: string;
  /** What can be done about it, beside it. */ act?: RowAct;
  /** What else can be done about it: buttons beside `act`, under the words. */ acts?: RowAct[];
  /** It is a comment, and drawn as one: whose, whether it answers another, where names stand in its words, whether it was settled, and what can be done with it. */
  said?: { by: string; mine: boolean; answers: boolean; names: { from: number; to: number; me: boolean }[]; done?: string; acts: RowAct[] } }
/** Something to do, the comments to open, or something else to write in the box. `puts`: goes back in the box once it is done. */
interface RowAct { label: string; about: string; run?: () => Promise<void>; on?: BarAt["on"]; puts?: string; mode?: Mode; text?: string; /** The person goes on in Mini's own window (Choice.leaves). */ leaves?: true }
/** What the app calls the records of a table: one of them in words, the field that names a record, and its fields with their kinds. */
export type TableWords = Record<string, { one: string; many?: string; title: string; /** How its records are numbered, where they are. */ number?: NumberWords; fields?: readonly { name: string; type: string; /** What the app calls it, when its name cannot say it. */ label?: string; /** `link`: the table it names a record of. */ table?: string; /** The names it had before: a renamed field is stored under those too. */ was?: readonly string[]; /** What its options were called before, each with the word it is now. */ renamed?: Readonly<Record<string, string>>; /** What else in the record belongs to it: those names, and what is kept beside them. */ also?: readonly string[] }[]; /** A record as the app reads it: a teammate's version may keep a field under another name or as another kind. Null: not a record. */ read?(value: unknown): Record<string, unknown> | null }>;
export const readAs = <V extends Record<string, unknown> | undefined>(w: TableWords[string] | undefined, value: V): V => (value && ((w?.read?.(value) ?? value) as V));
/** What the line knows of the app it is in: its words, and how to open one of its records. */
export interface BarApp { words?: TableWords; /** The version of the app that is open. */ version?: string; open?(table: string, id: string): void; /** Opens the place where a change to the app is suggested to whoever made it. */ suggest?(): Promise<void>;
  /** Opens Mini's own window for who can do what. Rejects, in words for the person, when it did not open. */ roles?(): Promise<void>;
  /** Something was done from the line itself, for the team's "What changed". */ did?(what: DidWhat, table: string | null): void; /** Mini opened the app from there: `cb` opens the list of what is new. */ onNews?(cb: () => void): void; /** The page asks for the comments on one record: `cb` opens them. */ onTalk?(cb: (table: string, id: string) => void): void;
  /** The record whose comments are open, or none: teammates see who has it open. */ onShow?(on: BarAt["on"] | null): void;
  /** The meeting that can be started or joined now (teamMeetView.ts), or none. */ meet?(): { label: string; run(): void } | null;
  /** Mini's own window with who changed what: of one record, or of all of them. */ history?(on?: NonNullable<BarAt["on"]>): void;
  /** Whether this person can hand a record to a teammate now, and Mini's own window for it. */ can?(on: NonNullable<BarAt["on"]>): boolean; hand?(on: NonNullable<BarAt["on"]>, to?: SharedTo, note?: string): void;
  /** Opens the record's task on the Board (or adds one), asks a teammate to approve it, opens where that is answered, lets this person choose when they hear that it is due, or brings what is new on it to the inbox. */ ask?(on: NonNullable<BarAt["on"]>, act: "board" | "approve" | "answer" | "remind" | "follow"): void;
  /** The person changed a shared record by hand and the Portal has it: `cb` looks whom they put on it. `was`: none for a new one. */ onKept?(cb: (on: NonNullable<BarAt["on"]>, was: TeamChange["value"] | undefined, now: TeamChange["value"]) => void): void;
  /** Whether there is a meeting to start or join is something else now. */ onMeet?(cb: () => void): void;
  /** The person opened Mini's form to hand a record over, from anywhere in the app: the line's own offer for it is done. */ onHand?(cb: (on: NonNullable<BarAt["on"]>) => void): void;
  /** The person's own records are more or fewer now: `cb` counts them again. */ onMine?(cb: () => void): void;
  /** A teammate's hand-over or link opened the app at a shared record: `cb` brings it up. */ onSent?(cb: (at: { table: string; record: string }) => void): void;
  /** The app has this record open now, or none: on a page of its own, or in Mini's window over it (`sheet`). `cb` has the open comments go along. */ onOpened?(cb: (on: BarAt["on"] | null, by: "page" | "sheet") => void): void;
  /** The app was opened at a record that this page does not have: `cb` says whether the line takes it from there. */ onMissing?(cb: (at: { table: string; record: string }) => boolean): void;
  /** The person's own records, views and layout on their other computers. */ devices?: BarDevices }
/** What a person did to shared records, in the words that go on from their name. */
export type DidWhat = "added" | "changed" | "removed" | "put back" | "commented on" | "shared";

/** The most changes that are written out at first, and how many more one press adds. */
const ROWS = 8, MORE_ROWS = 25;
/** The most fields of one change that are written out. */
const FIELDS = 2;
/** How long after Mini opened the app at its news the list may still come up by itself. */
const NEWS_MS = 10_000;
/** How long the line offers to hand a record to somebody whose name was just put on it. The record's own page always does. */
const GIVEN_MS = 120_000;
/** Own records saved one after another are counted once. */
const RECOUNT_MS = 800;
/** The most records that the note of a hand-over of several names. */
const ALSO = 8;

/** "3 new changes", "1 new comment", "2 new changes and 1 comment". */
const newOf = (all: number, said: number) => (said === all ? say(said === 1 ? "1 new comment" : "{0} new comments", said) : and([say(all - said === 1 ? "1 new change" : "{0} new changes", all - said), ...(said ? [talksOfAll(said)] : [])]));
const talksOfAll = (said: number) => say(said === 1 ? "1 comment" : "{0} comments", said);

/** "Asha", "Asha and Ben", "Asha, Ben and 2 others". `mini`: for one of Mini's own places, which are in English. */
export function namesOf(names: readonly string[], mini = false): string {
  const rest = names.length - 2, all = rest > 1 ? [...names.slice(0, 2), mini ? `${rest} others` : say("{0} others", rest)] : names;
  return mini ? plainAnd(all) : and(all);
}
/** Today a time is enough; before that it is a day. */
export const whenOf = (at: number, now: number): string => {
  const d = new Date(at);
  return d.toDateString() === new Date(now).toDateString() ? d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : d.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" });
};
/** A field as people read it: what the app calls it, else its name in words. */
export const labelOf = (f: { name: string; label?: string }): string => f.label || fieldName(f.name);
export const plainName = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().toLowerCase() : "");
/**
 * The fields where someone else has just put this person's name (`mini.people` gives an app the names for that): a task's owner, a
 * shift's list of people. Not the field that names the record: a contact called Kim is not work for Kim.
 */
function fieldsNaming(c: TeamChange, w: TableWords[string] | undefined, me: string): string[] {
  return c.gone || c.back || !(c.was || c.added) ? [] : fieldsWith(me, w, c.value, c.was);
}
/** The fields of a record that hold a person's name now, and did not when it was `was`. */
function fieldsWith(person: string, w: TableWords[string] | undefined, now: TeamChange["value"], was?: TeamChange["value"]): string[] {
  const name = plainName(person);
  if (!name || !w?.fields) return [];
  const has = (v: unknown) => (Array.isArray(v) ? v.some((x) => plainName(x) === name) : plainName(v) === name);
  const is = readAs(w, now), had = readAs(w, was);
  return w.fields.filter((f) => f.name !== w.title && has(is[f.name]) && !has(had?.[f.name])).map((f) => f.name);
}
/** The teammates whose names are on a record, each name once. */
function peopleOn(team: Pick<TeamRecords, "people" | "me">, w: TableWords[string] | undefined, now: TeamChange["value"], was?: TeamChange["value"]): Named[] {
  const all = team.people().filter((p) => plainName(p.name) !== plainName(team.me().name)), names = new Map<string, Named>();
  for (const p of all) if (p.id !== team.me().id && fieldsWith(p.name, w, now, was).length) names.set(plainName(p.name), names.has(plainName(p.name)) ? { name: p.name } : { name: p.name, id: p.id });
  return [...names.values()];
}
const sharedTo = (p: Named | undefined): SharedTo | undefined => (p?.id ? { id: p.id, name: p.name } : undefined);
/** Who can be handed what of these: only what still has their name, and nobody who has the app open, as they see it come. */
function offersOf(s: TeamState, team: Pick<TeamRecords, "records">, app: BarApp, given: readonly Given[]): { who: Named; rows: (Given & { title: string })[] }[] {
  const all = new Map<string, { who: Named; rows: (Given & { title: string })[] }>(), records = team.records();
  for (const g of given) {
    const r = app.can?.(g.on) ? records.find((x) => x.table === g.on.table && x.id === g.on.id) : undefined;
    if (!r) continue;
    const row = { ...g, title: titleOf(r.table, r.value, app.words) };
    for (const who of g.to) if (!s.here.includes(who.name) && fieldsWith(who.name, app.words?.[r.table], r.value).length) {
      const name = plainName(who.name), held = all.get(name);
      if (held) held.rows.push(row); else all.set(name, { who, rows: [row] });
    }
  }
  return [...all.values()].map((o) => { const rows = o.rows.filter((r) => !o.rows.some((x) => isAbout(records, app.words, r.on, x.on))); return rows.length ? { ...o, rows } : o; });
}
/** What an app writes down about a hand-over names the teammate too, and links to the record it is about: only that one is handed over. */
function isAbout(records: readonly Pick<TeamChange, "table" | "id" | "value">[], words: TableWords | undefined, a: Given["on"], b: Given["on"]): boolean {
  const v = records.find((x) => x.table === a.table && x.id === a.id)?.value;
  return !!v && !!words?.[a.table]?.fields?.some((f) => f.type === "link" && f.table === b.table && v[f.name] === b.id);
}
/** The note that goes with the first of several: the hand-over opens on one record, and the others are in it. The whole workspace can read a
    note, so it names them only where everyone may see the records. */
function alsoOf(rows: readonly (Given & { title: string })[], words: TableWords | undefined, named: boolean): string | undefined {
  const [first] = rows, titles = rows.map((r) => r.title), more = titles.length - ALSO;
  if (!first) return undefined;
  if (named) return `Also yours now: ${more > 0 ? `${titles.slice(0, ALSO).join(", ")} and ${more} more` : namesOf(titles, true)}.`;
  const w = rows.every((r) => r.on.table === first.on.table) ? words?.[first.on.table] : undefined;
  return `Also yours now: ${rows.length} more ${rows.length === 1 ? w?.one || "record" : w?.many || `${w?.one || "record"}s`}.`;
}
/** The same for records the person chose together in the app (`handOver` of the page's store). */
export function alsoOn(team: Pick<TeamRecords, "records" | "roles">, words: TableWords | undefined, rest: readonly Given["on"][]): string | undefined {
  const all = new Map(team.records().map((r) => [`${r.table}/${r.id}`, r.value]));
  return alsoOf(rest.flatMap((on) => { const value = all.get(`${on.table}/${on.id}`); return value ? [{ on, to: [], title: titleOf(on.table, value, words, true) }] : []; }), words, everyoneSees(team.roles()));
}
/** The one teammate whose name is on this record: undefined where it is nobody, or more than one. */
export function personOn(team: Pick<TeamRecords, "people" | "me" | "records">, words: TableWords | undefined, on: { table: string; id: string }): SharedTo | undefined {
  const r = team.records().find((x) => x.table === on.table && x.id === on.id), all = r ? peopleOn(team, words?.[on.table], r.value) : [];
  return all.length === 1 ? sharedTo(all[0]) : undefined;
}
/** Whether a change gave this person something, by name. */
export const namesMe = (c: TeamChange, words: TableWords | undefined, me: string, others: readonly string[] = []): boolean => (c.said ? !c.said.settled && saysMe(c.said.text, me, others) : fieldsNaming(c, words?.[c.table], me).length > 0);
/** "added a deal", "added 12 deals": what was done and to how many, never to which. */
export function didWords(what: DidWhat, table: string | null, words: TableWords | undefined, many = 1): string {
  if (what === "shared") return "shared these records";
  const w = table ? words?.[table] : undefined;
  return `${what} ${many > 1 ? `${many} ${w?.many || `${w?.one || "record"}s`}` : aOne(w?.one, true)}`;
}
/** What the records of these tables are called together: "Deals", "Deals and visits", "Deals, visits and 2 others". */
export function titleOfAll(tables: readonly string[], words: TableWords | undefined): string {
  const all = namesOf(tables.map((t) => words?.[t]?.many || fieldName(t).toLowerCase()), true) || "records";
  return all.charAt(0).toUpperCase() + all.slice(1);
}
/** What a record of another table is called, or "" where it is not there. */
type Linked = (table: string, id: unknown) => string;
/** The fields that are not what they were, as they are now: "Status: Done, Due date: 4 Jan 2027". Up to `FIELDS` of them, one's own name first. */
function fieldsOf(kept: TeamChange, w: TableWords[string] | undefined, me: string, linked: Linked): string {
  const c = { ...kept, value: readAs(w, kept.value) }, was = readAs(w, kept.was), mine = fieldsNaming(c, w, me);
  if (!w?.fields || c.gone || c.back) return "";
  const to = (f: { name: string; type: string; table?: string }) => (f.type === "link" && f.table ? linked(f.table, c.value[f.name]) : "");
  const own = w.fields.filter((f) => mine.includes(f.name));
  // Of a new record everything is new: only where one's name stands is worth a line, and what it belongs to, as a note does.
  const news = c.added || !was ? [...w.fields.filter(to).slice(0, 1), ...own] : [...own, ...w.fields.filter((f) => !mine.includes(f.name) && !sameData(was[f.name] ?? null, c.value[f.name] ?? null))];
  const said = news.slice(0, FIELDS).map((f) => { const x = c.value[f.name], v = mine.includes(f.name) ? say(Array.isArray(x) ? "you too" : "you") : to(f) || fieldValue(x, f.type); return v ? `${labelOf(f)}: ${v}` : labelOf(f); });
  return news.length > FIELDS ? say("{0} and {1} more", said.join(", "), news.length - FIELDS) : said.join(", ");
}
/** What a record is called, or what the app calls one. `mini`: for one of Mini's own places. */
export function titleOf(table: string, value: TeamChange["value"], words: TableWords | undefined, mini = false): string {
  const w = words?.[table], v = w ? readAs(w, value)?.[w.title] : undefined;
  return short(`${numberIn(value)} ${typeof v === "string" ? v : typeof v === "number" ? String(v) : ""}`.trim(), 60) || aOne(w?.one, mini);
}
/** What a record is called in Mini's own places. "Second interview" says too little in an inbox: what it belongs to, as the candidate, is named with it. */
export function itemTitle(records: readonly { table: string; id: string; value: TeamChange["value"] }[], table: string, value: TeamChange["value"], words: TableWords | undefined): string {
  const t = titleOf(table, value, words, true), of = words?.[table]?.fields?.find((f) => f.type === "link" && f.table);
  const up = of && records.find((r) => r.table === of.table && r.id === value[of.name]);
  return t.charAt(0).toUpperCase() + t.slice(1) + (up ? ` · ${titleOf(up.table, up.value, words, true)}` : "");
}
const othersOf = (team: Pick<TeamRecords, "people" | "me">): string[] => team.people().filter((p) => p.id !== team.me().id).map((p) => p.name);
const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? "";
/**
 * Whether a comment is put to this person: "@Kim", "@Kim Park" or their whole name, not a longer name that begins the same. `others`
 * are the names of the rest of the team: "@Kim Lee" is not for Kim Park where there is a Kim Lee.
 */
export function saysMe(text: string, me: string, others: readonly string[] = []): boolean {
  let t = text.toLowerCase();
  const full = plainName(me), letter = /[\p{L}\p{N}]/u;
  const at = (what: string, from = 0) => { for (let i = t.indexOf(what, from); i >= 0; i = t.indexOf(what, i + 1)) if (!letter.test(t[i - 1] ?? "") && !letter.test(t[i + what.length] ?? "")) return i; return -1; };
  const has = (what: string) => at(what) >= 0;
  const without = (names: readonly string[]) => { for (const name of names) for (let i = at(name); i >= 0; i = at(name, i + 1)) t = `${t.slice(0, i)} ${t.slice(i + name.length)}`; };
  if (full === "") return false;
  const alike = others.map(plainName).filter((o) => o !== full && o.includes(" ") && firstName(o) === firstName(full));
  without(alike.filter((o) => o.startsWith(`${full} `)));
  if (full.includes(" ") && has(full)) return true;
  without(alike.map((o) => `@${o}`));
  return has(`@${firstName(full)}`);
}
/**
 * Whether a talk waits for this person: it is not settled, and since they last said something there somebody named them or answered
 * them. Their own answer, or settling it, is what ends that.
 */
export function forMe(talk: readonly TeamComment[], me: string, others: readonly string[] = []): boolean {
  if (talk[0]?.done) return false;
  const last = talk.map((c) => c.mine).lastIndexOf(true);
  return talk.slice(last + 1).some((c) => last >= 0 || saysMe(c.text, me, others));
}
/** One change in words: "Asha added Acme". A record with no name of its own is called what the app calls one. */
export function newsRow(c: TeamChange, words: TableWords | undefined, now: number, me = "", linked: Linked = () => ""): NewsRow {
  const w = words?.[c.table], title = titleOf(c.table, c.value, words);
  if (c.said) return { key: `said/${c.said.key}`, text: say(c.said.settled ? "{0} resolved what you said on {1}" : c.said.answer ? "{0} answered you on {1}" : c.said.decided ? "{0} wrote down a decision about {1}" : "{0} commented on {1}", c.by || say("Someone"), title), when: whenOf(c.at, now), more: short(c.said.text, 200) };
  const more = fieldsOf(c, w, me, linked);
  const also = c.also ?? [], who = c.by || say("Someone");
  const text = c.gone ? say("{0} removed {1}", who, title) : c.back ? say("{0} put back {1}", who, title) : !c.added ? say("{0} changed {1}", namesOf([who, ...also]), title) : also.length ? say("{0} added {1}, {2} changed it", who, title, namesOf(also)) : say("{0} added {1}", who, title);
  return { key: `${c.table}/${c.id}`, text, when: whenOf(c.at, now), ...(more ? { more } : {}) };
}
/** One spreadsheet in words: "Asha brought in 120 leads and 3 firms from a spreadsheet". The names of some of them stand under it. */
export function importRow(x: ImportNews, words: TableWords | undefined, now: number): NewsRow {
  const count = (all: readonly TeamChange[]) => {
    const by = new Map<string, number>();
    for (const c of all) by.set(c.table, (by.get(c.table) ?? 0) + 1);
    return namesOf([...by].sort((a, b) => b[1] - a[1]).map(([t, many]) => amount(many, words?.[t], many.toLocaleString())));
  };
  const who = x.by || say("Someone"), back = x.restored.length, first = x.removed.length ? x.removed : x.added.length ? x.added : x.changed.length ? x.changed : x.restored;
  const text = x.removed.length ? (back ? say(back === 1 ? "{0} removed {1} that came from a spreadsheet and put {2} back as it was" : "{0} removed {1} that came from a spreadsheet and put {2} back as they were", who, count(x.removed), count(x.restored)) : say("{0} removed {1} that came from a spreadsheet", who, count(x.removed)))
    : back ? say(back === 1 ? "{0} put {1} back as it was before a spreadsheet" : "{0} put {1} back as they were before a spreadsheet", who, count(x.restored))
    : !x.added.length ? say("{0} updated {1} from a spreadsheet", who, count(x.changed))
    : x.changed.length ? say("{0} brought in {1} from a spreadsheet and updated {2}", who, count(x.added), count(x.changed)) : say("{0} brought in {1} from a spreadsheet", who, count(x.added));
  // The ones that the most came of: the leads, not the firms that came with them.
  const table = [...new Set(first.map((c) => c.table))].sort((a, b) => first.filter((c) => c.table === b).length - first.filter((c) => c.table === a).length)[0];
  const names = first.filter((c) => c.table === table).map((c) => titleOf(c.table, c.value, words)), rest = first.length - Math.min(names.length, 3);
  return { key: x.key, text, when: whenOf(x.at, now), more: rest > 0 ? say("{0} and {1} more", names.slice(0, 3).join(", "), rest.toLocaleString()) : namesOf(names) };
}

/**
 * Who works on the same records with another version of the app. A maker often has the next one before anyone else, so the line by
 * itself speaks of a newer one only once a second person has it, or where there is only one other person.
 */
function versionsOf(team: Pick<TeamRecords, "people" | "me">, version: string | undefined, readOnly: boolean): { line?: string; more: string } {
  if (!version) return { more: "" };
  const others = team.people().filter((p) => p.id !== team.me().id);
  const newer = others.filter((p) => newerVersion(p.version, version)), older = others.filter((p) => newerVersion(version, p.version));
  const names = (all: typeof others) => namesOf(all.map((p) => p.name));
  if (newer.length) {
    const best = newer.reduce((a, b) => (newerVersion(b.version, a.version) ? b : a)), one = newer.length === 1;
    return {
      ...(newer.length > 1 || others.length === 1 ? { line: say(one ? "{0} has a newer version of this app." : "{0} have a newer version of this app.", names(newer)) } : {}),
      more: ` ${say(one ? "{0} has a newer version of this app: {1}, and you have {2}. Look for it in Mini's Library, or ask {3} for it." : "{0} have a newer version of this app: {1}, and you have {2}. Look for it in Mini's Library, or ask one of them for it.", names(newer), best.version ?? "", version, firstName(best.name))}`,
    };
  }
  return { more: older.length && !readOnly ? ` ${say(older.length === 1 ? "{0} has an older version of this app than you." : "{0} have an older version of this app than you.", names(older))}` : "" };
}

/** "On the Board: In progress, with Ben. Priya approved it." What Mini's own apps have on a record, in one line. */
export function linksLine({ task, approval }: RecordLinks): string {
  const { by, to, note } = approval ?? {}, yes = approval?.state === "approved", who = namesOf((yes && to?.length ? to : [by ?? ""]).map(firstName).filter(Boolean)) || say("Someone");
  // What somebody wrote has its own end already, more often than not.
  const noted = (text: string) => (foreign() ? text : `${text}.`.replace(/([.!?])\.$/, "$1"));
  return [
    task && (task.who ? say("On the Board: {0}, with {1}.", task.column, firstName(task.who)) : say("On the Board: {0}.", task.column)),
    approval && (approval.state === "asked" ? (to?.length ? say("Waiting for approval from {0}.", namesOf(to.map(firstName))) : say("Waiting for approval."))
      : note ? noted(say(yes ? "{0} approved it: {1}" : "{0} asked for changes: {1}", who, short(note, 80))) : say(yes ? "{0} approved it." : "{0} asked for changes.", who)),
  ].filter(Boolean).join(" ");
}

/** How the changes made with no connection are said here: as everything else in this line. */
const joinWords = (words: TableWords | undefined, now: number, me: () => string, linked: Linked): JoinWords => {
  const type = (table: string, name: string) => words?.[table]?.fields?.find((f) => f.name === name);
  return {
    title: (table, value) => {
      // "Marks of December" could be anybody's: what the record belongs to is named with it, as in Mini's own places (`itemTitle`).
      const of = words?.[table]?.fields?.find((f) => f.type === "link" && f.table), up = of?.table && value[of.name] ? linked(of.table, value[of.name]) : "";
      return `${titleOf(table, value, words)}${up ? ` · ${up}` : ""}`;
    },
    field: (name, table) => labelOf(words?.[table]?.fields?.find((f) => f.name === name) ?? { name }), first: firstName, when: (at) => whenOf(at, now),
    changes: (w) => fieldsOf({ table: w.table, id: w.id, by: "", at: w.at, added: false, value: w.value, ...(w.was ? { was: w.was } : {}) }, words?.[w.table], me(), linked),
    long: (table, name) => type(table, name)?.type === "long",
    value: (table, name, v) => {
      const f = type(table, name);
      if (f?.type === "link" && f.table) return linked(f.table, v) || say(v ? "another record" : "empty");
      if (f?.type === "file") {
        const names = [v].flat().flatMap((k) => (isRecord(k) ? [String(k.name || say("a file"))] : []));
        return names.length ? short(names.join(", "), 120) : say("empty");
      }
      if (Array.isArray(v)) return v.length ? short(v.map(String).join(", "), 120) : say("empty");
      return fieldValue(v, f?.type ?? "text") || (typeof v === "string" ? short(v, 200) : say("something else"));
    },
  };
};

/** Who sees the shared records and who changes them, by what was said here. */
export function whoSays(roles: TeamRoles | null, workspace: string): { see: string; change: string } {
  const all = roles?.all ?? "edit";
  if (all === "none") return { see: say("Only the people chosen for this app can see these records."), change: "" };
  return {
    see: say(everyoneSees(roles) ? "Everyone in {0} can see these records." : "Not everyone in {0} can see these records.", workspace),
    change: `${all === "view" ? say("Only the people chosen for it can change them.") : all === "add" ? say("People change the ones they added.") : say("Guests and viewers can look but not change them.")} `,
  };
}
/** What sharing opens, before it is done. */
const sharesWith = (roles: TeamRoles | null, files = false, project?: string): string => {
  const all = roles?.all ?? "edit";
  if (foreign()) return [
    all === "none" ? say("Only the people you chose can see them.") : all === "view" ? say("Everyone in the workspace can see them.") : all === "add" ? say("Everyone in the workspace can see them, add more, and change what they added.") : say("Everyone in the workspace can see and change them."),
    project && all !== "none" && say("These are not only the people of {0}.", project), files && say("The pictures and files in them go along."),
    all === "view" ? say("Only the people you chose can change them.") : all !== "none" && say("Guests and viewers can only look."),
  ].filter(Boolean).join(" ");
  const too = files ? ", with the pictures and files in them" : "", whole = `Everyone in the workspace${project ? `, not only the people of ${project},` : ""}`;
  return all === "none" ? `Only the people you chose can see them${too}.` : all === "view" ? `${whole} can see them${too}. Only the people you chose can change them.` : all === "add" ? `${whole} can see them${too}, add more, and change what they added. Guests and viewers can only look.` : `${whole} can see and change them${too}. Guests and viewers can only look.`;
};
/** How far this person goes, where that is less than changing everything. */
const mineOnly = (s: TeamState): string | undefined => (s.can === "add" && !s.readOnly ? say("You can add, and change what you added.") : undefined);

/** A table as recordDue.ts reads one. */
export function dueTable(table: string, words: TableWords | undefined): DueTable | null {
  const w = words?.[table];
  return w ? { one: w.one, title: w.title, fields: (w.fields ?? []).map((f) => ({ name: f.name, type: f.type, ...(f.renamed ? { was: f.renamed } : {}) })) } : null;
}
const dueOf = (table: string, value: unknown, words: TableWords | undefined) => { const t = dueTable(table, words); return t ? duesOf(t, value) : []; };
/** Those who were asked to approve a record, one row each, and the way to answer for whom it waits. */
function askedRows(on: NonNullable<BarAt["on"]>, a: NonNullable<RecordLinks["approval"]>, me: { id: string }, value: TeamChange["value"], title: string, now: number, answer?: () => void): NewsRow[] {
  return approvalLines(a, me, value).map((l) => ({
    key: `asked ${on.table}/${on.id} ${l.id}`, text: l.text, when: l.at ? whenOf(l.at, now) : "", ...(l.more ? { more: short(l.more, 200) } : {}),
    ...(l.yours ? { tag: say("For you"), ...(answer ? { act: { label: say("Answer…"), about: title, leaves: true as const, run: async () => answer() } } : {}) } : {}),
  }));
}
/** The box that what is being written stands in: an answer and other words for a comment are begun beside a comment of its own. */
const sayKey = ({ on, mode }: BarAt): string => (mode ? `${mode.kind} ${mode.key}` : `say ${on?.table}/${on?.id}`);
/** What an app writes down by itself of what happened to its records, such as a `history` whose entries each link to one. Nobody looks for that
    to say something about it. A table's own name is a word of the page's code, so it is English whatever the app says on the screen. */
const isLog = (table: string, words: TableWords | undefined): boolean => /^(log|logs|history|activity|audit|changelog)$|_(log|logs|history|activity|audit)$|[a-z](Log|Logs|History|Activity|Audit)$/.test(table) && !!words?.[table]?.fields?.some((f) => f.type === "link" && f.table && f.table !== table);
/** The records with a talk that waits for this person. */
function waiting(team: Pick<TeamRecords, "comments" | "people" | "me">): Set<string> {
  const by = new Map<string, TeamComment[]>(), names = othersOf(team);
  for (const c of team.comments()) { const k = `${c.table}/${c.id}`, all = by.get(k); if (all) all.push(c); else by.set(k, [c]); }
  return new Set([...by].filter(([, all]) => talksOf(all).some((t) => forMe(t, team.me().name, names))).map(([k]) => k));
}
/** The talks about one record as rows: whoever began each, and the answers under it. Settled ones only when they are asked for. */
function talksShown(talks: readonly TeamComment[][], team: Pick<TeamRecords, "people" | "me" | "uncomment" | "settle">, writes: boolean, now: number, all: boolean): NewsRow[][] {
  const people = team.people(), me = team.me(), names = othersOf(team);
  return talks.filter((t) => all || !t[0]?.done).map((t) => {
    const yours = forMe(t, me.name, names);
    return t.map((c, i): NewsRow => {
      const about = short(c.text, 60), done = i ? undefined : c.done, talk = talkOf(c);
      const acts: RowAct[] = !writes ? [] : [
        ...(i || c.waiting ? [] : [{ label: say("Reply"), about, mode: { kind: "answer" as const, key: talk } }, done ? { label: say("Reopen"), about, run: () => team.settle(c.key, false) } : { label: say("Resolve"), about, run: () => team.settle(c.key, true) }]),
        ...(c.mine && !c.waiting ? [{ label: say("Change"), about, mode: { kind: "change" as const, key: c.key }, text: c.text }] : []),
        ...(c.mine ? [{ label: say("Take back"), about, run: () => team.uncomment(c.key), puts: c.text }] : []),
      ];
      return {
        key: c.key, text: c.text, more: c.meet ? say("Decided in a meeting, {0}", c.mine ? say("you") : c.by || say("Someone")) : c.mine ? say("You") : c.by || say("Someone"), when: c.waiting ? say("Not sent yet") : c.changed ? say("{0}, changed", whenOf(c.at, now)) : whenOf(c.at, now), ...(yours && !i ? { tag: say("For you") } : {}),
        said: {
          by: c.by, mine: c.mine, answers: i > 0, acts, names: namedIn(c.text, people).named.map((x) => ({ from: x.from, to: x.to, me: x.person.id === me.id })),
          ...(done ? { done: done.mine ? say("Resolved by you") : say("Resolved by {0}", done.by || say("someone")) } : {}),
        },
      };
    });
  });
}
const same = (a: Given["on"], b: Given["on"]): boolean => a.table === b.table && a.id === b.id;
/** What the line says and offers, as plain data. */
export function barView(s: TeamState, panel: Panel, mine: number, team: Pick<TeamRecords, "share" | "join" | "leave" | "stop" | "me" | "dismiss" | "resend" | "letGo" | "deleteKept" | "news" | "readNews" | "putBack" | "putAllBack" | "comments" | "comment" | "recomment" | "uncomment" | "settle" | "records" | "people" | "files" | "roles" | "may" | "waiting" | "takeBack" | "clashes" | "settleClash" | "links" | "approvals" | "abroad">, app: BarApp = {}, now = Date.now(), most = ROWS, at: BarAt = {}): BarView | null {
  const cancel: Choice = { label: say("Cancel"), go: "none" }, close: Choice = { label: say("Close"), go: "none" }, gotIt = say("Got it"), onlyYou = say("Only you can see these records"), notice = s.notice && why(s.notice), someone = s.sharedBy ?? say("Someone");
  const who = whoSays(team.roles(), s.workspace), { roles } = app, some = team.roles()?.all === "none", forAll = everyoneSees(team.roles());
  const set: Choice[] = s.canSetRoles && roles && !s.offline ? [{ label: say("Who can do what…"), run: () => roles(), leaves: true }] : [];
  const share = async (copy: boolean) => { await team.share({ copy }); app.did?.("shared", null); };
  const lost: Choice[] = s.unsent ? [{ label: say("Send again"), primary: true, run: () => team.resend() }, { label: say("Let them go"), danger: true, run: () => team.letGo() }] : [];
  // Someone who opened the comments gets those: what is to be said stands in them, and in the line again once they are closed.
  const talking = s.using === "team" && s.talk && !s.removed && ((panel === "talk" && !!at.on) || panel === "talks" || panel === "asks") && !lost.length;
  if (notice && lost.length) return { icon: s.using, text: notice, choices: [...lost, { label: say("Later"), run: async () => team.dismiss() }] };
  if (notice && !talking) return { icon: s.using, text: notice, choices: [{ label: gotIt, run: async () => team.dismiss() }] };
  if (s.removed) return { icon: "mine", text: say("You can no longer see the records shared in {0}.", s.workspace), more: say("You are using your own records on this device."), choices: [] };
  if (!s.available) return null;
  // One's own things on one's other computers. While a question about shared records is open, or the comments, those go first.
  const own = app.devices, ownWords = joinWords(app.words, now, () => team.me().name, () => "");
  if (own && panel === "devicesClash" && own.own.clashes().length) {
    const rows = devicesClashes(own, ownWords);
    return { icon: "mine", text: say("Which one stays?"), more: say("Your computers all get what you choose."), rows: rows.slice(0, most), ...(rows.length > most ? { rest: Math.min(rows.length - most, MORE_ROWS) } : {}), choices: [close] };
  }
  if (panel === "devices") { const v = devicesPanel(own, mine, s.workspace); if (v) return { icon: "mine", ...v }; }
  if (panel === "none" && !lost.length) { const v = devicesNews(own, ownWords); if (v) return { icon: "mine", ...v }; }
  const rest = devicesAtRest(own);
  if (s.using === "team") {
    const { history } = app, past = (on?: NonNullable<BarAt["on"]>): Choice[] => (s.past && history && !s.opening ? [{ label: say("History"), leaves: true, run: async () => history(on) }] : []);
    const linked: Linked = (table, id) => { const r = team.records().find((x) => x.table === table && x.id === id); return r ? titleOf(table, r.value, app.words) : ""; };
    if (panel === "news" && s.news) {
      // What has one's own name in it stands first; the rest stays newest first.
      const { open } = app, me = team.me().name, news = team.news(), names = othersOf(team), yours = news.filter((c) => namesMe(c, app.words, me, names));
      const first = [...yours, ...news.filter((c) => c.said?.answer && !yours.includes(c))], all = [...first, ...withImports(news.filter((c) => !first.includes(c)))];
      return {
        icon: "team", text: say("New since you were last here"),
        rows: all.slice(0, most).map((c) => {
          if ("removed" in c) {
            const row = importRow(c, app.words, now);
            return s.readOnly || s.offline || !c.removed.length || !c.removed.every((x) => team.may("remove", x.table, x.id)) ? row : { ...row, act: { label: say(c.removed.length === 1 ? "Put it back" : "Put them back"), about: row.text, run: async () => {
              for (const t of new Set(c.removed.map((x) => x.table))) { await team.putAllBack(t, c.removed.filter((x) => x.table === t).map((x) => x.id)); app.did?.("put back", t); }
            } } };
          }
          const row = newsRow(c, app.words, now, me, linked), on = { table: c.table, id: c.id };
          if (c.said) return { ...row, on };
          if (!c.gone) return { ...row, ...(open ? { open: () => open(c.table, c.id) } : {}), ...(s.talk && !s.readOnly ? { act: { label: say("Comment"), about: titleOf(c.table, c.value, app.words), on } } : {}) };
          // Removed for everyone, so it comes back for everyone: only for someone who may change the records, while the Portal answers.
          return s.offline || !team.may("remove", c.table, c.id) ? row : { ...row, act: { label: say("Put it back"), about: row.text, run: async () => { await team.putBack(c.table, c.id); app.did?.("put back", c.table); } } };
        }),
        ...(all.length > most ? { rest: Math.min(all.length - most, MORE_ROWS) } : {}),
        choices: [{ label: gotIt, primary: true, run: () => team.readNews() }, close],
      };
    }
    const joined = joinWords(app.words, now, () => team.me().name, linked), list = (rows: NewsRow[], text: string, more?: string): BarView => ({
      icon: "team", text, ...(more ? { more } : {}), rows: rows.slice(0, most), ...(rows.length > most ? { rest: Math.min(rows.length - most, MORE_ROWS) } : {}), choices: [close],
    });
    if (panel === "waiting" && s.waiting) return list(team.waiting().map((w) => waitingRow(w, team, joined, s.readOnly)), say("Waiting on this device"), say("Only you see these until you are back online."));
    if (panel === "clash" && s.clashes) return list(together(team.clashes(), joined).flatMap((c) => clashRow(c, team, joined, s.readOnly) ?? []), say("Which one stays?"), say(forAll ? "Everyone sees what you choose." : "Everyone who can see these records sees what you choose."));
    if (s.clashes && panel === "none") { const line = clashLine(team.clashes(), team, joined); if (line) return { icon: "team", ...line }; }
    const asksNow = () => (s.opening ? [] : team.approvals()).filter((x) => waitsFor(x.approval, team.me()) || askedBy(x.approval, team.me()));
    const asks = panel === "asks" ? asksNow() : [];
    if (asks.length) {
      // What waits for this person first, then what they asked themselves and is not settled.
      const me = team.me(), all = asks.map((x) => ({ ...x, yours: waitsFor(x.approval, me) })).sort((a, b) => Number(b.yours) - Number(a.yours)), { ask } = app;
      return {
        icon: "team", text: say("Approvals"), more: notice ?? say(s.offline && all[0]?.yours ? "You are offline. You can answer when you are back." : all[0]?.yours ? "Your answer goes to whoever asked." : "Everyone you asked is told in their inbox."),
        rows: all.slice(0, most).map((x) => {
          const on = { table: x.table, id: x.id }, title = titleOf(x.table, x.value, app.words), note = x.yours ? askWords(x.approval, me) : approvalInShort(x.approval, me, x.value);
          return {
            key: `${x.table}/${x.id}`, text: title, when: whenOf(x.at, now), ...(note ? { more: short(note, 200) } : {}), ...(s.talk ? { on } : {}), ...(x.yours ? { tag: say("For you") } : {}),
            ...(x.yours && ask && !s.offline ? { act: { label: say("Answer…"), about: title, leaves: true as const, run: async () => ask(on, "answer") } } : {}),
          };
        }),
        ...(all.length > most ? { rest: Math.min(all.length - most, MORE_ROWS) } : {}),
        choices: [close],
      };
    }
    const everyone = s.readOnly ? say("You can read these but not add to them.") : say(forAll ? "Everyone in {0} can read these." : "Everyone who can see these records can read these.", s.workspace);
    if (panel === "talks" && s.talk) {
      const last = new Map(team.comments().map((c) => [`${c.table}/${c.id}`, c])), waits = waiting(team), find = (at.text?.() ?? "").trim().toLowerCase();
      // What waits for this person comes first, then where something was said, then what changed last: the record someone wants to say
      // something about is often that one.
      const all = team.records().filter((r) => (last.has(`${r.table}/${r.id}`) || (!s.readOnly && !isLog(r.table, app.words) && (!!find || !isArchived(r.value)))) && (!find || titleOf(r.table, r.value, app.words).toLowerCase().includes(find)))
        .map((r) => ({ ...r, said: last.get(`${r.table}/${r.id}`), yours: waits.has(`${r.table}/${r.id}`) })).sort((a, b) => Number(b.yours) - Number(a.yours) || Number(!!b.said) - Number(!!a.said) || (b.said?.at ?? b.at) - (a.said?.at ?? a.at));
      return {
        icon: "team", text: say("Comments"), more: notice ?? (all.length ? everyone : say(find ? "Nothing here has that in its name." : "There is nothing to comment on yet.")),
        // Nothing to look through yet: no box to look with.
        ...(all.length || find ? { box: { kind: "find" as const, key: "find", label: say("Find by name"), most: 80 } } : {}),
        // A note goes by what it belongs to as well: several can start with the same words.
        rows: all.slice(0, most).map((r) => ({ r, of: fieldsOf({ ...r, by: "", added: true }, app.words?.[r.table], "", linked) })).map(({ r, of }) => ({
          key: `${r.table}/${r.id}`, text: titleOf(r.table, r.value, app.words), on: { table: r.table, id: r.id }, ...(r.yours ? { tag: say("For you") } : {}),
          when: r.said ? whenOf(r.said.at, now) : "", ...(r.said ? { more: `${r.said.mine ? say("You") : r.said.by || say("Someone")}: ${short(r.said.text, 120)}` } : of ? { more: of } : {}),
        })),
        ...(all.length > most ? { rest: Math.min(all.length - most, MORE_ROWS) } : {}),
        choices: [close],
      };
    }
    const { on } = at, record = panel === "talk" && s.talk && on ? team.records().find((r) => r.table === on.table && r.id === on.id) : undefined;
    if (on && panel === "talk" && s.talk) {
      const back: Choice = { label: say(at.from === "none" ? "Close" : "Back"), go: at.from ?? "talks" };
      if (!record) return { icon: "team", text: say("Someone removed this record."), more: say("Its comments come back with it if someone puts it back."), choices: [...past(on), back] };
      const said = team.comments(on.table, on.id), { open } = app, title = titleOf(on.table, record.value, app.words), writes = !s.readOnly && !s.offline;
      const other = team.people().find((p) => p.id !== team.me().id && firstName(p.name)), { hand, ask } = app, linked = team.links(on.table, on.id), approval = linked.approval, can = !!hand && !!app.can?.(on);
      // Who said what stands in rows of its own. An older Mini wrote down only the last word: then it is in the line.
      // Whoever may only look at the records can be the one who approves them.
      const answer = ask && !s.offline ? () => ask(on, "answer") : undefined, asked = approval?.people ? askedRows(on, approval, team.me(), record.value, title, now, answer) : [];
      const stands = [linksLine(asked.length ? { ...linked, approval: null } : linked), asked.length && approval ? askWords(approval, team.me()) : ""].filter(Boolean).join(" ");
      const talks = talksOf(said), settled = talks.filter((t) => t[0]?.done).length;
      const all = talksShown(talks, team, writes, now, !!at.settled), rows = lastTalks(all, most).flat(), more = all.flat().length - rows.length;
      // Naming somebody with an "@" puts it in their inbox too, and so does answering them (ui/shell/src/state/recordTalk.ts). Their name alone tells them here only.
      const last = said.at(-1), names = othersOf(team), others = team.people().filter((p) => p.id !== team.me().id), sent = can && last?.mine && !last.waiting ? last : undefined, mine = sent?.text ?? "";
      const to = sent && answeredBy(said, sent, (c) => c.mine), told = others.filter((p) => p.id === to?.who || namedIn(mine, team.people()).named.some((x) => x.person.id === p.id));
      const away = mine && at.handed !== last?.key ? others.filter((p) => !told.includes(p) && !s.here.includes(p.name) && saysMe(mine, p.name, names.filter((x) => x !== p.name))) : [], one = told.concat(away);
      const { mode } = at, about = mode && said.find((c) => c.key === mode.key), hears = mode?.kind === "answer" && can ? said.filter((c) => !c.mine && talkOf(c) === mode.key).at(-1)?.by : undefined;
      const send = (label: string, put: (text: string) => Promise<void>, new_ = true): Choice[] => (writes ? [{ label, primary: true, stay: true, sends: true, run: async () => { await put(at.text?.() ?? ""); if (new_) app.did?.("commented on", on.table); } }] : []);
      return {
        icon: "team", text: say("Comments on {0}", title), more: notice ? notice : s.offline ? say("You are offline. You can comment when you are back.") : (stands ? `${stands} ` : "") + (hears ? say("{0} gets your answer in the inbox too.", firstName(hears)) : told.length ? say(told.length === 1 ? "{0} has this in the inbox too. An answer there stands here as well." : "{0} have this in the inbox too. An answer there stands here as well.", namesOf(told.map((p) => firstName(p.name)))) : away.length ? say(away.length === 1 ? "{0} will see this in the app. Hand it to them, and it is in their inbox too." : "{0} will see this in the app. Hand it to one of them, and it is in their inbox too.", namesOf(away.map((p) => firstName(p.name)))) : `${everyone}${other && !s.readOnly ? ` ${say(can ? "Type @ to name someone, and it is in their inbox too." : "Type @ to name someone, and it stands first for them.")}` : ""}`),
        rows, ...(asked.length ? { stands: asked } : {}),
        ...(more ? { rest: Math.min(more, MORE_ROWS), earlier: true as const } : {}),
        ...(settled ? { settled: { count: settled, shown: !!at.settled } } : {}),
        ...(s.readOnly ? {} : { box: { kind: "say" as const, key: sayKey(at), most: COMMENT_CHARS, ...(mode ? { label: mode.kind === "change" ? say("Your comment in other words") : say("Your reply on {0}", title), about: mode.kind === "change" ? say("Changing what you said") : !about ? say("Replying to a comment that was taken back") : hears && hears !== about.by ? say("Replying to {0} about: {1}", firstName(hears), short(about.text, 80)) : about.mine ? say("Replying to your own comment: {0}", short(about.text, 80)) : say("Replying to {0}: {1}", about.by || say("someone"), short(about.text, 80)) } : { label: say("Your comment on {0}", title) }) } }),
        choices: mode ? [
          ...(mode.kind === "change" ? send(say("Save"), (text) => team.recomment(mode.key, text), false) : send(say("Send reply"), (text) => team.comment(on.table, on.id, text, mode.key))),
          { label: say("Cancel"), mode: null },
        ] : [
          ...send(say("Comment"), (text) => team.comment(on.table, on.id, text)),
          ...(can ? [{ label: say("Hand to a teammate…"), leaves: true as const, run: async () => hand?.(on, one.length === 1 ? sharedTo(one[0]) : undefined) }] : []),
          ...(ask && !s.offline && (can || linked.task) ? [{ label: say(linked.task ? "Open its task" : "Add to the Board"), leaves: true as const, run: async () => ask(on, "board") }] : []),
          ...(ask && can && approval?.state !== "asked" ? [{ label: say(approval ? "Ask for approval again…" : "Ask for approval…"), leaves: true as const, run: async () => ask(on, "approve") }] : []),
          ...(answer && approval && askedBy(approval, team.me()) && approval.state === "asked" ? [{ label: say("Remind who was asked…"), leaves: true as const, run: async () => answer() }] : []),
          ...(ask && !s.offline && dueOf(on.table, record.value, app.words).length ? [{ label: say("Reminders…"), leaves: true as const, run: async () => ask(on, "remind") }] : []),
          ...(ask && !s.offline ? [{ label: say("Tell me what is new"), leaves: true as const, run: async () => ask(on, "follow") }] : []),
          ...past(on),
          ...(open && at.from !== "none" && !(at.shown && same(at.shown, on)) ? [{ label: say("Open {0}", title), leaves: true as const, run: async () => open(on.table, on.id) }] : []),
          back,
        ],
      };
    }
    if (panel === "stop") return {
      icon: "team", text: say("Stop sharing for everyone?"),
      more: say(s.canDelete ? "Everyone goes back to their own records. The shared ones are kept for {0}, out of sight, until someone shares again." : "Everyone goes back to their own records. The shared ones are kept for {0}, out of sight, until someone shares again or an admin deletes them.", s.workspace),
      choices: [
        { label: say("Stop sharing"), primary: true, run: () => team.stop({}) },
        { label: say("Stop and keep a copy for me"), run: () => team.stop({ keepCopy: true }) },
        ...(s.canDelete ? [{ label: say("Stop and delete them"), danger: true as const, run: () => team.stop({ remove: true }) }] : []),
        cancel,
      ],
    };
    const held = team.files?.held() ?? 0, going = team.files?.going() ?? 0, shareFiles = say(held === 1 ? "Share 1 file" : "Share {0} files", held);
    if (panel === "files" && held) return {
      icon: "team", text: say(held === 1 ? "Share 1 file with {1}?" : "Share {0} files with {1}?", held, s.workspace),
      more: say(held === 1 ? "It is in the shared records, but only this computer has it. Everyone who sees the records can open it then." : "They are in the shared records, but only this computer has them. Everyone who sees the records can open them then."),
      choices: [{ label: shareFiles, primary: true, run: () => team.files?.shareHeld() ?? Promise.resolve() }, { label: say(held === 1 ? "Keep it here" : "Keep them here"), run: () => team.files?.keepHeld() ?? Promise.resolve() }, cancel],
    };
    if (panel === "manage") return {
      icon: "team", text: who.see,
      more: `${s.sharedBy ? `${say("{0} shared them.", s.sharedBy)} ` : ""}${mineOnly(s) ? `${mineOnly(s)} ` : who.change}${say("Everyone here can see your name when you have the app open or change something.")}${versionsOf(team, app.version, s.readOnly).more}`,
      choices: [
        ...set,
        ...(app.suggest && !s.offline ? [{ label: say("Report a problem or ask for a change…"), run: app.suggest }] : []),
        { label: say("Use only my own records"), run: () => team.leave() },
        // Their own records are not what they look at now, so this only leads there; their views and layout go along all the same.
        ...(rest.choices.length ? [{ label: say("My own on my other computers…"), go: "devices" as const }] : []),
        ...(s.canStop ? [{ label: say("Stop sharing for everyone"), go: "stop" as const }] : []),
        close,
      ],
    };
    const { given } = at, { hand } = app, sent = given && hand ? offersOf(s, team, app, given.rows) : [], first = sent[0]?.rows[0];
    if (given && first) {
      const all = [...new Set(sent.flatMap((o) => o.rows))], tables = new Set(all.map((r) => r.on.table)), w = tables.size === 1 ? app.words?.[first.on.table] : undefined;
      return {
        icon: "team", quiet: true, text: say(sent.length === 1 ? "You put {0} name on {1}." : "You put {0} names on {1}.", namesOf(sent.map((o) => `${firstName(o.who.name)}${foreign() ? "" : "'s"}`)), all.length === 1 ? first.title : amount(all.length, w)),
        more: say(all.length === 1 ? "Hand it over to put it in their inbox too." : "Hand them over to put that in their inbox too."),
        choices: [...sent.slice(0, 2).map(({ who, rows }) => ({ label: say(rows.length === 1 ? "Hand it to {0}…" : "Hand them to {0}…", firstName(who.name)), leaves: true as const, run: async () => { given.done(rows); const [one, ...rest] = rows; if (one) hand?.(one.on, sharedTo(who), alsoOf(rest, app.words, everyoneSees(team.roles()))); } })), { label: say("Not now"), run: async () => given.done(given.rows) }],
      };
    }
    const said = s.talk ? team.comments().length : 0, yours = said && !s.news ? waiting(team).size : 0, meet = app.meet?.();
    // Waiting for this person counts first; what they asked of others is worth a button only when nothing does.
    const open = asksNow(), toSay = open.filter((x) => waitsFor(x.approval, team.me())).length, askedFor = open.length;
    const peers = s.here.length ? say(s.here.length === 1 ? "{0} has it open too." : "{0} have it open too.", namesOf(s.here)) : "";
    const fresh = s.news ? team.news() : [], named = fresh.filter((c) => namesMe(c, app.words, team.me().name, othersOf(team))).length, alone = fresh.filter((c) => c.said?.answer || namesMe(c, app.words, team.me().name, othersOf(team)));
    // One spreadsheet is one change, as in the list.
    const changes = s.news - fresh.length + alone.length + withImports(fresh.filter((c) => !alone.includes(c))).length;
    const tail = s.opening ? say("Opening the records…") : s.unsent ? say(s.unsent === 1 ? "1 change is waiting on this device." : "{0} changes are waiting on this device.", s.unsent) : connectionWords(s) ?? (s.readOnly ? say("You can look but not change them.") : going ? say(going === 1 ? "1 file is on the way to the team." : "{0} files are on the way to the team.", going) : [mineOnly(s), peers, versionsOf(team, app.version, s.readOnly).line, team.abroad() ? say("Times are in your own time.") : ""].filter(Boolean).join(" ") || undefined);
    const fresher = s.news ? newOf(changes, fresh.filter((c) => c.said).length) : "";
    return { icon: "team", text: say(some ? "Shared with some people in {0}" : "Shared with {0}", s.workspace), ...(s.unsent ? {} : { quiet: true as const }), ...(tail ? { more: tail } : {}), choices: [...(s.offline ? [] : lost), ...(s.offline && s.waiting ? [{ label: say("{0} waiting", s.waiting), go: "waiting" as const }] : []), ...(s.news ? [{ label: !named ? fresher : say(changes > 1 ? "{0}, {1} with your name" : "{0}, with your name", fresher, named), go: "news" as const }] : []), ...(toSay || askedFor ? [{ label: toSay ? say("{0} to approve", toSay) : say(askedFor === 1 ? "1 approval open" : "{0} approvals open", askedFor), go: "asks" as const }] : []), ...(s.talk && !s.opening && (!s.readOnly || said) ? [{ label: said ? (yours ? say("{0}, {1} for you", talksOfAll(said), yours) : talksOfAll(said)) : say("Comment"), go: "talks" as const }] : []), ...past(), ...(meet ? [{ label: meet.label, leaves: true as const, run: async () => meet.run() }] : []), ...(held ? [{ label: shareFiles, go: "files" as const }] : []), { label: say("Manage"), go: "manage" }] };
  }
  // Somebody who began before they saw the question goes on with the team, and what they wrote goes along if they say so.
  const adds = atLeast(s.there, "add"), along = mine && s.shared && !s.offline && adds ? [{ label: say(mine === 1 ? "Open them with my 1 record" : "Open them with my {0} records", mine), run: () => team.share({ copy: true }) }] : [];
  const stays = mine ? say(mine === 1 ? "Your own 1 record stays on this device, and only you can see it." : "Your own {0} records stay on this device, and only you can see them.", mine) : "", openThem = { label: say("Open the shared records"), key: "Open the shared records" };
  if (s.shared && at.later) return {
    icon: "team", text: at.unsure ? say("What you opened is not in your own records.") : say("What you opened is in the records {0} shares with {1}.", s.sharedBy ?? say("someone"), s.workspace),
    more: `${at.unsure ? say("Look for it in the ones {0} shares with {1}.", s.sharedBy ?? say("someone"), s.workspace) : say("Open those to see it.")}${stays && ` ${stays}`}`,
    choices: [{ ...openThem, primary: true, run: () => team.join() }, { label: say("Not now"), run: async () => at.later?.() }],
  };
  if (s.shared && s.undecided) return {
    icon: "team", text: say(some ? "{0} shares this app's records with some people in {1}." : "{0} shares this app's records with {1}.", someone, s.workspace),
    more: stays || `${say("You don't see them yet.")} ${say(!adds ? "You can look at them but not change them." : forAll ? "What you add there, everyone in the workspace can see, with your name." : "What you add there, everyone who sees these records can see too, with your name.")}`,
    choices: [{ ...openThem, primary: true, run: () => team.join() }, ...along, { label: say("Keep using mine"), run: () => team.leave() }],
  };
  if (panel === "share" && s.canShare) return {
    icon: "team", text: say("Share this app's records with {0}?", s.workspace),
    more: `${sharesWith(team.roles(), !!mine && !!team.files, s.project)}${s.project && set.length && team.roles()?.all !== "none" ? ` ${say("To keep them to {0}, choose “Who can do what” first.", s.project)}` : ""}${s.kept ? ` ${say("Records shared before come back too.")}` : ""}`,
    choices: [
      ...(mine ? [{ label: say(mine === 1 ? "Share with my 1 record" : "Share with my {0} records", mine), primary: true as const, run: () => share(true) }, { label: say("Share without them"), run: () => share(false) }]
        : [{ label: say("Share with {0}", s.workspace), primary: true as const, run: () => share(false) }]),
      ...set,
      ...(s.kept && s.canDelete ? [{ label: say("Delete the ones shared before"), danger: true as const, run: () => team.deleteKept() }] : []),
      cancel,
    ],
  };
  const asks = devicesAsked(own, mine);
  if (asks) return { icon: "mine", ...asks };
  if (s.barred) return { icon: "mine", text: onlyYou, more: say("{0} shares records here with other people in {1}. Ask them if you need to see those.", someone, s.workspace), choices: rest.choices, ...(rest.choices.length ? { quiet: true as const } : {}) };
  const choices: Choice[] = [...(s.shared ? [{ ...openThem, run: () => team.join() }, ...along] : s.canShare && !s.offline ? [{ label: say("Share"), go: "share" as const }] : []), ...rest.choices];
  return choices.length ? { icon: "mine", text: onlyYou, ...(rest.more ? { more: rest.more } : {}), choices, ...(rest.choices.length ? { quiet: true as const } : {}) } : null;
}

const CSS = [
  "[data-mini-team-bar]{display:block;font:400 calc(13px*var(--text-scale,1))/1.45 var(--font-ui,system-ui,-apple-system,\"Segoe UI\",sans-serif);color:var(--muted,#71717a)}",
  "body>[data-mini-team-bar]{padding:10px 16px 0}",
  "[data-mini-team-bar] .mt-row{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px}",
  "[data-mini-team-bar] svg{flex:none;width:16px;height:16px}",
  "[data-mini-team-bar] .mt-text{color:var(--text,inherit)}",
  "[data-mini-team-bar] .mt-more{flex:1 1 220px;min-width:0}",
  "[data-mini-team-bar] .mt-more:empty{flex-basis:0}",
  "[data-mini-team-bar][data-open]{padding:12px 14px;border:1px solid var(--border,#e4e4e7);border-radius:12px;background:var(--card,transparent)}",
  "body>[data-mini-team-bar][data-open]{margin:12px 16px 0;padding:12px 14px}",
  "[data-mini-team-bar][data-open] .mt-text{font-weight:600}",
  "[data-mini-team-bar][data-open] .mt-more{flex-basis:100%}",
  "[data-mini-team-bar][data-open] .mt-do{flex-basis:100%;margin-top:6px}",
  "[data-mini-team-bar] .mt-do{display:flex;flex-wrap:wrap;gap:8px}",
  "[data-mini-team-bar] button{max-width:100%;min-height:28px;padding:3px 10px;line-height:1.35;overflow-wrap:anywhere;border:1px solid var(--border,#e4e4e7);border-radius:8px;background:transparent;color:var(--text,inherit);font:inherit;font-weight:500;cursor:pointer}",
  "[data-mini-team-bar] button:hover{border-color:var(--muted,#71717a)}",
  "[data-mini-team-bar] button:focus-visible{outline:2px solid var(--accent,currentColor);outline-offset:2px}",
  "[data-mini-team-bar] button:disabled{opacity:.55;cursor:default}",
  "[data-mini-team-bar] button[data-primary]{border-color:var(--accent,currentColor);background:var(--accent,transparent);color:var(--on-accent,inherit)}",
  "[data-mini-team-bar] button[data-danger]{color:var(--danger,inherit)}",
  "[data-mini-team-bar] ul{flex-basis:100%;margin:4px 0 0;padding:0;list-style:none}",
  "[data-mini-team-bar] li{display:flex;align-items:baseline;gap:12px;padding:4px 0}",
  "[data-mini-team-bar] li>:first-child{flex:1 1 auto;min-width:0;overflow-wrap:anywhere;color:var(--text,inherit);text-align:start}",
  "[data-mini-team-bar] li .mt-what>*{display:block;text-align:start}",
  "[data-mini-team-bar] .mt-act{flex:none}",
  "[data-mini-team-bar] li[data-acts]{flex-wrap:wrap;gap:6px 8px;padding:8px 0}",
  "[data-mini-team-bar] li[data-acts]>:first-child{flex:1 1 240px}",
  "[data-mini-team-bar] li[data-acts] .mt-field{white-space:pre-line}",
  "[data-mini-team-bar] .mt-say{white-space:pre-line}",
  // Who was asked to approve it, and a line under the last of them where the comments begin.
  "[data-mini-team-bar] li.mt-asked:has(+li:not(.mt-asked)){padding-bottom:10px;margin-bottom:6px;border-bottom:1px solid var(--border,#e4e4e7)}",
  // A comment: whose it is and when on one line, the words under it, and what can be done with it, quietly, under those.
  "[data-mini-team-bar] li.mt-c{align-items:flex-start;gap:10px;padding:8px 0}",
  "[data-mini-team-bar] li.mt-c[data-answers]{padding:4px 0 8px;margin-inline-start:36px}",
  "[data-mini-team-bar] li.mt-c>.mt-what{flex:1 1 auto;min-width:0;overflow-wrap:anywhere;color:var(--text,inherit);text-align:start}",
  "[data-mini-team-bar] li.mt-c>.mt-face{flex:none;box-sizing:border-box;width:calc(26px*var(--text-scale,1));height:calc(26px*var(--text-scale,1));border:1px solid var(--border,#e4e4e7);border-radius:50%;background:color-mix(in srgb,var(--accent,currentColor) 12%,transparent);color:var(--text,inherit);font-size:calc(10.5px*var(--text-scale,1));font-weight:600;line-height:calc(26px*var(--text-scale,1) - 2px);text-align:center;letter-spacing:.02em}",
  "[data-mini-team-bar] li.mt-c[data-answers]>.mt-face{width:calc(22px*var(--text-scale,1));height:calc(22px*var(--text-scale,1));font-size:calc(9.5px*var(--text-scale,1));line-height:calc(22px*var(--text-scale,1) - 2px)}",
  "[data-mini-team-bar] .mt-what>.mt-head{display:flex;flex-wrap:wrap;align-items:baseline;gap:0 8px}",
  "[data-mini-team-bar] li .mt-head .mt-field{color:var(--text,inherit);font-weight:600}",
  "[data-mini-team-bar] li .mt-head .mt-when{color:var(--muted,#71717a);font-size:calc(12px*var(--text-scale,1))}",
  "[data-mini-team-bar] .mt-tag{flex:none;padding:0 7px;border-radius:999px;background:color-mix(in srgb,var(--accent,currentColor) 16%,transparent);color:var(--text,inherit);font-size:calc(11.5px*var(--text-scale,1));font-weight:600;line-height:1.6}",
  "[data-mini-team-bar] .mt-at{font-weight:600}",
  "[data-mini-team-bar] .mt-at[data-me]{padding:0 3px;border-radius:4px;background:color-mix(in srgb,var(--accent,currentColor) 16%,transparent)}",
  "[data-mini-team-bar] .mt-what>.mt-acts{display:flex;flex-wrap:wrap;gap:2px 4px;margin:2px 0 0 -6px}",
  "[data-mini-team-bar] li.mt-c .mt-act{min-height:24px;padding:0 6px;border-color:transparent;border-radius:6px;color:var(--muted,#71717a);font-size:calc(12px*var(--text-scale,1))}",
  "[data-mini-team-bar] li.mt-c .mt-act:hover{color:var(--text,inherit);background:color-mix(in srgb,currentColor 8%,transparent)}",
  "[data-mini-team-bar] li.mt-c[data-done] .mt-say{color:var(--muted,#71717a)}",
  "[data-mini-team-bar] .mt-about{flex-basis:100%;margin-top:6px;padding-inline-start:10px;border-inline-start:2px solid var(--accent,currentColor);color:var(--text,inherit);overflow-wrap:anywhere}",
  "[data-mini-team-bar] .mt-hid{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}",
  "[data-mini-team-bar] textarea.mt-box{field-sizing:content;min-height:54px;max-height:200px}",
  "[data-mini-team-bar] .mt-box{box-sizing:border-box;display:block;width:100%;margin:8px 0 0;padding:7px 10px;border:1px solid var(--border,#e4e4e7);border-radius:8px;background:transparent;color:var(--text,inherit);font:inherit;resize:vertical}",
  "[data-mini-team-bar] .mt-box::placeholder{color:var(--muted,#71717a);opacity:1}",
  "[data-mini-team-bar] .mt-box:focus-visible{outline:2px solid var(--accent,currentColor);outline-offset:1px}",
  "[data-mini-team-bar] .mt-names{position:absolute;z-index:20;box-sizing:border-box;min-width:180px;max-width:min(320px,calc(100vw - 48px));margin-top:4px;padding:4px;border:1px solid var(--border,#e4e4e7);border-radius:10px;background:var(--card,Canvas);box-shadow:0 6px 20px rgb(0 0 0/.14)}",
  "[data-mini-team-bar] .mt-names[hidden]{display:none}",
  "[data-mini-team-bar] .mt-name{padding:5px 10px;border-radius:7px;color:var(--text,CanvasText);cursor:pointer;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
  "[data-mini-team-bar] .mt-name:hover{text-decoration:underline}",
  "[data-mini-team-bar] .mt-name[aria-selected=true]{background:var(--accent,Highlight);color:var(--on-accent,HighlightText)}",
  "[data-mini-team-bar] li .mt-field{color:var(--muted,#71717a)}",
  "[data-mini-team-bar] li button:not(.mt-act){min-height:0;padding:0;border:0;border-radius:4px;font-weight:400}",
  "[data-mini-team-bar] li button:not(.mt-act):hover{text-decoration:underline}",
  "[data-mini-team-bar] .mt-when{flex:none;font-variant-numeric:tabular-nums}",
  "[data-mini-team-bar] .mt-error{flex-basis:100%;margin:4px 0 0;color:var(--danger,inherit)}",
  "@media (pointer:coarse){[data-mini-team-bar] .mt-box{min-height:44px;font-size:calc(16px*var(--text-scale,1))}[data-mini-team-bar] button{min-height:44px}[data-mini-team-bar] .mt-name{padding:12px 10px}[data-mini-team-bar] li:not(.mt-c){padding:0}[data-mini-team-bar] li.mt-c .mt-act{min-height:44px;min-width:44px}[data-mini-team-bar] li button:not(.mt-act){min-height:44px}}",
].join("\n");

/**
 * Taken before the app's code runs, so an app that replaces it does not get what is listening here. This keeps an app from
 * sharing by a slip or a simple trick. It is no wall: code in the same page that sets out to get round it can.
 */
export const listen = typeof EventTarget === "undefined" ? (null as never) : EventTarget.prototype.addEventListener;

const PATHS = {
  mine: "M7 11V8a5 5 0 0 1 10 0v3M6 11h12a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1z",
  team: "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 6.5M18 14.2a6.5 6.5 0 0 1 3.5 5.8",
};

/**
 * Draws the line and keeps it in the page while the app redraws around it. Returns what takes it away again. `onAsk` calls back
 * when the person asked for the Share question somewhere else: it opens once there is something to share, and nothing is shared
 * before a press on it.
 */
export function mountTeamBar(team: TeamRecords, doc: Document, onAsk?: (cb: () => void) => void, app: BarApp = {}): () => void {
  const SVG = "http://www.w3.org/2000/svg";
  const bar = doc.createElement("section");
  bar.setAttribute("data-mini-team-bar", "");
  bar.setAttribute("aria-label", say("Who can see these records"));
  const style = doc.createElement("style");
  style.textContent = CSS;
  doc.head.append(style);
  /** What was begun and not sent, by record: closing the comments does not lose it. */
  const drafts = new Map<string, string>();
  /** A shared record that somebody sent this person, until it is open here. */
  let toOpen: { table: string; record: string; unsure?: boolean } | null = null;
  /** Whom this person just put on which records, for a while: the offer to hand them over. */
  let given: Given[] = [], fades: ReturnType<typeof setTimeout> | undefined;
  const give = (next: Given[]) => { given = next; clearTimeout(fades); if (next.length) fades = setTimeout(() => { given = []; draw(); }, GIVEN_MS); };
  /** These are handed over or let go, and what was written down about them with them. */
  const settled = (all: readonly Given["on"][]) => give(given.filter((g) => !all.some((on) => same(g.on, on) || isAbout(team.records(), app.words, g.on, on))));
  /** What was being written in answer to a comment, or in place of one, by record: it is there again with the record. */
  const modes = new Map<string, Mode>();
  let at: BarAt = {}, box: HTMLInputElement | HTMLTextAreaElement | null = null, names: NamePicker | null = null;
  /** What the person pressed in the app to get to the comments: they go on from there when they close them. */
  let came: Element | null = null;
  /** The button the keyboard goes on from after what was pressed (Choice.keep). */
  let keep = "";
  let panel: Panel = "none", most = ROWS, mine = 0, busy = false, error = "", gone = false, focusNext = false, asked = false, newsBy = 0, sends: Choice | undefined, recount: ReturnType<typeof setTimeout> | undefined;

  /** The comments are about this record from here on. */
  const about = (on: NonNullable<BarAt["on"]>, from?: Panel) => {
    const key = (o: typeof on) => `${o.table}/${o.id}`;
    if (at.on) { if (at.mode && drafts.get(sayKey(at))?.trim()) modes.set(key(at.on), at.mode); else modes.delete(key(at.on)); }
    const mode = modes.get(key(on));
    at = { on, ...(from ? { from } : {}), ...(mode ? { mode } : {}) };
  };
  /** What the app has open, and the last of it that the comments went along with. */
  const opened: { page: BarAt["on"] | null; sheet: BarAt["on"] | null } = { page: null, sheet: null };
  let along: { on: BarAt["on"] | null; page: boolean } = { on: null, page: false };
  const openNow = (): typeof along => ({ on: opened.sheet ?? opened.page, page: !opened.sheet });
  /**
   * The open comments are about the record that is open. Not while something is sent, nor under the hands of somebody who writes: a meeting
   * can turn the page for them. Then the comments go along with the person's next press in the app.
   */
  const follow = () => {
    const next = openNow(), was = along;
    if (gone || busy || (next.on && was.on ? same(next.on, was.on) : next.on === was.on)) return;
    if (panel === "talk" && box && doc.activeElement === box && box.value.trim()) return;
    along = next;
    if (panel !== "talk" || !at.on) return;
    // Only its button to open that record goes, or comes back.
    if (next.on && same(next.on, at.on)) { draw(); return; }
    const here = (on: NonNullable<BarAt["on"]>) => team.records().some((r) => r.table === on.table && r.id === on.id);
    if (next.on && here(next.on)) about(next.on, at.from);
    // Mini's window makes way for the comments, so its end says nothing. Leaving a record's page does.
    else if ((next.on || was.page) && was.on && same(was.on, at.on) && here(at.on)) panel = at.from ?? "none";
    else return;
    most = ROWS; error = "";
    draw();
  };

  const place = () => {
    if (gone) return;
    const spot = doc.querySelector("[data-mini-team]") ?? doc.querySelector(".page") ?? doc.body;
    if (spot && bar.parentNode !== spot) spot.prepend(bar);
  };
  const plain = (e: unknown) => (e instanceof Error && e.message ? why(e.message) : say("That did not work. Try again."));
  const run = async (c: Choice) => {
    if (busy) return;
    if (c.leaves) {
      error = "";
      try { await c.run?.(); } catch (e) { error = plain(e); }
      await count(); draw(); return;
    }
    focusNext = true;
    error = "";
    keep = c.keep ?? "";
    // An answer, or other words for a comment: written in a box of its own, and what was begun in the other one stays there.
    if (c.mode !== undefined) {
      if (c.mode === null && at.mode?.kind === "change") drafts.delete(sayKey(at));
      const { mode: _, ...rest } = at;
      at = c.mode ? { ...rest, mode: c.mode } : rest;
      if (c.text !== undefined && !drafts.get(sayKey(at))) drafts.set(sayKey(at), c.text);
      draw();
      return;
    }
    // What is offered next names how many records there are now, not when the app opened.
    if (c.go !== undefined) {
      if (c.go === "talk" && c.on) about(c.on, panel === "talk" ? at.from : panel);
      if (c.go === "talks" && panel === "none") drafts.delete("find");
      panel = c.go; most = ROWS;
      const back = panel === "none" && came?.isConnected ? (came as HTMLElement) : null;
      if (panel !== "talk") came = null;
      if (back) focusNext = false;
      await count(); draw();
      back?.focus();
      return;
    }
    busy = true; draw();
    // What else is new stays on screen after one of it was put back.
    const key = box?.getAttribute("data-box") ?? "", sent = drafts.get(key);
    try {
      await c.run?.();
      if (!c.stay) panel = "none";
      // What was written on while it was being sent stays.
      if (c.sends && drafts.get(key) === sent) { write(key, ""); if (key === sayKey(at)) { const { mode: _, ...rest } = at; at = rest; } }
    }
    catch (e) { error = plain(e); }
    busy = false;
    await count();
    draw();
    follow();
  };
  const write = (key: string, text: string) => { drafts.set(key, text); if (box?.getAttribute("data-box") === key) box.value = text; };
  /** They stayed with their own, or went back to them, while somebody shares: the line offers to open the shared ones with what they have. */
  const ownBesideTheirs = (s: TeamState) => s.shared && s.using === "mine" && !s.barred && !s.removed;
  /**
   * How many records of their own the person has, where the line says it. Counting reads every one of them, and the state changes
   * with each change a teammate makes, in every app that is open.
   */
  const count = async () => {
    const s = team.state();
    if (panel !== "share" && panel !== "devices" && !asked && !(s.shared && (s.undecided || toOpen || ownBesideTheirs(s))) && app.devices?.own.state().at !== "asked") return;
    try { mine = await team.countMine(); } catch { mine = 0; }
  };
  /** A comment taken back: its words stand in the box it was written in, before anything that was begun there. */
  const putBack = (r: NewsRow, text: string) => {
    const { mode: _, ...rest } = at, to = team.comments(at.on?.table, at.on?.id).find((c) => c.key === r.key), talk = to?.re;
    return () => {
      at = talk !== undefined && team.comments(at.on?.table, at.on?.id).some((c) => talkOf(c) === talk) ? { ...rest, mode: { kind: "answer", key: talk } } : rest;
      const key = sayKey(at);
      drafts.delete(`change ${r.key}`);
      write(key, [drafts.get(key)?.trim(), text].filter(Boolean).join("\n"));
    };
  };
  /** One comment, with what can be done about it. */
  const comment = (r: NewsRow, said: NonNullable<NewsRow["said"]>): HTMLElement => {
    const li = doc.createElement("li"), face = doc.createElement("span"), body = doc.createElement("div"), head = doc.createElement("div"), words = doc.createElement("div");
    const add = (cls: string, text: string, to: HTMLElement = head) => { const el = doc.createElement("span"); el.className = cls; el.textContent = text; to.append(el); return el; };
    li.className = "mt-c";
    if (said.answers) li.setAttribute("data-answers", "");
    if (said.done) li.setAttribute("data-done", "");
    face.className = "mt-face"; face.setAttribute("aria-hidden", "true");
    face.textContent = said.by.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => [...w][0]?.toUpperCase() ?? "").join("") || "?";
    body.className = "mt-what"; head.className = "mt-head"; words.className = "mt-say";
    add("mt-field", r.more ?? "");
    if (said.answers) add("mt-hid", ` ${say("answered")} `);
    add("mt-when", r.when);
    if (r.tag) add("mt-tag", r.tag);
    if (said.done) add("mt-when", said.done);
    let from = 0;
    for (const x of said.names) {
      words.append(r.text.slice(from, x.from));
      const name = add("mt-at", r.text.slice(x.from, x.to), words);
      if (x.me) name.setAttribute("data-me", "");
      from = x.to;
    }
    words.append(r.text.slice(from));
    body.append(head, words);
    if (said.acts.length) {
      const acts = doc.createElement("div");
      acts.className = "mt-acts";
      for (const act of said.acts) {
        const b = doc.createElement("button"), key = `${act.label === say("Reopen") ? say("Resolve") : act.label} ${r.key}`;
        b.type = "button"; b.className = "mt-act"; b.textContent = act.label; b.disabled = busy;
        b.setAttribute("data-key", key);
        b.setAttribute("aria-label", `${act.label}: ${act.about}`);
        listen.call(b, "click", (e) => { if (!e.isTrusted) return;
          if (act.mode) { void run({ label: act.label, mode: act.mode, ...(act.text === undefined ? {} : { text: act.text }) }); return; }
          const back = act.puts === undefined ? undefined : putBack(r, act.puts);
          void run({ label: act.label, stay: true, ...(back ? {} : { keep: key }), run: async () => { await act.run?.(); back?.(); } });
        });
        acts.append(b);
      }
      body.append(acts);
    }
    li.append(face, body);
    return li;
  };
  /** One row: what it is, what can be done about it, and when. */
  const lineOf = (r: NewsRow): HTMLElement => {
    const li = doc.createElement("li"), said = doc.createElement("div"), { on } = r, press = r.open ?? (on ? () => void run({ label: "", go: "talk", on }) : undefined), what = doc.createElement(press ? "button" : "span"), when = doc.createElement("span");
    said.className = "mt-what";
    what.textContent = r.text;
    said.append(what);
    if (r.more) { const m = doc.createElement("span"); m.className = "mt-field"; m.textContent = r.more; said.append(m); }
    when.className = "mt-when";
    when.textContent = r.when;
    if (press) { (what as HTMLButtonElement).type = "button"; what.setAttribute("data-key", `open ${r.key}`); listen.call(what, "click", press); }
    li.append(said);
    if (r.tag) { const t = doc.createElement("span"); t.className = "mt-tag"; t.textContent = r.tag; li.append(t); }
    li.append(when);
    if (r.acts?.length) li.setAttribute("data-acts", "");
    for (const [i, act] of [r.act, ...(r.acts ?? [])].entries()) {
      if (!act) continue;
      const b = doc.createElement("button");
      b.type = "button";
      b.className = "mt-act";
      b.setAttribute("data-key", `act ${i || ""}${r.key}`);
      b.textContent = act.label;
      b.disabled = busy;
      b.setAttribute("aria-label", `${act.label}: ${act.about}`);
      listen.call(b, "click", (e) => { if (!e.isTrusted) return;
        if (act.on) { void run({ label: act.label, go: "talk", on: act.on }); return; }
        void run({ label: act.label, ...(act.leaves ? { leaves: true } : { stay: true }), run: async () => { await act.run?.(); } });
      });
      li.append(b);
    }
    return li;
  };
  function draw() {
    if (gone) return;
    const s = team.state();
    // The comment whose words this person was changing was taken back somewhere else: what they wrote stands in the box for a new one.
    if (panel === "talk" && at.mode?.kind === "change" && !busy && s.talk) {
      const { mode, ...rest } = at;
      if (!team.comments(at.on?.table, at.on?.id).some((c) => c.key === mode.key)) {
        const text = drafts.get(sayKey(at)) ?? "";
        drafts.delete(sayKey(at)); at = rest;
        if (text.trim()) drafts.set(sayKey(at), [drafts.get(sayKey(at))?.trim(), text].filter(Boolean).join("\n"));
      }
    }
    if (asked && s.available) {
      asked = false;
      if (s.canShare && !s.shared && s.using === "mine") { panel = "share"; focusNext = true; }
    }
    // Something else was opened meanwhile, or it took too long.
    if (panel !== "none" || Date.now() > newsBy) newsBy = 0;
    if (newsBy && s.using === "team" && s.news) { panel = "news"; most = ROWS; newsBy = 0; focusNext = true; }
    const writing = panel === "talk" ? sayKey(at) : "find";
    const v = barView(s, panel, mine, team, app, Date.now(), most, { ...at, shown: opened.page, text: () => drafts.get(writing) ?? "", ...(toOpen ? { later: () => { toOpen = null; }, unsure: !!toOpen.unsure } : {}), ...(given.length ? { given: { rows: given, done: (rows) => settled(rows.map((r) => r.on)) } } : {}) });
    app.onShow?.(panel === "talk" && s.using === "team" && at.on ? at.on : null);
    const on = doc.activeElement, hadFocus = !!on && bar.contains(on), held = hadFocus ? on.getAttribute("data-key") : null;
    // The box stays where it is while everything around it is drawn again: what someone is writing is not touched.
    const kept = v?.box && box?.getAttribute("data-box") === v.box.key ? box : null;
    for (const child of [...bar.childNodes]) if (child !== kept) child.remove();
    if (!kept) { box = null; names = null; }
    bar.hidden = !v;
    if (!v) { panel = "none"; return; }
    // Read, here or in another window of the app: the list does not open by itself when something else is new.
    if ((panel === "news" || panel === "talks" || panel === "waiting" || panel === "clash" || panel === "asks" || panel === "devicesClash") && !v.rows) panel = "none";
    place();
    // It says whether the person opened it: what stands in the line beside it then makes way.
    if ((v.choices.length > 1 || !!v.box) && !v.quiet) bar.setAttribute("data-open", panel === "none" ? "" : panel); else bar.removeAttribute("data-open");
    const row = doc.createElement("div");
    row.className = "mt-row";
    const svg = doc.createElementNS(SVG, "svg"), path = doc.createElementNS(SVG, "path");
    for (const [k, val] of Object.entries({ viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) svg.setAttribute(k, val);
    path.setAttribute("d", PATHS[v.icon]);
    svg.append(path);
    const text = doc.createElement("span");
    text.className = "mt-text";
    text.setAttribute("role", "status");
    text.textContent = v.text;
    row.append(svg, text);
    // In a shared app the room for it is always there: the buttons stay where they are when someone else comes or goes.
    if (v.more || v.quiet) { const m = doc.createElement("span"); m.className = "mt-more"; m.textContent = v.more ?? ""; row.append(m); }
    // Around the box: what stands above it, and what comes under it.
    const under = v.box ? doc.createElement("div") : row;
    under.className = "mt-row";
    if (v.rows?.length || v.settled || v.stands?.length) {
      const list = doc.createElement("ul"), { settled } = v;
      for (const r of v.stands ?? []) { const li = lineOf(r); li.className = "mt-asked"; list.append(li); }
      if (settled) {
        const li = doc.createElement("li"), b = doc.createElement("button");
        b.type = "button";
        b.textContent = say(settled.shown ? "Hide {0} resolved" : "Show {0} resolved", settled.count);
        b.setAttribute("data-key", "settled");
        listen.call(b, "click", () => { at = { ...at, settled: !settled.shown }; draw(); });
        li.append(b); list.append(li);
      }
      const rest = () => {
        const li = doc.createElement("li"), more = doc.createElement("button");
        more.type = "button";
        more.textContent = say(v.earlier ? "Show {0} earlier" : "Show {0} more", v.rest ?? 0);
        more.setAttribute("data-key", "more");
        listen.call(more, "click", () => { most += MORE_ROWS; draw(); });
        li.append(more); list.append(li);
      };
      if (v.rest && v.earlier) rest();
      for (const r of v.rows ?? []) list.append(r.said ? comment(r, r.said) : lineOf(r));
      if (v.rest && !v.earlier) rest();
      (v.box?.kind === "say" ? row : under).append(list);
    }
    const field = v.box;
    if (field?.about) { const p = doc.createElement("div"); p.className = "mt-about"; p.id = "mini-team-about"; p.textContent = field.about; row.append(p); }
    if (field && !box) {
      const made = doc.createElement(field.kind === "say" ? "textarea" : "input");
      made.className = "mt-box";
      made.setAttribute("data-box", field.key);
      made.setAttribute("aria-label", field.label);
      made.setAttribute("maxlength", String(field.most));
      if (field.kind === "say") made.setAttribute("rows", "2"); else made.setAttribute("type", "search");
      made.setAttribute("placeholder", field.kind !== "say" ? field.label : at.mode?.kind === "answer" ? say("Write a reply") : say("Write a comment"));
      if (field.about) made.setAttribute("aria-describedby", "mini-team-about");
      made.value = drafts.get(field.key) ?? "";
      const naming = field.kind === "say" ? namePicker(made, () => ({ all: team.people(), me: team.me().id }), (text) => write(field.key, text), listen) : null;
      names = naming;
      if (naming) { for (const what of ["input", "click", "keyup"]) listen.call(made, what, (e) => { if ((e as KeyboardEvent).key !== "Escape") naming.look(); }); listen.call(made, "blur", () => naming.hide()); }
      // "Write your comment first." is answered by the first letter.
      listen.call(made, "input", () => { if (error && made.value.trim()) { error = ""; bar.querySelector(".mt-error")?.remove(); } drafts.set(field.key, made.value); if (field.kind === "find") { most = ROWS; draw(); } });
      listen.call(made, "keydown", (e) => {
        const k = e as KeyboardEvent;
        // While a word is being composed these keys belong to that.
        if (!k.isTrusted || k.isComposing || naming?.key(k)) return;
        if (k.key === "Escape") { k.stopPropagation(); void run(at.mode && panel === "talk" ? { label: "", mode: null } : { label: "", go: panel === "talk" ? at.from ?? "talks" : "none" }); }
        else if (k.key === "Enter" && (field.kind === "find" || k.metaKey || k.ctrlKey)) {
          k.preventDefault();
          if (field.kind === "say") { if (sends) void run(sends); } else [...bar.querySelectorAll<HTMLButtonElement>("li button")][0]?.focus();
        }
      });
      box = made;
    }
    sends = v.choices.find((c) => c.sends);
    if (v.choices.length) {
      const todo = doc.createElement("div");
      todo.className = "mt-do";
      for (const c of v.choices) {
        const b = doc.createElement("button");
        b.type = "button";
        b.textContent = c.label;
        b.disabled = busy;
        b.setAttribute("data-key", c.go ? `go ${c.go}` : (c.key ?? c.label));
        if (c.primary) b.setAttribute("data-primary", "");
        if (c.danger) b.setAttribute("data-danger", "");
        // The app's own code is in this page too: only a press a person made may change who sees the records (`listen`).
        listen.call(b, "click", (e) => { if (e.isTrusted) void run(c); });
        todo.append(b);
      }
      under.append(todo);
    }
    if (error) { const p = doc.createElement("p"); p.className = "mt-error"; p.setAttribute("role", "alert"); p.textContent = error; under.append(p); }
    if (box && under !== row) { if (kept) { kept.before(row); kept.after(under); } else bar.append(row, box, under); if (names) box.after(names.list); } else bar.append(row);
    const onward = focusNext && keep && !busy ? [...bar.querySelectorAll("button")].find((b) => b.getAttribute("data-key") === keep) ?? bar.querySelector<HTMLElement>("[data-key=settled]") : null;
    if (onward) { onward.focus(); focusNext = false; keep = ""; return; }
    if (focusNext && box && !busy) { box.focus(); focusNext = false; return; }
    if (box && doc.activeElement === box) return;
    if (busy || !(focusNext || hadFocus)) return;
    // The pressed button is gone: a person on the keyboard goes on from the first choice of what came instead. Drawn again because
    // someone else did something, they stay where they were; where that is gone, the last choice, which never changes anything.
    const all = [...bar.querySelectorAll("button")];
    (focusNext ? all[0] : all.find((b) => b.getAttribute("data-key") === held) ?? all.at(-1))?.focus();
    focusNext = false;
  }

  // While the app starts, nothing says yet whether its records are shared: what was sent waits until that is known.
  let known = false;
  void Promise.resolve(team.checked).then(() => { known = true; });
  const bring = () => {
    const s = team.state();
    if (gone || !toOpen || s.opening || (!known && s.using !== "team")) return;
    if (s.using === "team") { const to = toOpen; toOpen = null; const on = { table: to.table, id: to.record }; if (panel === "talk" && !(at.on && same(at.on, on))) { about(on, at.from); most = ROWS; draw(); } app.open?.(to.table, to.record); }
    else if (!s.shared && s.available) { toOpen = null; team.say("That record is not shared any more, so it cannot be opened here."); }
    else if (!s.available) toOpen = null;
  };
  const off = team.onState(() => { bring(); void count().then(draw); });
  const offOwn = app.devices?.own.onState(() => { void count().then(draw); });
  // An app that rewrites its page takes the line out with it: put it back.
  const watch = new MutationObserver(() => { if (!gone && !bar.hidden && (!bar.isConnected || bar.parentNode !== (doc.querySelector("[data-mini-team]") ?? bar.parentNode))) place(); });
  watch.observe(doc.body, { childList: true, subtree: true });
  void count().then(draw);
  // Whether the records are shared already is known first: then there is nothing to ask.
  onAsk?.(() => { void Promise.resolve(team.checked).then(async () => { asked = true; await count(); draw(); }); });
  // What is new is known a moment after the records are here. Later than that the list would come up over what the person is doing.
  app.onTalk?.((table, id) => {
    // Only after a press: an app that draws again must not take the keyboard from someone who writes.
    if (gone || busy || doc.defaultView?.navigator.userActivation?.isActive === false) return;
    const from = doc.activeElement;
    came = from && from !== doc.body && !bar.contains(from) ? from : null;
    about({ table, id }, "none"); along = openNow();
    panel = "talk"; most = ROWS; error = ""; focusNext = true;
    draw();
    bar.scrollIntoView?.({ block: "nearest" });
  });
  app.onOpened?.((on, by) => { opened[by] = on; queueMicrotask(follow); });
  const pressed = (e: Event) => { if (!bar.contains(e.target as Node | null)) follow(); };
  for (const what of ["click", "keyup"]) listen.call(doc, what, pressed);
  app.onKept?.((on, was, now) => {
    const to = peopleOn(team, app.words?.[on.table], now, was);
    if (gone || !to.length) return;
    // One after another, as when somebody's work is passed on: one offer for all of them.
    give([...given.filter((g) => !same(g.on, on)), { on, to }]);
    draw();
  });
  app.onMeet?.(() => { if (!gone && panel === "none" && !busy) draw(); });
  app.onMine?.(() => {
    if (gone || busy) return;
    if (panel === "share" || panel === "devices") void count().then(draw);
    else if (ownBesideTheirs(team.state())) { clearTimeout(recount); recount = setTimeout(() => { if (!gone && !busy) void count().then(draw); }, RECOUNT_MS); }
  });
  app.onHand?.((on) => {
    // Handed over since they wrote it: the comments do not suggest it again until they write another.
    if (!gone && at.on?.table === on.table && at.on.id === on.id) { const last = team.comments(on.table, on.id).at(-1); at = { ...at, ...(last ? { handed: last.key } : {}) }; draw(); }
    if (gone || !given.some((g) => same(g.on, on))) return;
    settled([on]); draw();
  });
  app.onSent?.((to) => {
    toOpen = to;
    if (team.state().using === "team") bring();
    else void Promise.resolve(team.checked).then(async () => { bring(); if (toOpen) { panel = "none"; focusNext = true; await count(); draw(); } });
  });
  app.onMissing?.((to) => {
    const s = team.state();
    // Their own records, or shared ones that are all here: it is really gone. While those still open, the line brings it up after.
    if (gone || !(s.using === "team" ? s.opening : s.shared && !s.barred)) return false;
    toOpen = { ...to, unsure: true };
    panel = "none"; focusNext = true;
    draw();
    bar.scrollIntoView?.({ block: "nearest" });
    return true;
  });
  app.onNews?.(() => { newsBy = Date.now() + NEWS_MS; draw(); });
  return () => { gone = true; clearTimeout(fades); for (const what of ["click", "keyup"]) doc.removeEventListener(what, pressed); clearTimeout(recount); off(); offOwn?.(); watch.disconnect(); bar.remove(); style.remove(); };
}
