// "Add to-dos to Board": what a note's to-do lines (and its decisions, decided.ts) become on Board, and which of them are there already. Pure logic, no
// imports but Notes' own pure modules. A line is read by the rules the rest of Notes uses (who: followup/model.ts, when:
// todos/model.ts). What was sent is remembered per note as the line's words beside the task's id (send.ts keeps it), so a
// line is known again after its date, its capitals or a small word changed, and one that only looks alike is said to.
import { TASK_LINE, scanLines } from "../core";
import { personOf } from "../followup/model";
import { dueOf, noteName, plainWords, withoutDate } from "../todos/model";
import { DECISION_LABEL, decisionLines } from "./decided";
import { saidDay, withoutNear } from "./said";

/** The longest title Board takes. */
export const TITLE_MAX = 200;
/** Lines offered at once. The rest are offered after these. */
export const LINES_MAX = 50;
/** Lines remembered for one note, newest kept. */
export const SENT_MAX = 300;

export interface Person { id: string; name: string; email?: string }
export interface BoardTask { id: string; title: string; column: string; done: boolean; who: string | null }
export type NeedType = "select" | "text" | "number" | "date" | "person";
/** A field this board asks for on every new task. */
export interface Need { id: string; name: string; type: NeedType | null; /** Its value is a list. */ many: boolean; options: { id: string; label: string }[] }

/** Board as one read of it says. `whole`: every task is in `tasks`, so one that is not there is gone. */
export interface BoardNow { personal: boolean; name: string | null; people: Person[]; tasks: BoardTask[]; whole: boolean; needs: Need[] }

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const word = (v: unknown, max: number): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
export const ID = /^[A-Za-z0-9_.:-]{1,80}$/;

/** `teamboard.tasks.list.v1`'s answer, or null when it is not one. A task in the column for finished work is done. */
export function tasksOf(out: unknown, limit: number): { name: string | null; tasks: BoardTask[]; whole: boolean } | null {
  const o = rec(out), board = rec(o?.board);
  if (!board || !Array.isArray(o?.tasks)) return null;
  const columns = list(board.columns).flatMap((c) => { const id = rec(c)?.id; return typeof id === "string" ? [id] : []; });
  const last = typeof board.doneColumn === "string" ? board.doneColumn : columns[columns.length - 1];
  const tasks = o.tasks.flatMap((t): BoardTask[] => {
    const r = rec(t), id = r?.id;
    if (!r || typeof id !== "string" || !ID.test(id)) return [];
    return [{ id, title: word(r.title, TITLE_MAX), column: word(r.column, 60), done: last !== undefined && r.columnId === last, who: word(r.assignee, 80) || null }];
  });
  return { name: word(board.project, 80) || word(board.workspace, 80) || null, tasks, whole: o.tasks.length < limit };
}

export const peopleOf = (out: unknown): Person[] => list(rec(out)?.people).flatMap((p) => {
  const r = rec(p), id = r?.id, name = word(r?.name, 80);
  return typeof id === "string" && ID.test(id) && name ? [{ id, name, ...(typeof r?.email === "string" ? { email: r.email.slice(0, 200) } : {}) }] : [];
});

const NEED: Record<string, NeedType> = { select: "select", multiselect: "select", text: "text", longtext: "text", tags: "text", number: "number", date: "date", person: "person" };
/** The fields a new task must have, from `teamboard.fields.list.v1`. `type` null: one that is filled in on Board itself. */
export const needsOf = (out: unknown): Need[] => list(rec(out)?.fields).flatMap((f) => {
  const r = rec(f), id = r?.id, name = word(r?.name, 60);
  if (r?.required !== true || typeof id !== "string" || !name) return [];
  const options = list(r.options).flatMap((x) => { const o = rec(x), label = word(o?.label, 60); return typeof o?.id === "string" && label ? [{ id: o.id, label }] : []; });
  return [{ id, name, type: (typeof r.type === "string" && NEED[r.type]) || null, many: r.type === "multiselect" || r.type === "tags", options }];
});
/** What the person filled in, as Board takes it. */
export function needValue(need: Need, value: string): unknown {
  const v = need.type === "number" ? Number(value) : need.type === "person" ? `user:${value}` : value.trim();
  return need.many ? [v] : v;
}

// ---------------------------------------------------------------- reading a line

export interface NoteLine { /** 0-based, as the preview and `toggleTaskLine` take it. */ line: number; text: string; done: boolean; /** Something the note says was decided. */ decision?: true }

/** Every checkbox line of the note with words in it, ticked ones too: a ticked line is still the one that was sent. */
export const taskLines = (markdown: string): NoteLine[] => scanLines(markdown).flatMap(({ text, code }, line) => {
  const m = code ? null : text.match(TASK_LINE), words = (m?.[3] ?? "").slice(1).trim();
  return m && words ? [{ line, text: words, done: m[2] !== " " }] : [];
});

