// Look backs of the workspace or project in front (docs/design/collaboration-framework.md, "A look back"): starting one, writing what went
// well, what did not and what to change, "Me too", tasks made of it, and what Home says. What counts is sdk/types/lookBacks.ts; the room
// they are in is askedRoom.ts, which polls share. How a task stands is read from the Board each time, and never kept.
import { computed, signal } from "@preact/signals";
import { RULE_VIA } from "@mini/types/teamRules";
import type { CollabScope, MiniEvent } from "@mini/types";
import type { CoreEntry, CoreOp } from "@mini/types/coreRoom";
import { ABOUT_MAX, LOOKS_MAX, NOTES_MAX, NOTE_MAX, PARTS, lastTime, lineTooLong, linesOf, lookKey, lookValue, looksOf, nextKey, nextValue, noteKey, noteValue, parseLook, tidyLooks, tooKey, tooRefs, tooValue, type LookBack, type Looked, type Next, type Note, type Part } from "@mini/types/lookBacks";
import { goalLine, workOf, type Task } from "@mini/types/teamGoals";
import { api } from "../api/client";
import { askedNews, askedRoom, closesWithPlace, entriesNow, justAsked, nameIn, pressedOn, withName, writeAsked, type AskedRoom } from "./askedRoom";
import { audienceContext, lockedNow } from "./audience";
import { NotKept, whyNotKept } from "./firstStepsStore";
import { activeTeamScope } from "./itemDiscussions";
import type { Actor } from "./itemDiscussionsLogic";
import { makeTask } from "./itemTask";
import { homesUp, inFront, pollsSheet } from "./pollsStore";
import { seenEnds } from "./seenEnds";
import { now } from "./sidebar";
import { randomWord } from "./starterValues";
import { placePath } from "./starters";
import { toast } from "./store";

export interface Looks { open: Looked[]; over: Looked[]; status: AskedRoom["status"] }

/** "Me too" as this person pressed it and the Portal has not taken yet, by look back: the notes they say it of. */
const pressing = signal<ReadonlyMap<string, readonly string[]>>(new Map());
const setPressing = (id: string, to: readonly string[] | null): void => { const next = new Map(pressing.peek()); if (to) next.set(id, to); else next.delete(id); pressing.value = next; };
const mineToo = (l: Looked, scope: CollabScope, all: ReadonlyMap<string, readonly string[]>): Looked => {
  const refs = all.get(l.look.id), me = scope.self?.id;
  return refs && me ? { ...l, notes: l.notes.map((n) => ({ ...n, too: [...n.too.filter((x) => x !== me), ...(n.by !== me && refs.includes(n.ref) ? [me] : [])] })) } : l;
};
/** With the names the place has for whoever wrote. */
const known = (l: Looked, scope: CollabScope): Looked => ({ ...l, look: { ...l.look, byName: nameIn(scope, l.look.by, l.look.byName) }, notes: l.notes.map((n) => ({ ...n, byName: nameIn(scope, n.by, n.byName) })) });
/** The look backs of a place, when that is the one in front; null until they are known. */
export function looksHere(scope: CollabScope | null): Looks | null {
  const r = askedRoom.value, all = pressing.value;
  void now.value;
  if (!r || !scope || r.scope.key !== scope.key || (r.status !== "ready" && !r.entries.size)) return null;
  const l = looksOf(r.entries.values(), Date.now());
  return { status: r.status, open: l.open.map((x) => mineToo(known(x, scope), scope, all)), over: l.over.map((x) => known(x, scope)) };
}
/** Can this person write? Someone who may only look can read all of it. */
export const mayWrite = (scope: CollabScope): boolean => scope.capabilities.canWrite && !!scope.self;
export const wrote = (l: Looked, scope: CollabScope): boolean => l.people.includes(scope.self?.id ?? "");
export const waitsForWords = (l: Looked, scope: CollabScope): boolean => mayWrite(scope) && l.open && !wrote(l, scope);

// ------------------------------------------------------------------ on Home

