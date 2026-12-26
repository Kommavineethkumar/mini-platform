// "Ask how it's going": a question to the person who has a task and one of three answers, both ordinary comments on the task.
// They read as plain sentences in mail, on a phone and in an older Mini, and naming a person is what tells them. This file
// writes the few lines and reads them back. Pure, except for `askOnce` and
// `answerOnce`, which are handed the board's reads and writes.
//
// What a comment says never writes anything. Only who wrote it is trusted: an answer counts from the person who has the task,
// a question only for the person who has it. The answer carries the task's status, so that it goes when the task moves on.
// "I'm stuck" stays when the card moves, with everybody who said "I can help": when it ends is stuckOf's word (@mini/briefs/handover).
import { MONTHS, sayDate } from "@mini/sdk/days";
import { assignedUserId, explain } from "./core";
import type { Column, Comment, Person, Task } from "./core";
import type { BoardApi } from "./portal";
import { stillStuck, stuckOf } from "@mini/briefs/handover";
import { reviewColumnOf } from "./reviewAsk";
import { tellOnce, type TellApi } from "./tellOnce";

export type Say = "ok" | "slow" | "stuck";
export const SAYS: readonly Say[] = ["ok", "slow", "stuck"];
export const SAY_WORDS: Record<Say, string> = { ok: "On track", slow: "Slower than planned", stuck: "I'm stuck" };
/** As others read it on the card, where "I'm" would be the reader. */
export const SAY_LINE: Record<Say, string> = { ok: "On track", slow: "Slower than planned", stuck: "Stuck" };
export const SAY_ICON: Record<Say, string> = { ok: "check", slow: "clock", stuck: "warn" };

const DAY = 86_400_000;
/** A question nobody answered can be asked again after this long. */
export const AGAIN_MS = DAY;
/** An answer is shown, and a question waits for one, for this long. */
export const SHOWN_MS = 7 * DAY;
/** The words that may go with an answer. */
export const WORDS_MAX = 500;
/** The same words again this soon are the same press. */
const REPEAT_MS = 10 * 60_000;
/** Questions kept for one task: more would only be older ones. */
const ASKS_MAX = 10;

const line = (text: string): string => text.replace(/\s+/g, " ").trim();
/** A column's name in a comment. An @ in it must tell nobody: a word joiner, which nobody sees, keeps it from being a mention. */
const placeOf = (name: string): string => line(name).replace(/@/g, "@\u2060");
const mention = (id: string): string => `@{${id}}`;