const fold = (s: string): string => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
const cut = (s: string): string => (s.length > TITLE_MAX ? s.slice(0, TITLE_MAX).replace(/[\uD800-\uDBFF]$/, "") : s);

/** The people here a name fits: the whole name, else the first name. "Me" is whoever is reading. */
export function peopleCalled(name: string, people: readonly Person[], me: string | null): Person[] {
  const n = fold(name);
  if (n === "me" || n === "myself") return people.filter((p) => p.id === me);
  const whole = people.filter((p) => fold(p.name) === n || (!!p.email && (fold(p.email) === n || fold(p.email).split("@")[0] === n)));
  return whole.length ? whole : people.filter((p) => fold(p.name).split(" ")[0] === n);
}

export interface Read {
  /** The title with the name left in it, and without. The same when the line names no one. */
  named: string; bare: string;
  who: string | null; due: string | null;
  hint: string | null;
}

/** What a to-do line says. A day in words ("by Friday") is counted from `made`, the day the note was made, and stays in the title; "tomorrow" is taken off it. A name is taken off the title only when it is one person of this board; anything unsure stays. */
export function readLine(text: string, c: { people: readonly Person[]; me: string | null; personal: boolean; today: string; made?: string | undefined }): Read {
  const written = dueOf(text, c.today), due = written ?? saidDay(text, c.made ?? c.today, c.today);
  const titled = (s: string) => { const w = plainWords(s); return cut(written ? withoutDate(w, written, c.today) : due ? withoutNear(w) : w); };
  const said = personOf(text), named = titled(text), bare = said.person ? titled(said.text) : named;
  if (!said.person) return { named, bare, who: null, due, hint: null };
  const found = peopleCalled(said.person, c.people, c.me), [one] = found;
  if (one && found.length === 1) return { named, bare, who: one.id, due, hint: null };
  // A personal board has one person: the sheet says it once for every line instead.
  const hint = c.personal ? null : found.length ? `More than one person here is called “${said.person}”. Choose who it is for.` : `Nobody here is called “${said.person}”, so the name stays in the title.`;
  return { named, bare, who: null, due, hint };
}

/** A decision keeps all its words: a name or a day in it is part of what was decided, not whom it is for or when it is due. */
function asDecided(text: string): Read {
  const title = cut(plainWords(text));
  return { named: title, bare: title, who: null, due: null, hint: null };
}

/** What the title becomes when the person is changed: the name goes with a person, and comes back without one. Words typed since stay. */
export const titleWith = (read: Pick<Read, "named" | "bare">, title: string, had: string | null, who: string | null): string =>
  title === (had ? read.bare : read.named) ? (who ? read.bare : read.named) : title;

// ---------------------------------------------------------------- what was sent before

/**
 * One line that was sent. `id` null: it was asked for and Board never said that it was made. `before`: the tasks that had its
 * title already then, so that none of them is taken for it. `decision`: it was sent as one, and a to-do of the same words is another line.
 */
export interface Sent { key: string; board: string; words: string; title: string; id: string | null; at: number; before?: string[]; decision?: true }

export function sentOf(raw: unknown): Sent[] {
  const seen = new Set<string>();
  return list(rec(raw)?.lines).flatMap((v): Sent[] => {
    const r = rec(v);
    if (!r || typeof r.key !== "string" || !r.key || seen.has(r.key) || typeof r.board !== "string" || typeof r.words !== "string" || typeof r.title !== "string") return [];
    seen.add(r.key);
    const before = list(r.before).filter((x): x is string => typeof x === "string");
    return [{ key: r.key, board: r.board, words: r.words, title: r.title, id: typeof r.id === "string" && ID.test(r.id) ? r.id : null, at: typeof r.at === "number" ? r.at : 0, ...(before.length ? { before } : {}), ...(r.decision === true ? { decision: true as const } : {}) }];
  });
}

const SMALL = new Set(["a", "an", "the", "to", "of", "for", "and", "please"]);
const bits = (s: string): string[] => { const all = fold(s).match(/[\p{L}\p{N}]+/gu) ?? []; const some = all.filter((w) => !SMALL.has(w)); return some.length ? some : all; };
/** A title down to the words that carry it: no capitals, marks or small words. */
export const coreOf = (title: string): string => bits(title).join(" ");