/** What came of one stays on Home this long, or until "Got it". */
const TOLD_MS = 3 * 86_400_000;
const seen = seenEnds("mini.lookbacks.v1");
const mark = (scope: CollabScope, l: Looked): string => JSON.stringify([scope.account, scope.self?.id, scope.key, l.look.key, l.look.closed ? l.look.seq : l.ended ?? 0]);
export const sawLooks = (scope: CollabScope, list: readonly Looked[]): void => seen.add(list.filter((l) => !l.open).map((l) => mark(scope, l)));
export interface ShownLooks { scope: CollabScope; /** Open, those that wait for this person first. */ open: Looked[]; told: Looked[] }
export const shownLooks = computed<ShownLooks | null>(() => {
  const scope = activeTeamScope.value, l = looksHere(scope), t = Date.now();
  if (!scope || !l) return null;
  const open = [...l.open].sort((a, b) => Number(waitsForWords(b, scope)) - Number(waitsForWords(a, scope)));
  // One nobody wrote in is news only for whoever started it.
  const told = l.over.filter((x) => t - (x.ended ?? 0) < TOLD_MS && (x.notes.length > 0 || x.look.by === scope.self?.id) && !seen.has(mark(scope, x)));
  return open.length || told.length ? { scope, open, told } : null;
});

// ------------------------------------------------------------------ the dialog

export type LookAt = { at?: string; /** The form for a new one, with these words in it. */ start?: string; /** Straight to writing in `at`. */ write?: boolean };
/** Whose look backs the dialog shows, and where in it; null when it is closed. */
export const looksSheet = signal<(LookAt & { scope: CollabScope }) | null>(null);
export function openLooks(scope = activeTeamScope.peek(), how: LookAt = {}): void { if (scope?.self && inFront(scope)) looksSheet.value = { scope, ...how }; }
export const closeLooks = (): void => { looksSheet.value = null; };

/** What a person is writing: a line for each thing. `id` names the notes, so that sending the same twice makes none twice. */
export interface Draft { id: string; text: Record<Part, string> }
const drafts = new Map<string, Draft>();
const spot = (scope: CollabScope, look: string): string => `${scope.key} ${look}`;
export const newDraft = (): Draft => ({ id: randomWord(8), text: { well: "", hard: "", change: "" } });
/** It is kept in this window, and nobody sees it, until it is shared. */
export const draftOf = (scope: CollabScope, look: string): Draft => drafts.get(spot(scope, look)) ?? newDraft();
export const hasDraft = (scope: CollabScope, look: string): boolean => drafts.has(spot(scope, look));
export function keepDraft(scope: CollabScope, look: string, d: Draft | null): void { if (d && PARTS.some((p) => d.text[p].trim())) drafts.set(spot(scope, look), d); else drafts.delete(spot(scope, look)); }
export const draftLines = (d: Draft): number => PARTS.reduce((n, p) => n + linesOf(d.text[p]).length, 0);

// ------------------------------------------------------------------ writing

const AWAY = "Mini cannot reach your team right now. Try again when you are connected.";
const MOVED = "This was changed in another window. Look at it again, then try once more.";
const GONE = "This look back is not here any more.";
const OVER = "This look back is closed, so nothing can be added.";
/** One line is one note. */
export const LONG = `One line can have ${NOTE_MAX} characters at most. Split the long one.`;
const FULL = `${LOOKS_MAX} look backs are the most at one time. One has to close first.`;
async function fresh(scope: CollabScope): Promise<ReadonlyMap<string, CoreEntry>> {
  const entries = await entriesNow(scope);
  if (!entries) throw new NotKept(AWAY);
  return entries;
}
const oneOf = (entries: ReadonlyMap<string, CoreEntry>, id: string): Looked | undefined => { const l = looksOf(entries.values(), Date.now()); return [...l.open, ...l.over].find((x) => x.look.id === id); };
async function openOne(scope: CollabScope, id: string): Promise<{ l: Looked; entries: ReadonlyMap<string, CoreEntry> }> {
  const entries = await fresh(scope), l = oneOf(entries, id);
  if (!l) throw new NotKept(GONE);
  if (!l.open) throw new NotKept(OVER);
  return { l, entries };
}
/** Write, and say why when it did not get in. */
async function keep(scope: CollabScope, ops: () => Promise<readonly CoreOp[]>): Promise<void> {
  try { const all = await ops(); if (all.length && (await writeAsked(scope, all)).size < all.length) throw new NotKept(MOVED); } catch (e) { throw whyNotKept(e, scope); }
}

