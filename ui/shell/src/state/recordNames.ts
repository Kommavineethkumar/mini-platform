// Whoever is named with "@" in a note of a shared record, or in any other long text of it, hears of it once in Mini's inbox
// (docs/design/made-app-links.md, "Named in a note"). As with a comment, the Mini of whoever wrote it tells them, as that person and in
// their words: in the record's own discussion, or, where somebody in the workspace cannot see these records, in a direct message to
// whoever can. Nothing of it is brought back into the app's comments (recordTalk.ts). Loaded when this person wrote a record.
//
// What was there before comes from the Portal, which keeps what a record was: so it does not matter which window or computer saw the
// record last, and a message carries when the change began and whom it is for, which makes it the same message however often it is sent.
import type { Person } from "@mini/sdk/conversations";
import type { CollabScope, MiniEvent } from "@mini/types";
import { parseCoreDoc } from "@mini/types/coreRoom";
import { recordKeyOf, recordsRoom } from "@mini/types/recordLinks";
import { recordName } from "@mini/sdk/madeRecords";
import { HostError, req } from "../api/client";
import { readTeamRoom, roomClosed, teamRoomPath } from "./coreRooms";
import { membersIn } from "./firstDayStore";
import { indexOf, loadIndex, teamOfRow } from "./itemDiscussions";
import { sendKept } from "./itemThread";
import { asNow, byRule, nameForAll, type SharedTable, sharedTables } from "./madeRecords";
import { hiddenFrom, tellDirectly } from "./recordDirect";
import { type Change, mayName, newNames, type NoteField, readPast, wordsFor } from "./recordNamesLogic";
import { FROM_NOTE, inLine, workspaceIn } from "./recordTalk";
import { placePath } from "./starters";
import { toast } from "./store";
import { idHash } from "./wentTo";

/** What is still to be looked at, kept on this device: Mini is often closed right after the last note. */
export const NAMES_KEY = "mini.names.owed";
/** Somebody who goes on writing may not have come to the end of the name. */
const SETTLE_MS = 4000;
/** More records than these at once were brought in, and tell nobody. A long import comes in parts. */
const BULK = 10, REST_MS = 30_000;
const DAY_MS = 24 * 3600_000;
/** The team could not be reached: once more after these, then when Mini has it again. */
const AGAIN_MS = [10_000, 60_000];
/** Without what it was before, only a record made just now is known to be new. */
const NEW_MS = 10 * 60_000;

interface Owed { account: string; org: string; workspace: string; app: string; team: string; table: string; id: string; /** The first of what this person wrote since it was last looked at. */ from: number; at: number }
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const keyOf = (o: Omit<Owed, "from" | "at">): string => JSON.stringify([o.account, o.org, o.workspace, o.app, o.team, o.table, o.id]);
const tableIn = (o: Owed): string => JSON.stringify([o.account, o.org, o.workspace, o.app, o.team, o.table]);
function all(): Owed[] {
  try { const v: unknown = JSON.parse(localStorage.getItem(NAMES_KEY) ?? "[]"); return Array.isArray(v) ? v.filter((o): o is Owed => isObj(o) && typeof o.id === "string" && typeof o.at === "number" && typeof o.from === "number" && Date.now() - o.at < DAY_MS) : []; } catch { return []; }
}
function keep(list: readonly Owed[]): void {
  try { if (list.length) localStorage.setItem(NAMES_KEY, JSON.stringify(list.slice(-50))); else localStorage.removeItem(NAMES_KEY); } catch { /* private mode: only this window knows */ }
}
const timers = new Map<string, ReturnType<typeof setTimeout>>(), waits = new Map<string, Owed>(), resting = new Map<string, number>(), told = new Set<string>();
function drop(o: Owed): void { const k = keyOf(o); clearTimeout(timers.get(k)); timers.delete(k); waits.delete(k); keep(all().filter((x) => keyOf(x) !== k)); }