interface Shape { words: string; core: string; bits: Set<string>; person: string }
function shape(text: string, today: string, decision = false): Shape {
  // The day and the names in a decision are part of what was decided: with another day it is another decision.
  if (decision) { const title = plainWords(text); return { words: text, core: coreOf(title), bits: new Set(bits(title)), person: "" }; }
  const said = personOf(text), due = dueOf(text, today), plain = plainWords(said.text);
  const title = due ? withoutDate(plain, due, today) : withoutNear(plain);
  return { words: text, core: coreOf(title), bits: new Set(bits(title)), person: fold(said.person ?? "") };
}
const sameLine = (a: Shape, b: Shape) => a.core !== "" && a.core === b.core && (!a.person || !b.person || a.person === b.person);
/** How much of their words two lines share, 0 to 1. */
function alike(a: Shape, b: Shape): number {
  let both = 0;
  for (const w of a.bits) if (b.bits.has(w)) both++;
  return a.bits.size + b.bits.size ? (2 * both) / (a.bits.size + b.bits.size) : 0;
}
const NEAR = 0.6;

/** `sure`: the same words but for the date, capitals and small words. Not sure: most of the words are the same. */
/**
 * The note's open to-dos whose task on Board is finished. `sent` knows the lines its own sheet sent; a task that was made of the
 * note any other way ("Send to…") is known by its title, as if it had been sent with those words.
 */
export function finishedLines(markdown: string, tasks: readonly { id: string; title: string; done: boolean }[], sent: readonly Sent[], today: string): NoteLine[] {
  if (!tasks.some((t) => t.done)) return [];
  const on = tasksOnLines(markdown, tasks, sent, today);
  return taskLines(markdown).filter((l) => !l.done && on.get(l.line)?.done);
}

/** The task each to-do line certainly is, ticked lines too, by line. A line that only looks like a task has none. */
export function tasksOnLines<T extends { id: string; title: string }>(markdown: string, tasks: readonly T[], sent: readonly Sent[], today: string): Map<number, T> {
  const byId = new Map(tasks.map((t) => [t.id, t])), known = new Set(sent.map((s) => s.id)), out = new Map<number, T>();
  if (!tasks.length) return out;
  // A decision has no box, so what was sent as one is no to-do here.
  const all = [...sent.filter((s) => !s.decision), ...tasks.flatMap((t): Sent[] => (known.has(t.id) ? [] : [{ key: t.id, board: "", words: t.title, title: t.title, id: t.id, at: 0 }]))];
  for (const [line, m] of matchSent(taskLines(markdown), all, today)) { const t = m.sure && m.sent.id ? byId.get(m.sent.id) : undefined; if (t) out.set(line, t); }
  return out;
}

export interface Match { sent: Sent; sure: boolean }

/** Which remembered line each line of the note is, each used once: its own words first, then the same words, then the closest. */
export function matchSent(lines: readonly NoteLine[], sent: readonly Sent[], today: string, decision = false): Map<number, Match> {
  const out = new Map<number, Match>();
  const free = new Map(sent.map((s) => [s, shape(s.words, today, decision)]));
  const open = new Map(lines.map((l) => [l.line, shape(l.text, today, decision)]));
  const take = (line: number, s: Sent, sure: boolean) => { out.set(line, { sent: s, sure }); free.delete(s); open.delete(line); };
  for (const [test, sure] of [[(a: Shape, b: Shape) => a.words === b.words, true], [sameLine, true]] as const) {
    for (const [line, a] of [...open]) for (const [s, b] of free) if (test(a, b)) { take(line, s, sure); break; }
  }
  const pairs = [...open].flatMap(([line, a]) => [...free].map(([s, b]) => ({ line, s, score: alike(a, b) }))).filter((p) => p.score >= NEAR).sort((a, b) => b.score - a.score);
  for (const p of pairs) if (open.has(p.line) && free.has(p.s)) take(p.line, p.s, false);
  return out;
}

/** The remembered line that is certainly this one. */
export const surelySent = (text: string, all: readonly Sent[], today: string, decision = false): Sent | undefined => {
  const a = shape(text, today, decision), sent = all.filter((s) => !!s.decision === decision);
  return sent.find((s) => s.words === text) ?? sent.find((s) => sameLine(a, shape(s.words, today, decision)));
};

/** The task a call that was never answered made after all: one with that title that was not there before and that no other line is known by. */
export const arrived = (s: Pick<Sent, "title" | "before">, tasks: readonly BoardTask[], taken: ReadonlySet<string>): BoardTask | undefined =>
  tasks.find((t) => t.title === s.title && !taken.has(t.id) && !s.before?.includes(t.id));

// ---------------------------------------------------------------- the sheet's rows