/** Ask everybody here to look back at something. Gives its id. The same `id` again, after an answer that was lost, starts no second one. `via`: what started it for them. */
export async function startLook(scope: CollabScope, about: string, name: string, until?: number, id = randomWord(12), via?: string): Promise<string> {
  const words = goalLine(about, ABOUT_MAX), me = scope.self?.id;
  if (!words || !me) throw new NotKept("Say what you want to look back on.");
  await keep(scope, async () => {
    const entries = await fresh(scope), t = Date.now(), key = lookKey(id, me), had = entries.get(key);
    if (!had && looksOf(entries.values(), t).open.length >= LOOKS_MAX) throw new NotKept(FULL);
    // What nobody reads any more goes first. It is no reason not to start.
    await writeAsked(scope, tidyLooks(entries.values(), t, me)).catch(() => {});
    return [{ op: "set", id: key, value: lookValue({ about: words, byName: name, asked: t, ...(until ? { until } : {}), ...(via ? { via } : {}) }), ifSeq: had?.seq ?? 0 }];
  });
  return id;
}

/** Share what was written, all of it at once. It throws when nobody can read it there, so that the words stay with who wrote them. */
export async function shareNotes(scope: CollabScope, id: string, d: Draft, name: string): Promise<void> {
  await sendNotes(scope, id, d, name);
  // Taken out in that very moment. When it is put back, sharing the same words once more makes none twice.
  const now = await entriesNow(scope);
  if (now && !oneOf(now, id)) throw new NotKept(GONE);
}
const sendNotes = (scope: CollabScope, id: string, d: Draft, name: string): Promise<void> => keep(scope, async () => {
  if (PARTS.some((p) => lineTooLong(d.text[p]))) throw new NotKept(LONG);
  const { l } = await openOne(scope, id), me = scope.self?.id ?? "", t = Date.now(), lines = PARTS.flatMap((part) => linesOf(d.text[part]).map((text, i) => ({ part, text, key: noteKey(id, me, `${d.id}${part}${String(i).padStart(2, "0")}`) })));
  // The same words sent again, after an answer that was lost, are the same notes.
  const more = lines.filter((x) => !l.notes.some((n) => n.key === x.key)).length, have = l.notes.filter((n) => n.by === me).length;
  if (have + more > NOTES_MAX) throw new NotKept(have ? `You have ${have} here already, and ${NOTES_MAX} are the most for one person. Take some lines out.` : `${NOTES_MAX} lines are the most for one person. Take some out.`);
  // One after the other, so that they stand in the order they were written.
  return lines.map((x, i): CoreOp => ({ op: "set", id: x.key, value: noteValue({ part: x.part, text: x.text, byName: name, asked: t - lines.length + i }) }));
});
/** Other words for a note of one's own. "Me too" was said of the old ones, so a note that has some becomes a new one. */
export const changeNote = (scope: CollabScope, id: string, note: Note, text: string): Promise<void> => keep(scope, async () => {
  const { l } = await openOne(scope, id), is = l.notes.find((n) => n.key === note.key), words = linesOf(text.replace(/\s+/g, " "))[0];
  if (!is || is.by !== scope.self?.id) throw new NotKept("This is not here any more.");
  if (!words) throw new NotKept("Write something, or take it out.");
  if (words === is.text) return [];
  // New words are the person's own, also where an agent wrote the old ones.
  const { via: _agent, ...kept } = is.value as Record<string, unknown>, value = { ...kept, text: words };
  if (!is.too.length) return [{ op: "set", id: is.key, value, ifSeq: is.seq }];
  const key = noteKey(id, is.by, randomWord(10)), took = await writeAsked(scope, [{ op: "set", id: key, value, ifSeq: 0 }, { op: "del", id: is.key, ifSeq: is.seq }]), seq = took.get(0);
  if (took.has(1)) return [];
  // Changed or taken out in another window just now: what is there stays, and not both.
  if (seq) await writeAsked(scope, [{ op: "del", id: key, ifSeq: seq }]);
  throw new NotKept(MOVED);
});
async function takeOut(scope: CollabScope, key: string, seq: number, value: unknown): Promise<{ undo: () => Promise<void> }> {
  await keep(scope, async () => [{ op: "del", id: key, ifSeq: seq }]);
  return { undo: () => keep(scope, async () => [{ op: "set", id: key, value, ifSeq: 0 }]) };
}
export const dropNote = (scope: CollabScope, n: Note): Promise<{ undo: () => Promise<void> }> => takeOut(scope, n.key, n.seq, n.value);