/** The long texts of a table, each called as its form calls it. */
const notesOf = (t: SharedTable): NoteField[] => t.fields.filter((f) => f.type === "long").map((f) => ({ name: f.name, words: f.words.charAt(0).toUpperCase() + f.words.slice(1) }));
const tableOf = async (o: Pick<Owed, "app" | "team" | "table">): Promise<SharedTable | undefined> => (await sharedTables()).find((t) => t.appId === o.app && t.team === o.team && t.table === o.table);
const entry = (id: string, value: unknown) => ({ id, value, seq: 0, by: "", at: 0 });

/** This person wrote records of a table. `ev` has what was written. */
export async function namesWritten(ev: MiniEvent, app: string, team: string, name: string): Promise<void> {
  const scope = workspaceIn(ev), data = isObj(ev.data) ? ev.data : {}, table = await tableOf({ app, team, table: name });
  if (!scope?.self || !scope.capabilities.canWrite || !table || byRule(data.session)) return;
  const notes = notesOf(table), wrote = notes.length ? parseCoreDoc(ev.data).entries.filter((e) => e.by === scope.self?.id) : [];
  const now = Date.now(), at = { account: scope.account ?? "", org: scope.orgId ?? "", workspace: scope.workspaceId ?? "", app, team, table: name };
  if (!wrote.length) return;
  const rest = tableIn({ ...at, id: "", from: 0, at: 0 }), many = wrote.length > BULK || now < (resting.get(rest) ?? 0);
  for (const e of many ? [] : wrote) {
    const had = waits.get(keyOf({ ...at, id: e.id }));
    // Looked at again also when the name is gone: it was taken out before anybody was told.
    if (!had && !mayName(asNow(table, e).value, notes)) continue;
    later({ ...at, id: e.id, from: had?.from ?? e.seq, at: now }, SETTLE_MS);
  }
  const waiting = [...waits.values()].filter((o) => tableIn(o) === rest);
  if (!many && waiting.length <= BULK) return;
  for (const o of waiting) drop(o);
  resting.set(rest, now + REST_MS);
}
function later(o: Owed, ms: number, tries = 0): void {
  const k = keyOf(o);
  clearTimeout(timers.get(k));
  waits.set(k, o);
  keep([...all().filter((x) => keyOf(x) !== k), o]);
  timers.set(k, setTimeout(() => { timers.delete(k); inLine(`names ${k}`, () => look(o, tries)); }, ms));
}
/** What was left when Mini was closed, or while the team could not be reached. */
export function resumeNames(): void { for (const o of all()) if (!timers.has(keyOf(o))) later(o, SETTLE_MS); }

async function look(o: Owed, tries: number): Promise<void> {
  const scope = teamOfRow({ account: o.account, org: o.org, note: { workspaceId: o.workspace, projectId: null } as never });
  // Their account is not here yet: it stays for when Mini has it.
  if (!scope?.self) { waits.delete(keyOf(o)); return; }
  try {
    await tell(scope, o);
    // Written in again meanwhile: that is looked at in its turn.
    if (!timers.has(keyOf(o))) drop(o);
  } catch (e) {
    if (timers.has(keyOf(o))) return;
    if (roomClosed(e)) { drop(o); return; }
    const next = AGAIN_MS[tries];
    if (next !== undefined) { later(o, next, tries + 1); return; }
    waits.delete(keyOf(o));
    toast("Your note is saved, but Mini could not reach your team. Whoever it names is told when it can.", { icon: "warn" });
  }
}

interface Past { changes: Change[]; now: Record<string, unknown> | null }
/** What a record was, and is. A Portal that keeps nothing of that knows only the record, and then only one made just now is new. */
async function pastOf(scope: CollabScope, o: Owed, me: string): Promise<Past> {
  const room = recordsRoom(o.team, o.table), path = teamRoomPath(scope, o.app, room, "/past", { id: o.id });
  try { return path ? (readPast(await req<unknown>("GET", path), o.id) as Past) : { changes: [], now: null }; }
  catch (e) {
    if (!(e instanceof HostError) || e.status !== 404) throw e;
    const now = (await readTeamRoom(scope, o.app, room)).find((x) => x.id === o.id), v = now && isObj(now.value) ? now.value : null;
    const fresh = v?.addedById === me && typeof v.createdAt === "number" && Date.now() - v.createdAt < NEW_MS;
    return { changes: v && fresh ? [{ seq: now?.seq ?? 0, kind: "add", by: me, began: v.createdAt as number, before: null, after: v }] : [], now: v };
  }
}