export interface Row {
  line: number;
  /** The words after the box, as written. */
  text: string;
  decision: boolean;
  /** `add`: offered. `there`: on Board already. */
  is: "add" | "there";
  on: boolean;
  title: string; who: string | null; due: string | null;
  read: Read;
  hint: string | null;
  /** The task it is, or the one it looks like. */
  task: BoardTask | null;
  /** The remembered line it certainly is. */
  sent: Sent | null;
}

export interface Rows { rows: Row[]; /** Offered lines past the first {@link LINES_MAX}. */ more: number; /** A personal board, and some line names a person. */ namesStay: boolean }

const quoted = (s: string) => `“${s.length > 60 ? `${s.slice(0, 59).trimEnd()}…` : s}”`;

/** The open to-dos of the note as rows, in the order written, then its decisions, which are offered but not ticked. */
export function rowsOf(markdown: string, board: BoardNow, sent: readonly Sent[], c: { me: string | null; today: string; /** The day the note was made. */ made?: string | undefined }): Rows {
  const lines = taskLines(markdown), decided: NoteLine[] = decisionLines(markdown);
  const matched = new Map([...matchSent(lines, sent.filter((s) => !s.decision), c.today), ...matchSent(decided, sent.filter((s) => s.decision), c.today, true)]);
  const byId = new Map(board.tasks.map((t) => [t.id, t])), known = new Set(sent.map((s) => s.id));
  const twins = new Map<string, BoardTask>();
  // An open task is the better one to point at when a finished one has the same title.
  for (const t of board.tasks) { const k = coreOf(t.title), was = twins.get(k); if (k && !known.has(t.id) && (!was || (was.done && !t.done))) twins.set(k, t); }
  const rows: Row[] = [];
  let more = 0, namesStay = false;
  for (const l of [...lines, ...decided]) {
    if (l.done) continue;
    const decision = !!l.decision, read = decision ? asDecided(l.text) : readLine(l.text, { ...c, people: board.people, personal: board.personal });
    const m = matched.get(l.line), task = m?.sent.id ? byId.get(m.sent.id) ?? null : null;
    const row: Row = { line: l.line, text: l.text, decision, is: "add", on: !decision, title: read.who ? read.bare : read.named, who: read.who, due: read.due, read, hint: read.hint, task, sent: m?.sure ? m.sent : null };
    if (m?.sure && m.sent.id && (task || !board.whole)) { rows.push({ ...row, is: "there", on: false, title: task?.title || m.sent.title, hint: null }); continue; }
    if (!decision && rows.filter((r) => r.is === "add").length >= LINES_MAX) { more++; continue; }
    if (board.personal && !read.who && read.named !== read.bare) namesStay = true;
    const off = (hint: string, t: BoardTask | null) => rows.push({ ...row, on: false, hint, task: t });
    if (m?.sure && m.sent.id) { off("This was on Board and is not there any more.", null); continue; }
    if (m && !m.sent.id) { off(m.sure ? "Board never said whether this was added, and it is not there now." : `Looks like ${quoted(m.sent.title)}, which was sent before.`, null); continue; }
    if (task) { off(`Looks like ${quoted(task.title)}, which is ${task.done ? "finished" : "already"} on Board.`, task); continue; }
    const twin = twins.get(coreOf(read.bare)) ?? twins.get(coreOf(read.named));
    if (twin) { off(twin.done ? "A finished task on Board has this title." : "A task on Board already has this title.", twin); continue; }
    rows.push(row);
  }
  return { rows, more, namesStay };
}

/**
 * What Board is given for one line: the title, the person, the day, and which note it is from. Nothing else of the note.
 * A decision is given Board's own mark for one, and `decided` (decided.ts `decidedWords`) in place of the note it is from.
 */
export function taskInput(row: Pick<Row, "title" | "who" | "due"> & { decision?: boolean }, from: string | null, fields: Record<string, unknown>, decided: string | null = null): Record<string, unknown> {
  const notes = row.decision ? decided : from && `From ${from}`;
  return {
    title: cut(row.title.replace(/\s+/g, " ").trim()),
    ...(row.who ? { assignee: `user:${row.who}` } : {}),
    ...(row.due ? { due: row.due } : {}),
    ...(notes ? { notes } : {}),
    ...(row.decision ? { labels: [DECISION_LABEL] } : {}),
    ...(Object.keys(fields).length ? { fields } : {}),
  };
}

/** The note's title for "From <note>". None when the note has no title of its own (its first line is one of its to-dos). */
export function fromNote(markdown: string): string | null {
  const first = taskLines(markdown)[0], title = noteName(markdown);
  const top = scanLines(markdown).findIndex((l) => l.text.trim() !== "");
  return title === "Untitled" || first?.line === top ? null : plainWords(title);
}

export const tasksWord = (n: number): string => `${n} ${n === 1 ? "task" : "tasks"}`;