const sending = new Map<string, Promise<string | null>>();
/** Another window of the person may write in the same moment. After this many times something else is wrong. */
const TRIES = 5;
/** Say "Me too" to a note, or take it back. Quick presses end as the last one, and what another window of the person pressed stays. Null when done, else why not. */
export function pressToo(scope: CollabScope, id: string, ref: string): Promise<string | null> {
  const me = scope.self?.id, r = askedRoom.peek();
  if (!me || r?.scope.key !== scope.key) return Promise.resolve(AWAY);
  const key = tooKey(id, me), said = tooRefs(r.entries, id, me), have = pressing.peek().get(id) ?? said;
  setPressing(id, have.includes(ref) ? have.filter((x) => x !== ref) : [...have, ref]);
  const under = sending.get(id);
  if (under) return under;
  let was: readonly string[] = said, now = said, seq = r.entries.get(key)?.seq ?? 0;
  const run = (async () => {
    try {
      for (let tries = 0; tries < TRIES;) {
        const want = pressing.peek().get(id);
        if (!want) return null;
        const to = pressedOn(was, want, now), took = (await writeAsked(scope, [{ op: "set", id: key, value: tooValue(to), ifSeq: seq }])).get(0);
        if (took === undefined) { const all = await fresh(scope); now = tooRefs(all, id, me); seq = all.get(key)?.seq ?? 0; tries++; continue; }
        was = want; now = to; seq = took;
        if (pressing.peek().get(id) === want) return null;
      }
      return MOVED;
    } catch (e) { return whyNotKept(e, scope).message; } finally { sending.delete(id); setPressing(id, null); }
  })();
  sending.set(id, run);
  return run;
}

/** Write over a look back of one's own as it is on the Portal now. */
const change = (scope: CollabScope, id: string, to: (l: LookBack, entries: ReadonlyMap<string, CoreEntry>) => unknown): Promise<void> => keep(scope, async () => {
  const entries = await fresh(scope), l = oneOf(entries, id)?.look;
  if (!l || l.by !== scope.self?.id) throw new NotKept(GONE);
  return [{ op: "set", id: l.key, value: to(l, entries), ifSeq: l.seq }];
});
export const closeLook = (scope: CollabScope, id: string): Promise<void> => change(scope, id, (l) => lookValue({ ...l, closed: Date.now() }));
/** Open again; until the time it had, when that is still to come. */
export const reopenLook = (scope: CollabScope, id: string): Promise<void> => change(scope, id, (l, entries) => {
  if (looksOf(entries.values(), Date.now()).open.length >= LOOKS_MAX) throw new NotKept(FULL);
  // One that ran out its time starts a new one: it would close in the same moment.
  return lookValue({ ...l, closed: undefined, until: l.until && l.until > Date.now() ? l.until : undefined });
});
/** Take a look back of one's own out. What people wrote stays for a while, so that `undo` puts back all of it. */
export async function dropLook(scope: CollabScope, id: string): Promise<{ undo: () => Promise<void> }> {
  let l: LookBack | undefined;
  try { l = oneOf(await fresh(scope), id)?.look; } catch (e) { throw whyNotKept(e, scope); }
  if (!l || l.by !== scope.self?.id) throw new NotKept(GONE);
  return takeOut(scope, l.key, l.seq, l.value);
}

// ------------------------------------------------------------------ next steps, on the Board

/** Make a task of a note, or of nothing but its title, and keep that it came from here. Null when it is made, else why not. `l`: what the person
 *  was looking at. A task that somebody made of the same note since is said once, and kept in `told`: two who press get one task, not two. */
