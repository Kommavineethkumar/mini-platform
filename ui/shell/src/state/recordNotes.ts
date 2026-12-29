// The notes that mention a shared record of a made app (docs/design/made-app-links.md), for "Linked items" beside the record: the person's
// own and the team's, in the workspace and in the project the record is looked at from. This window reads the team's notes as the person, so
// nobody is told of a note they may not open, and the app the record is in is told nothing at all. Notes finds the links in them.
import { effect, signal, untracked } from "@preact/signals";
import type { Context, MiniEvent } from "@mini/types";
import type { LinkedRow } from "@mini/types/linkedItem";
import { mentionEntry, NOTES_APP, NOTES_ROOM, type NoteMention, parseMentions, RECORD_MENTIONS } from "@mini/types/recordMentions";
import { recordOfKey } from "@mini/types/recordLinks";
import { itemLink } from "@mini/types/itemLink";
import { bareId } from "@mini/briefs/answer";
import { api, explain } from "../api/client";
import { scopeFor } from "./collabScope";
import { readTeamRoom, roomClosed } from "./coreRooms";
import { eventIn } from "./itemDiscussions";
import { appById, contexts, eventTaps, focusedId } from "./store";

/** The record whose notes are asked for, and the place it is looked at from. */
export interface RecordAsked { appId: string; key: string; title: string; context: Context | undefined }
export interface RecordNote extends Pick<NoteMention, "key" | "title" | "updatedAt"> { /** Whose it is, in words. */ whose: string; /** Where it opens. */ context: Context }
interface PlaceNotes { notes: NoteMention[]; /** The team's notes could not be read now: these are the ones this device had. */ behind?: true; failed?: string }
export interface RecordNotes { notes: RecordNote[]; behind?: true; failed?: string }

const states = signal<ReadonlyMap<string, PlaceNotes>>(new Map());
const placeKey = (c: Context): string => JSON.stringify([c.account, c.org, c.workspace, c.project]);

/** Whether this item is a record whose notes can be looked for here. */
export const hasNotes = (v: RecordAsked): v is RecordAsked & { context: Context } => !!v.context?.account && recordOfKey(v.key) !== null && !!appById.value.get(NOTES_APP)?.enabled;
/** The workspace, and the project it is looked at from. */
function placesOf(v: RecordAsked): Context[] {
  if (!hasNotes(v)) return [];
  const { project, ...workspace } = v.context;
  return project ? [workspace, v.context] : [workspace];
}

const FRESH_MS = 60_000, AGAIN_MS = 5_000, HEARD_MS = 800, MOST = 1000;
const read = new Map<string, number>(), reading = new Map<string, Promise<void>>(), latest = new Map<string, number>();
let turn = 0;
/** Those of the team, live. Null where they could not be read, and none where they are not this person's to read. */
async function teamNotes(at: Context): Promise<{ value: unknown }[] | null> {
  const tree = contexts.peek(), scope = tree && scopeFor({ ...tree, active: at as typeof tree.active }, "team");
  if (!scope || scope.kind === "personal") return [];
  try { return (await readTeamRoom(scope, NOTES_APP, NOTES_ROOM)).flatMap((e) => mentionEntry(e.id, e.value) ?? []).slice(0, MOST); }
  catch (e) { return roomClosed(e) ? [] : null; }
}
async function readPlace(at: Context): Promise<void> {
  const key = placeKey(at), mine = ++turn;
  latest.set(key, mine);
  let next: PlaceNotes;
  try {
    const team = await teamNotes(at), r = await api.invoke({ action: RECORD_MENTIONS, input: team ? { team } : {}, context: at });
    if (r.status !== "ok") throw r.status === "denied" ? r.error : new Error("Mini waits for your answer in Requests.");
    next = { notes: parseMentions(r.output), ...(team ? {} : { behind: true as const }) };
  } catch (e) { next = { notes: states.peek().get(key)?.notes ?? [], failed: explain(e) }; }
  // One that was asked before something changed says how it was.
  if (latest.get(key) === mine) states.value = new Map(states.peek()).set(key, next);
}
/** Looks again, unless that was done in the last `within`. Two asks at once are one look. */
export async function loadRecordNotes(v: RecordAsked, within = 0): Promise<void> {
  await Promise.all(placesOf(v).map((at) => {
    const key = placeKey(at), going = reading.get(key);
    if (going) return going;
    if (within && Date.now() - (read.get(key) ?? 0) < within) return undefined;
    read.set(key, Date.now());
    const now: Promise<void> = readPlace(at).finally(() => { if (reading.get(key) === now) reading.delete(key); });
    reading.set(key, now);
    return now;
  }));
}