async function tell(scope: CollabScope, o: Owed): Promise<void> {
  const me = scope.self?.id ?? "", table = await tableOf(o), past = table && (await pastOf(scope, o, me));
  if (!table || !past?.now) return;
  const here = (v: Record<string, unknown> | null) => (v ? (asNow(table, entry(o.id, v)).value as Record<string, unknown>) : null);
  const now = here(past.now), changes = past.changes.map((c) => ({ ...c, before: here(c.before as never), after: here(c.after as never) }));
  const mine = changes.filter((c) => c.by === me && c.seq >= o.from && !given(c, o.id)).reverse(), notes = notesOf(table);
  if (!mine.length || !now || now.demo === true) return;
  const people = (await membersIn(scope, placePath(scope))).map((m) => ({ id: m.userId, name: m.name }));
  const found = mine.map((c) => ({ c, ...newNames(c, changes.filter((x) => x.seq < c.seq), now, notes, people) })), unclear = [...new Set(found.flatMap((f) => f.unclear))];
  if (unclear.length) toast(`More than one of your team is called ${new Intl.ListFormat("en").format(unclear)}. Write the whole name after the @ to tell one of them.`, { icon: "warn" });
  const new_ = found.flatMap((f) => f.named.map((n) => ({ ...n, mark: `${FROM_NOTE}${f.c.began.toString(36)}-${idHash(JSON.stringify([o.team, o.table, o.id, n.person.id])).replace(".", "-")}` }))).filter((n) => n.person.id !== me && !told.has(n.mark));
  if (!new_.length) return;
  const item = { scope, appId: o.app, key: recordKeyOf({ table: o.table, id: o.id }) }, roles = await hiddenFrom(scope, o.app, o.team);
  if (!roles && indexOf(scope)?.status !== "ready") await loadIndex(scope);
  const missed: string[] = [];
  for (const { person, field, line, mark } of new_) {
    const { body, plain } = wordsFor(line, person, people);
    // Somebody in the workspace cannot see these records: then nothing of them is said where everybody can read it.
    if (roles) await tellDirectly({ item: { ...item, title: recordName(table, now) }, appName: table.app, roles, comment: mark, text: plain, told: (await membersIn(scope, placePath(scope))).filter((m) => m.userId === person.id), clientId: mark, field: field.words });
    else {
      const said = await sendKept({ ...item, title: await nameForAll(scope, table, now) }, [{ address: `user:${person.id}`, name: person.name } satisfies Person], `${field.words}: ${body}`, mark);
      if (said.ok) { if (said.warning) toast(said.warning, { icon: "warn" }); }
      else if (said.later) throw new Error(said.message);
      // Another window, or this one before Mini was closed, told them of this change when the line said less.
      else if (!said.there) missed.push(person.name);
    }
    told.add(mark);
  }
  if (missed.length) toast(`Your note is saved, but ${new Intl.ListFormat("en").format(missed)} did not get it in the inbox.`, { icon: "warn" });
}
/** Not written by anybody now: one the app made when the last of a series was done, with the same notes, or one that was a person's own until it was shared. */
const given = (c: Change, id: string): boolean => c.kind === "add" && (/_r\d{1,6}$/.test(id) || (typeof c.after?.createdAt === "number" && c.after.createdAt < c.began - DAY_MS));

/** For tests. */
export function resetNamesForTests(): void { for (const t of timers.values()) clearTimeout(t); timers.clear(); waits.clear(); resting.clear(); told.clear(); localStorage.removeItem(NAMES_KEY); }