export async function makeNext(scope: CollabScope, l: Looked, note: Note | null, title: string, to: Actor | null, told = new Set<string>()): Promise<string | null> {
  const entries = note && await entriesNow(scope), theirs = entries && oneOf(entries, l.look.id)?.next.find((n) => n.ref === note?.ref && !told.has(n.key) && !l.next.some((x) => x.key === n.key));
  if (theirs) { told.add(theirs.key); return `${theirs.by === scope.self?.id ? "You have" : "A teammate has"} just made a task of this: “${theirs.title}”. Press again to make another one.`; }
  const said = note && note.text !== title ? `\n\n“${note.text}”` : "";
  const made = await makeTask(scope, { title, to, notes: `From the look back at “${l.look.about}”.${said}` });
  if ("why" in made) return made.why;
  const me = scope.self?.id;
  if (!me) return null;
  const op: CoreOp = { op: "set", id: nextKey(l.look.id, me, randomWord(10)), value: nextValue({ task: made.id, title, ...(note ? { ref: note.ref } : {}) }) };
  try { if ((await writeAsked(scope, [op])).size) { void readNext(scope); return null; } } catch { /* said below */ }
  // It is on the board: saying "not made" would make somebody do it twice.
  toast("The task is on the board, but this look back could not note it.", { icon: "warn" });
  return null;
}

/** The tasks of the board, for the place they were read in: null when they could not be read. */
export const nextWork = signal<{ key: string; tasks: ReadonlyMap<string, Task> | null } | null>(null);
export async function readNext(scope: CollabScope): Promise<void> {
  let tasks: ReadonlyMap<string, Task> | null = null;
  try { tasks = workOf(await api.portal<unknown>(scope.account ?? "", "GET", `${placePath(scope)}/board`), null).tasks; } catch { /* said as not known */ }
  nextWork.value = { key: scope.key, tasks: tasks ?? (nextWork.peek()?.key === scope.key ? nextWork.peek()?.tasks ?? null : null) };
}
/** A task moved on the board while the dialog of look backs, or of polls, is open. */
export function nextMoved(ev: MiniEvent): void {
  const scope = (looksSheet.peek() ?? pollsSheet.peek())?.scope, e = ev as unknown as Record<string, unknown>;
  if (scope && ev.type === "portal.event" && e.account === scope.account && typeof e.action === "string" && e.action.startsWith("task.")) void readNext(scope);
}
export type Stands = "done" | "open" | "gone" | "unknown";
export const STANDS: Record<Stands, string> = { done: "Done", open: "Still open", gone: "Not on the board any more", unknown: "On the board" };
export const standsOf = (n: Pick<Next, "task" | "title">, scope: CollabScope): { is: Stands; title: string } => {
  const w = nextWork.value, t = w?.key === scope.key ? w.tasks?.get(n.task) : undefined;
  return { is: w?.key !== scope.key || !w.tasks ? "unknown" : t ? (t.done ? "done" : "open") : "gone", title: t?.title ?? n.title };
};
/** What came of the look back before this one, as far as the board can say. */
export function sinceLast(all: Looks, l: Looked, scope: CollabScope): { l: Looked; done: number; total: number } | null {
  const was = lastTime(all, l), stand = was?.next.map((n) => standsOf(n, scope).is).filter((s) => s === "done" || s === "open") ?? [];
  return was && stand.length ? { l: was, done: stand.filter((s) => s === "done").length, total: stand.length } : null;
}

// ------------------------------------------------------------------ while Home is not in front

/** A teammate started one just now: one quiet line, with the way there. Not while Mini is locked or shown to others. */
function tell(scope: CollabScope, entries: readonly CoreEntry[]): void {
  const held = () => activeTeamScope.peek()?.key !== scope.key || looksSheet.peek() || homesUp.n || lockedNow.peek() || audienceContext.peek().presenting || !mayWrite(scope);
  if (held()) return;
  for (const e of entries) {
    const l = parseLook(e);
    if (!l || l.by === scope.self?.id || l.closed || !justAsked(l)) continue;
    withName(scope, l.by, l.byName, (name) => { if (!held()) toast(`${l.via === RULE_VIA ? "A team rule" : name} asks how it went: ${l.about}`, { icon: "refresh", action: "Write", onAction: () => openLooks(scope, { at: l.id, write: true }), private: true, alsoOnPage: true }); });
  }
}
let wired = false;
export function wireLooks(): void { if (!wired) { wired = true; askedNews.add(tell); closesWithPlace(looksSheet, closeLooks); } }

/** For tests: forget everything this window holds. */
export function resetLooksForTests(): void { pressing.value = new Map(); sending.clear(); drafts.clear(); looksSheet.value = null; nextWork.value = null; seen.again(); }