/** The notes that mention it, the ones changed last first; undefined until they were looked for once. */
export function notesOf(v: RecordAsked): RecordNotes | undefined {
  const places = placesOf(v), have = places.flatMap((at) => { const s = states.value.get(placeKey(at)); return s ? [{ at, s }] : []; });
  if (!places.length || !have.length) return undefined;
  const notes = have.flatMap(({ at, s }) => s.notes.filter((n) => n.records.some((r) => r.app === v.appId && r.key === v.key && (!r.workspace || bareId(r.workspace) === bareId(at.workspace))))
    .map((n): RecordNote => ({ key: n.key, title: n.title, updatedAt: n.updatedAt, context: at, whose: n.team ? (at.project ? "Project note" : "Team note") : "Only yours" }))).sort((a, b) => b.updatedAt - a.updatedAt);
  const failed = have.find(({ s }) => s.failed)?.s.failed;
  return { notes, ...(have.some(({ s }) => s.behind) ? { behind: true as const } : {}), ...(failed ? { failed } : {}) };
}
/** Notes that are among the linked items already are not said twice. */
export const besidesLinked = (notes: readonly RecordNote[], linked: readonly LinkedRow[]): RecordNote[] => {
  const have = new Set(linked.flatMap((r) => (r.app === NOTES_APP && r.key ? [r.key] : [])));
  return notes.filter((n) => !have.has(n.key));
};

const title = (v: string): string => v.replace(/[[\]\\`*_#]/g, " ").replace(/\s+/g, " ").trim() || "Record";
/** Starts a note of the person's own about the record, with its link in it. The name is the one Mini shows, which is no name where not everyone may see it. Answers what opens it. */
export async function writeNoteAbout(v: RecordAsked): Promise<{ key: string; context: Context } | string> {
  const at = placesOf(v)[0], link = at && itemLink({ app: v.appId, key: v.key, workspace: at.workspace });
  if (!at || !link) return "A note about this can’t be made here.";
  try {
    const name = title(v.title), r = await api.invoke({ action: "notes.create.v1", input: { text: `# ${name}\n\n[${name}](${link})\n\n` }, context: at });
    if (r.status !== "ok") throw r.status === "denied" ? r.error : new Error("Mini waits for your answer in Requests.");
    const id = (r.output as { id?: unknown } | undefined)?.id;
    void loadRecordNotes(v);
    return typeof id === "string" && id ? { key: `mine:${id}`, context: at } : "The note was made. Open Notes to see it.";
  } catch (e) { return explain(e); }
}

let wired = false;
/** Idempotent. `shown`: the records on show now, and the one the sheet is open for. */
export function wireRecordNotes(shown: () => readonly RecordAsked[]): void {
  if (wired) return;
  wired = true;
  effect(() => { const now = shown().filter(hasNotes); untracked(() => { for (const v of now) void loadRecordNotes(v, FRESH_MS); }); });
  // Back at the record, most likely from the note about it.
  effect(() => { void focusedId.value; untracked(() => { for (const v of shown().filter(hasNotes)) void loadRecordNotes(v, AGAIN_MS); }); });
  let timer: ReturnType<typeof setTimeout> | undefined;
  eventTaps.add((ev) => {
    if (!changes(ev)) return;
    read.clear();
    reading.clear();
    clearTimeout(timer);
    timer = setTimeout(() => { for (const v of untracked(shown).filter((x) => untracked(() => hasNotes(x)))) void loadRecordNotes(v); }, HEARD_MS);
  });
}
/** A note was written by a teammate, in another window or by an agent; or this person's places changed, so what they may read may have too. */
function changes(ev: MiniEvent): boolean {
  if (ev.type === "portal.resync" || ev.type === "events.lagged") return true;
  if (ev.type === "activity.appended") { const a = (ev as { activity?: { kind?: unknown; action?: unknown } }).activity; return a?.kind === "action.invoke" && typeof a.action === "string" && a.action.startsWith("notes.") && a.action !== RECORD_MENTIONS && !/\.(list|get|search|about|find|linked)\./.test(a.action); }
  if (ev.type !== "portal.collab.ops") return false;
  const target = ev.target as { id?: unknown } | undefined, tree = contexts.peek();
  if (target?.id !== `${NOTES_APP}/${NOTES_ROOM}` || !tree) return false;
  const here = scopeFor(tree, "team"), active = tree.active, workspace = active.project ? scopeFor({ ...tree, active: { ...active, project: undefined } as typeof active }, "team") : null;
  return [here, workspace].some((s) => s && s.kind !== "personal" && eventIn(ev, s));
}
export function resetRecordNotesForTests(): void { states.value = new Map(); read.clear(); reading.clear(); latest.clear(); }