const QUESTION = "How is this going?", STATUS = "Status: ", DUE = "New due date: ";
const ASK = /^@\{(?:user:)?([^{}:\s]+)\} How is this going\?$/;
const ANSWER = /^(?:@\{[^{}\s]+\} )*(On track|Slower than planned|I'm stuck)(?:\.|: (.+))$/;

export const askBody = (holder: string): string => `${mention(holder)} ${QUESTION}`;
export function answerBody(a: { to: readonly string[]; say: Say; words?: string; due?: string; place: string }): string {
  const words = line(a.words ?? "");
  return [`${[...a.to.map(mention), SAY_WORDS[a.say]].join(" ")}${words ? `: ${words}` : "."}`, a.due && DUE + dueWords(a.due), STATUS + placeOf(a.place)].filter(Boolean).join("\n");
}
/** "4 March 2026", or "March 4, 2026" where the person who writes it says it so. The month is a word, so nobody reads it as another day. */
export function dueWords(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return y && m && d ? sayDate(d, MONTHS[m - 1] ?? "", y) : day;
}

export interface Ask { by: string; to: string; at: number }
export interface Answer { by: string; say: Say; at: number; /** The task's status then, as the comment has it. */ place: string; words?: string; /** Who offered to help, while they are stuck. */ help?: string[] }
/** What a task's comments say: the questions still open, and the newest answer. */
export interface Said { open: Ask[]; last?: Answer }
export const NOTHING_SAID: Said = { open: [] };

function answerOf(c: Comment): Answer | undefined {
  const [first = "", ...more] = c.body.trim().split("\n");
  const m = ANSWER.exec(first), at = more.pop();
  if (!m || !at?.startsWith(STATUS) || more.some((l) => !l.startsWith(DUE))) return undefined;
  const say = SAYS.find((s) => SAY_WORDS[s] === m[1]);
  return say && { by: c.author.id, say, at: c.createdAt, place: at.slice(STATUS.length).trim(), ...(m[2] ? { words: m[2] } : {}) };
}

/** Reads the comments of a task, oldest first as the board gives them. What a bot wrote for somebody is neither question nor answer. */
export function saidOf(comments: readonly Comment[]): Said {
  let open: (Ask & { id: string })[] = [], last: Answer | undefined;
  for (const c of comments) {
    if (c.from || typeof c.body !== "string" || !c.author?.id) continue;
    const me = c.author.id, answer = answerOf(c);
    if (answer) last = answer;
    // Answered with one of the three, or in their own words: a reply to the question, or a comment that names who asked.
    open = open.filter((a) => a.to !== me || !(answer || c.thread?.parentId === a.id || c.body.includes(mention(a.by)) || c.body.includes(mention(`user:${a.by}`))));
    const to = ASK.exec(c.body.trim())?.[1];
    if (to && to !== me) open.push({ id: c.id, by: me, to, at: c.createdAt });
  }
  if (last?.say === "stuck") {
    const stuck = stuckOf(comments, last.by);
    last = stuck && { ...last, ...(stuck.helpers.length ? { help: stuck.helpers.map((h) => h.id) } : {}) };
  }
  return { open: open.slice(-ASKS_MAX).map(({ by, to, at }) => ({ by, to, at })), ...(last ? { last } : {}) };
}

export interface BoardFacts { people: readonly Person[]; columns: readonly Column[]; doneColumn: string | undefined; meId: string }
export interface Going {
  holder: Person;
  mine: boolean;
  /** Questions that wait for an answer, oldest first. */
  asks: Ask[];
  /** The one that keeps others from asking: the reader's own if there is one. */
  asked?: Ask;
  answer?: Answer;
}

const age = (at: number, now: number): number => Math.max(0, now - at);
/** Null where nobody can be asked: a task that is done, that nobody has, or that a bot or somebody who left has. */
export function goingOf(task: Pick<Task, "assignee" | "assigneeLabel" | "column">, said: Said, f: BoardFacts, now: number): Going | null {
  const id = assignedUserId(task), holder = id ? f.people.find((p) => p.id === id) : undefined;
  if (!holder || !f.meId || task.column === f.doneColumn) return null;
  const asks = said.open.filter((a) => a.to === holder.id && age(a.at, now) < SHOWN_MS);
  const recent = asks.filter((a) => age(a.at, now) < AGAIN_MS);
  const asked = recent.find((a) => a.by === f.meId) ?? recent[0];
  const place = f.columns.find((c) => c.id === task.column)?.name;
  const holds = (a: Answer) => a.say === "stuck" ? stillStuck(a, { place, inReview: task.column === reviewColumnOf({ columns: [...f.columns] }, f.doneColumn) }, now)
    : age(a.at, now) < SHOWN_MS && place !== undefined && a.place === placeOf(place);
  const last = said.last, answer = last && last.by === holder.id && holds(last) ? last : undefined;
  return { holder, mine: holder.id === f.meId, asks, ...(asked ? { asked } : {}), ...(answer ? { answer } : {}) };
}

export const nameIn = (people: readonly Person[], id: string): string => people.find((p) => p.id === id)?.name ?? "A teammate";
/** Who hears it when the holder says how it goes without being asked: whoever gave them the task, while they are on this board. */
export function giverOf(task: Pick<Task, "assignedBy">, f: Pick<BoardFacts, "people" | "meId">): Person | undefined {
  const id = task.assignedBy ? assignedUserId({ assignee: task.assignedBy, assigneeLabel: null }) : null;
  return id && id !== f.meId ? f.people.find((p) => p.id === id) : undefined;
}
/** The people who asked, each once. */
export const askers = (asks: readonly Ask[]): string[] => [...new Set(asks.map((a) => a.by))];
/** "Asked, 2 h ago", or "Ben asked 2 h ago". */
export const askedWords = (a: Ask, f: Pick<BoardFacts, "people" | "meId">, when: string): string => a.by === f.meId ? `Asked, ${when}` : `${nameIn(f.people, a.by)} asked ${when}`;
/** "On track, Ben, today". */
export function answerWords(a: Answer, f: Pick<BoardFacts, "people" | "meId">, now: number): string {
  const day = (t: number) => { const d = new Date(t); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY; };
  const n = Math.max(0, day(now) - day(a.at));
  return `${SAY_LINE[a.say]}, ${a.by === f.meId ? "you" : nameIn(f.people, a.by)}, ${n === 0 ? "today" : n === 1 ? "yesterday" : `${n} days ago`}`;
}

// ---------------------------------------------------------------- asking and answering, on a person's press

export type Sent = { ok: true; /** The task's comments, with what was sent. */ rows: Comment[]; /** False when it was not needed. */ sent: boolean } | { ok: false; error: string };

/** One comment, sent once (tellOnce.ts), and the comment itself. */
async function tell(api: TellApi, taskId: string, meId: string, body: string, rows: readonly Comment[]): Promise<Sent> {
  let there: Comment | undefined;
  const since = Date.now(), mine = (c: Comment | undefined) => !!c && !c.from && c.author?.id === meId && c.body === body;
  const told = await tellOnce({
    addComment: async (...a: Parameters<TellApi["addComment"]>) => { const c = await api.addComment(...a); if (mine(c)) there = c; return c; },
    comments: async (id: string) => { const all = await api.comments(id); there = all.filter(mine).at(-1) ?? there; return all; },
  } as TellApi, { taskId, body, meId, since, check: false });
  if (!told.ok || !there) return { ok: false, error: told.ok ? "The portal did not confirm this. Look at the comments before you try again." : told.error };
  return { ok: true, rows: [...rows, there], sent: true };
}

/**
 * Asks the person who has the task, unless the comments as they are now already hold a question from the last day. That read
 * is also what keeps a question whose confirmation was lost from going out twice.
 */
export async function askOnce(api: TellApi, a: { taskId: string; to: string; meId: string }): Promise<Sent> {
  let rows: Comment[];
  try { rows = await api.comments(a.taskId); } catch (e) { return { ok: false, error: explain(e) }; }
  if (saidOf(rows).open.some((x) => x.to === a.to && age(x.at, Date.now()) < AGAIN_MS)) return { ok: true, rows, sent: false };
  return tell(api, a.taskId, a.meId, askBody(a.to), rows);
}

export interface Reply {
  task: Task; meId: string; say: Say; words: string; place: string;
  /** People still on the board: only they can be named. */
  known: ReadonlySet<string>;
  /** A new due date, the one it replaces as this person last saw it, and the one from before they answered. */
  due?: { to: string; seen: string | null; first: string | null } | undefined;
  /** Nobody asked: who is told then, as the person read it before they pressed. */
  unasked?: readonly string[] | undefined;
}
/** `date` is set once the new date is on the task, also when the words then did not go out. `moved`: a teammate set another one first. */
export type Replied = Sent & { date?: Task; moved?: { due: string | null } };

/**
 * Tells everybody who asked, in one comment. A new date goes first: were it refused after the words were out, they would say
 * something that is not so. When a teammate changed the date meanwhile nothing is saved and nothing is sent.
 */
export async function answerOnce(api: TellApi & Pick<BoardApi, "updateTask">, r: Reply): Promise<Replied> {
  let rows: Comment[];
  try { rows = await api.comments(r.task.id); } catch (e) { return { ok: false, error: explain(e) }; }
  const asks = askers(saidOf(rows).open.filter((a) => a.to === r.meId && age(a.at, Date.now()) < SHOWN_MS));
  if (!r.unasked && !asks.length) return { ok: true, rows, sent: false };
  if (r.unasked && asks.length) return { ok: false, error: "Somebody asked how this is going a moment ago, so nothing was sent. Press again to tell them." };
  const here = r.unasked ?? asks.filter((id) => r.known.has(id)), wanted = r.due?.to && r.due.to !== r.due.seen ? r.due : undefined;
  let date: Task | undefined;
  if (wanted) {
    try { date = await api.updateTask(r.task.id, { due: wanted.to, base: { ...r.task, due: wanted.seen } }); }
    catch (e) {
      const d = (e as { detail?: { reason?: string; field?: string; current?: unknown } } | null)?.detail;
      if (d?.reason !== "field_conflict" || d.field !== "due") return { ok: false, error: `The new date was not saved, so nothing was sent. ${explain(e)}` };
      const now = typeof d.current === "string" ? d.current : null;
      return { ok: false, moved: { due: now }, error: `Somebody ${now ? `changed the due date to ${dueWords(now)}` : "took the due date away"} a moment ago, so yours was not saved and nothing was sent. Answer again to use your date.` };
    }
    if (date?.id !== r.task.id || date.due !== wanted.to) return { ok: false, error: "The portal did not confirm the new date, so nothing was sent. Try again." };
  }
  const body = answerBody({ to: here.length ? here : asks, say: r.say, words: r.words, place: r.place, ...(r.due?.to && r.due.to !== r.due.first ? { due: r.due.to } : {}) });
  // Said without being asked there is no question left to say that an earlier press, whose answer was lost, had arrived.
  const before = r.unasked && rows.filter((c) => !c.from && c.author?.id === r.meId).at(-1);
  if (before && before.body === body && age(before.createdAt, Date.now()) < REPEAT_MS) return { ok: true, rows, sent: false, ...(date ? { date } : {}) };
  const told = await tell(api, r.task.id, r.meId, body, rows);
  if (told.ok) return { ...told, ...(date ? { date } : {}) };
  return { ok: false, error: date ? `The new date is saved, but your answer was not sent. ${told.error}` : told.error, ...(date ? { date } : {}) };
}

// ---------------------------------------------------------------- what was read, kept on this device

/** How many comments of a task were read, and what they said. */
export interface Row { n: number; said: Said }
export type Rows = Record<string, Row>;
const isAsk = (a: unknown): a is Ask => { const x = a as Ask | null; return !!x && typeof x.by === "string" && typeof x.to === "string" && Number.isFinite(x.at); };
const isAnswer = (a: unknown): a is Answer => { const x = a as Answer | null; return !!x && typeof x.by === "string" && SAYS.includes(x.say) && Number.isFinite(x.at) && typeof x.place === "string" && (x.help === undefined || (Array.isArray(x.help) && x.help.every((h) => typeof h === "string"))); };

/** What was stored. A row that is not what this file writes is left out, and that task is read again. */
export function parseRows(raw: unknown): Rows {
  const { v, rows } = (raw ?? {}) as { v?: unknown; rows?: unknown };
  if (v !== 1 || !rows || typeof rows !== "object") return {};
  return Object.fromEntries(Object.entries(rows as Record<string, Partial<Row> | null>).flatMap(([id, r]): [string, Row][] => {
    const said = r?.said;
    return Number.isSafeInteger(r?.n) && said && Array.isArray(said.open) && said.open.every(isAsk) && (said.last === undefined || isAnswer(said.last)) ? [[id, { n: r?.n as number, said }]] : [];
  }));
}
/** What to store: the tasks still on the board, and nobody's words. */
export const packRows = (rows: ReadonlyMap<string, Row>, ids: ReadonlySet<string>): { v: 1; rows: Rows } => ({
  v: 1, rows: Object.fromEntries([...rows].filter(([id]) => ids.has(id)).map(([id, { n, said: { open, last } }]) => [id, { n, said: { open, ...(last ? { last: { by: last.by, say: last.say, at: last.at, place: last.place, ...(last.help ? { help: last.help } : {}) } } : {}) } }])),
});
