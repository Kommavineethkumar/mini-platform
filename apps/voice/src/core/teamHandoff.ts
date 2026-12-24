// A handoff shared with a workspace, as plain data: what one room entry holds, the limits it stays inside, and how the entries
// of a room (handoffs, answers, who took a task, what is settled) are read back into handoffs. Pure: no room, no storage, no DOM.
//
// Everything read back was written by someone else. An entry counts only when the portal says it was written by the person its key
// names, so nobody can put words in a teammate's mouth; its text is cut to size and cleaned of anything that is not text to read.

export interface HandoffContent {
  title: string;
  summary: string[];
  questions: { id: string; text: string }[];
  tasks: { id: string; text: string; /** Who it was meant for, as a name. */ for?: string; /** That person's id at the portal, when they were picked from the people there. */ forId?: string }[];
  /** Only when the person switched the transcript on. */
  transcript?: string;
}

export interface Answer { key: string; by: string; mine: boolean; text: string; at: number; waiting: boolean }
export interface HandoffQuestion { id: string; text: string; answers: Answer[]; open: boolean }
export interface HandoffTask {
  id: string; text: string; for?: string; forId?: string;
  /** It was meant for me. */
  forMe: boolean;
  /** Who has it. `doneAt` is there once they said that it is done, and is when they did. */
  taken: { by: string; mine: boolean; waiting: boolean; doneAt?: number; /** They put it on the team's Board, and who does it is settled there. */ onBoard?: OnBoard } | null;
}
export interface OnBoard {
  /** The task there, or "" while it is being made. */
  id: string;
  /** Nobody finished making it, so somebody can go on with it. */
  stuck?: true;
  /** What the Board said when it was read last; neither is there while that is not known. */
  done?: true; gone?: true;
}
export interface TeamHandoff {
  key: string; by: string; mine: boolean; at: number; title: string; summary: string[]; questions: HandoffQuestion[]; tasks: HandoffTask[]; transcript?: string;
  /** Kept on this device until there is a connection. */
  waiting: boolean;
  /** How many questions still wait for an answer. */
  open: number;
  /** How many tasks nobody has said are done. */
  left: number;
  /** It asked for something, and nothing of it is open any more. One that only tells something is never "finished". */
  finished: boolean;
}

/** What a room hands over for one entry (`CollabEntry`). `by` is the portal's word on who wrote it. */
export interface RoomEntry { id: string; value: unknown; by: string; seq: number; at: number; pending?: true }

// ------------------------------------------------------------------ limits

export const TITLE_MOST = 200;
export const LINE_MOST = 2000;
export const LINES_MOST = 60;
export const TRANSCRIPT_MOST = 24_000;
export const ANSWER_MOST = 500;
const NAME_MOST = 80;
/** The most one handoff may take in the room, in bytes. */
export const ENTRY_MOST = 32 * 1024;
/** How many of one person's handoffs stay. Sharing one more lets that person's oldest go. */
export const KEEP_MOST = 20;

export const byteLength = (v: unknown): number => new TextEncoder().encode(JSON.stringify(v)).length;

// ------------------------------------------------------------------ text

/** Line breaks and control characters become spaces; marks that reorder or hide text go. */
const BREAKS = /[\p{Cc}\p{Zl}\p{Zp}\s]+/gu;
const HIDDEN = /\u034F|[\u00AD\u061C\u115F\u1160\u180E\u200B\u200E\u200F\u202A-\u202E\u2060-\u206F\u2800\u3164\uFEFF\uFFA0\uFFF9-\uFFFB\u{E0000}-\u{E0FFF}]/gu;
/** Joiners belong between two letters (many Indian scripts) or two parts of an emoji, and nowhere else. */
const JOINERS = /(?<![\p{L}\p{M}\p{Extended_Pictographic}\p{Emoji_Modifier}])[\u200C\u200D]+|[\u200C\u200D]+(?![\p{L}\p{M}\p{Extended_Pictographic}])/gu;

/** One line of readable text, at most `most` characters long. Anything that is not text is "". */
export function plain(v: unknown, most: number): string {
  if (typeof v !== "string") return "";
  // Cut first, generously: a hostile value must not cost more to clean than a long honest one.
  const s = v.slice(0, most * 4).replace(HIDDEN, "").replace(JOINERS, "").replace(BREAKS, " ").trim();
  return s.length > most ? s.slice(0, most).replace(/[\uD800-\uDBFF]$/, "").trimEnd() : s;
}

// ------------------------------------------------------------------ keys

// h~<author>~<handoff>                       the handoff
// a~<author>~<handoff>~<question>~<writer>   one person's answer to a question
// m~<author>~<handoff>~<question>            the author's word that a question is settled, or open again
// c~<author>~<handoff>~<task>                who took a task, and `done: true` once they finished it. In the same entry, so that only
//                                            who has it can say so and letting go takes it back; an older Voice reads it as taken.
//                                            `board` instead: it went to the team's Board, as the task of that id, "" while it is made.
//                                            One entry for both, so a task somebody took and a task on the Board cannot be two people's.
const PERSON = /^[^~]{1,96}$/;
const PART = /^[A-Za-z0-9_-]{1,40}$/;
export const isPerson = (id: string) => PERSON.test(id);
/** The id of whoever something is for, as an entry holds it, or "". */
export const idIn = (v: unknown): string => (typeof v === "string" && isPerson(v) ? v : "");

export const handoffKey = (author: string, id: string) => `h~${author}~${id}`;
const under = (handoff: string) => handoff.slice(2);
export const answerKey = (handoff: string, question: string, me: string) => `a~${under(handoff)}~${question}~${me}`;
export const markKey = (handoff: string, question: string) => `m~${under(handoff)}~${question}`;
export const takeKey = (handoff: string, task: string) => `c~${under(handoff)}~${task}`;

type Key = { kind: "h" | "a" | "m" | "c"; handoff: string; author: string; part: string; writer: string };
export function parseKey(key: string): Key | null {
  const [kind, author = "", id = "", part = "", writer = "", ...rest] = key.split("~");
  if (rest.length || !PERSON.test(author) || !PART.test(id)) return null;
  const handoff = handoffKey(author, id);
  const n = key.split("~").length;
  if (kind === "h") return n === 3 ? { kind, handoff, author, part, writer: author } : null;
  if (!PART.test(part)) return null;
  if (kind === "a") return n === 5 && PERSON.test(writer) ? { kind, handoff, author, part, writer } : null;
  if (kind === "m") return n === 4 ? { kind, handoff, author, part, writer: author } : null;
  // Whoever wrote it is who took it, so no name is in the key.
  return kind === "c" && n === 4 ? { kind, handoff, author, part, writer: "" } : null;
}

// ------------------------------------------------------------------ values

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v.slice(0, LINES_MOST) : []);

function lines(v: unknown): { id: string; text: string; raw: Record<string, unknown> }[] {
  const seen = new Set<string>();
  return list(v).flatMap((x) => {
    if (!isRec(x) || typeof x.id !== "string" || !PART.test(x.id) || seen.has(x.id)) return [];
    const text = plain(x.text, LINE_MOST);
    if (!text) return [];
    seen.add(x.id);
    return [{ id: x.id, text, raw: x }];
  });
}

type Content = HandoffContent & { by: string };
/** What each entry was read as: a room hands over the same value until somebody writes it again, and cleaning a long one takes time. */
const readAs = new WeakMap<object, Content | null>();
/** A handoff's own entry, cleaned and cut to size; null when it is not one. */
export function readContent(v: unknown): Content | null {
  if (!isRec(v) || v.v !== 1) return null;
  let c = readAs.get(v);
  if (c === undefined) { c = cleaned(v); readAs.set(v, c); }
  return c;
}
function cleaned(v: Record<string, unknown>): Content | null {
  const title = plain(v.title, TITLE_MOST);
  const summary = list(v.summary).map((x) => plain(x, LINE_MOST)).filter(Boolean);
  const questions = lines(v.questions).map(({ id, text }) => ({ id, text }));
  const tasks = lines(v.tasks).map(({ id, text, raw }) => { const who = plain(raw.for, NAME_MOST), forId = who && idIn(raw.forId); return { id, text, ...(who ? { for: who } : {}), ...(forId ? { forId } : {}) }; });
  const transcript = plain(v.transcript, TRANSCRIPT_MOST);
  if (!title) return null;
  return { by: plain(v.by, NAME_MOST), title, summary, questions, tasks, ...(transcript ? { transcript } : {}) };
}

const BOARD_TASK = /^[A-Za-z0-9_-]{1,80}$/;
/** How long a task stays kept for somebody whose Board never answered (they closed Mini in the middle of it). */
export const MAKING_MS = 120_000;
/** The Board task an entry about a task names, "" while it is being made, or null when it is not about the Board. */
export const boardIn = (v: unknown): string | null => { const b = isRec(v) ? v.board : undefined; return b === "" || (typeof b === "string" && BOARD_TASK.test(b)) ? b : null; };
export const isStuck = (e: Pick<RoomEntry, "value" | "at">, now: number): boolean => boardIn(e.value) === "" && now - e.at >= MAKING_MS;

/** Why a room entry is refused, or null when it is one of ours. Run on what comes in and on what goes out. */
export function entryProblem(id: string, v: unknown): string | null {
  const k = parseKey(id);
  if (!k || !isRec(v) || v.v !== 1) return "not part of a handoff";
  if (k.kind === "h") return readContent(v) ? null : "not a handoff";
  if (k.kind === "a") return plain(v.text, ANSWER_MOST) ? null : "not an answer";
  if (k.kind === "m") return typeof v.settled === "boolean" ? null : "not a mark";
  return null;
}

/** Cut nothing on the way out: what is too long is said, so that what goes is exactly what was shown. */
export function contentProblem(c: HandoffContent): string | null {
  const many = [c.summary, c.questions, c.tasks].some((g) => g.length > LINES_MOST);
  const long = [...c.summary, ...c.questions.map((q) => q.text), ...c.tasks.map((t) => t.text)].some((t) => t.length > LINE_MOST);
  if (many) return `This has more than ${LINES_MOST} lines in one part. Take some out first.`;
  if (long) return "One of the lines is too long to share. Make it shorter first.";
  if ((c.transcript?.length ?? 0) > TRANSCRIPT_MOST || byteLength(c) > ENTRY_MOST - 512) return c.transcript ? "This is too long to share in one go. Leave the transcript out, or take out some lines." : "This is too long to share in one go. Take out some lines first.";
  return null;
}

// ------------------------------------------------------------------ the room, as handoffs

/** The handoffs in a room, newest first, each with its answers and who took what. `now` stands in for the time of what still waits here; `myName` is for tasks that hold only a name. */
export function readHandoffs(entries: readonly RoomEntry[], me: string, now: number, myName = ""): TeamHandoff[] {
  const kept = new Map<string, { e: RoomEntry; content: Content }>();
  const parts: { k: Key; e: RoomEntry }[] = [];
  for (const e of entries) {
    const k = parseKey(e.id);
    // A key says who may write it. Anything else in its place was not written by that person, so it is not shown as theirs.
    if (!k || (k.writer !== "" && k.writer !== e.by) || entryProblem(e.id, e.value)) continue;
    if (k.kind !== "h") { parts.push({ k, e }); continue; }
    const content = readContent(e.value);
    if (content) kept.set(e.id, { e, content });
  }
  const at = (e: RoomEntry) => (e.pending || !(e.at > 0) ? now : e.at);
  const name = (e: RoomEntry, by: unknown) => (e.by === me ? "You" : plain(by, NAME_MOST) || "A teammate");
  const answers = new Map<string, Answer[]>(), lastAnswer = new Map<string, number>(), marks = new Map<string, { settled: boolean; seq: number }>(), taken = new Map<string, HandoffTask["taken"]>();
  for (const { k, e } of parts) {
    const v = e.value as { by?: unknown; text?: unknown; settled?: unknown; done?: unknown };
    const id = `${k.handoff}~${k.part}`;
    if (k.kind === "a") {
      const all = answers.get(id) ?? [];
      all.push({ key: e.id, by: name(e, v.by), mine: e.by === me, text: plain(v.text, ANSWER_MOST), at: at(e), waiting: !!e.pending });
      answers.set(id, all);
      lastAnswer.set(id, Math.max(lastAnswer.get(id) ?? 0, e.seq));
    } else if (k.kind === "m") marks.set(id, { settled: v.settled === true, seq: e.seq });
    else {
      const board = boardIn(v);
      taken.set(id, { by: name(e, v.by), mine: e.by === me, waiting: !!e.pending, ...(board !== null ? { onBoard: { id: board, ...(isStuck(e, now) ? { stuck: true as const } : {}) } } : v.done === true ? { doneAt: at(e) } : {}) });
    }
  }
  return [...kept].map(([key, { e, content }]): TeamHandoff => {
    const questions = content.questions.map((q): HandoffQuestion => {
      const id = `${key}~${q.id}`, mark = marks.get(id), all = (answers.get(id) ?? []).sort((a, b) => a.at - b.at || a.key.localeCompare(b.key));
      // Opened again stays open until someone answers after that.
      const reopened = !!mark && !mark.settled && mark.seq >= (lastAnswer.get(id) ?? 0);
      return { ...q, answers: all, open: !mark?.settled && (all.length === 0 || reopened) };
    });
    const tasks = content.tasks.map((t): HandoffTask => ({ ...t, forMe: isForMe(t.for, t.forId, { id: me, name: myName }), taken: taken.get(`${key}~${t.id}`) ?? null }));
    return counted({
      key, by: name(e, content.by), mine: e.by === me, at: at(e), title: content.title, summary: content.summary, questions, tasks,
      ...(content.transcript ? { transcript: content.transcript } : {}),
      waiting: !!e.pending,
    });
  }).sort((a, b) => Number(b.waiting) - Number(a.waiting) || b.at - a.at || a.key.localeCompare(b.key)); // what waits is the newest, whatever the two clocks say
}

const counted = (h: Omit<TeamHandoff, "open" | "left" | "finished">): TeamHandoff => {
  const open = h.questions.filter((q) => q.open).length, left = h.tasks.filter((t) => !isDone(t)).length;
  return { ...h, open, left, finished: h.questions.length + h.tasks.length > 0 && open + left === 0 };
};

// ------------------------------------------------------------------ on the team's Board

export const isDone = (t: HandoffTask): boolean => t.taken?.doneAt !== undefined || !!t.taken?.onBoard?.done;
/** This person took it, here. */
const isMine = (t: HandoffTask): boolean => !!t.taken?.mine && !t.taken.onBoard;
/** Whose a task is once it is on the Board: whoever took it, else the person it was meant for by id, else nobody. */
export const ownerOf = (t: HandoffTask, me: string): string | undefined => (isMine(t) ? me : t.forId);
/** What this person may put on the Board: what nobody has, and what they took themselves. */
export const forBoard = (h: TeamHandoff): HandoffTask[] => h.tasks.filter((t) => !isDone(t) && (!t.taken || (isMine(t) && !t.taken.waiting) || !!t.taken.onBoard?.stuck));
/** The tasks of the Board these handoffs name. */
export const boardIds = (list: readonly TeamHandoff[]): string[] => list.flatMap((h) => h.tasks.flatMap((t) => t.taken?.onBoard?.id || []));

/** What was read from the Board: whether each task is done there. `whole`: it is all of them. `asked`: the ids that were known before it was read, so that a task put there since is not called gone. */
export interface BoardSays { done: ReadonlyMap<string, boolean>; whole: boolean; asked: ReadonlySet<string> }
/** The handoffs with what the Board says of their tasks. */
export function withBoard(list: TeamHandoff[], says: BoardSays | null): TeamHandoff[] {
  if (!says) return list;
  return list.map((h) => (!h.tasks.some((t) => t.taken?.onBoard?.id) ? h : counted({ ...h, tasks: h.tasks.map((t) => {
    const id = t.taken?.onBoard?.id;
    if (!t.taken || !id) return t;
    const done = says.done.get(id);
    return { ...t, taken: { ...t.taken, onBoard: { id, ...(done ? { done: true as const } : {}), ...(done === undefined && says.whole && says.asked.has(id) ? { gone: true as const } : {}) } } };
  }) })));
}

/** The Board's limit on a title. */
export const BOARD_TITLE = 200;
export interface BoardTask { title: string; notes: string; /** Whose it is there: the person's id at the portal. */ forId?: string }
/** What goes to the Board for one task, and all of it. The way back comes first in the notes: the Board's list cuts long ones, and a task is found again by it. */
export function boardTask(h: Pick<TeamHandoff, "title">, t: HandoffTask, me: string, link: string | null): BoardTask {
  const cut = t.text.length > BOARD_TITLE, forId = ownerOf(t, me);
  return {
    title: cut ? `${plain(t.text, BOARD_TITLE - 1)}…` : t.text,
    notes: [`From the handoff “${h.title}”.`, link && `Open the handoff: ${link}`, !forId && t.for && `For ${t.for}.`, cut && t.text].filter(Boolean).join("\n\n"),
    ...(forId ? { forId } : {}),
  };
}

// ------------------------------------------------------------------ what is still open

export interface OpenPoint {
  handoff: string;
  /** The question or task in it, as `pointOf` names it. */
  point: string;
  /** mine: I took it. forMe: it was meant for me, and nobody took it. free: for anyone. question: no answer yet. */
  why: "mine" | "forMe" | "free" | "question";
  text: string;
  /** The handoff's title. */
  from: string;
  waiting: boolean;
}
export const pointOf = (kind: "question" | "task", id: string) => `${kind}~${id}`;

/** Whether something "For Priya" may be meant for Priya Rao, where only the name is known. It only ever puts it in front of her. */
export function namesMe(who: string, me: string): boolean {
  const a = who.normalize("NFC").toLowerCase(), b = me.normalize("NFC").toLowerCase();
  return !!a && (a === b || a === b.split(" ")[0]);
}

/** Whether it is meant for `me`: by the id when one was picked, else by the name, as an older Voice does it. */
export const isForMe = (who: string | undefined, id: string | undefined, me: { id: string; name: string }): boolean => !!who && (id ? id === me.id : namesMe(who, me.name));

/** What is still open in the handoffs and may be mine to do: what I took and what is for me first, then tasks to take, then questions. */
export function stillOpen(list: readonly TeamHandoff[]): OpenPoint[] {
  const by: Record<OpenPoint["why"], OpenPoint[]> = { mine: [], forMe: [], free: [], question: [] };
  for (const h of list) {
    for (const t of h.tasks) {
      // What is on the Board is followed there.
      if (t.taken?.doneAt !== undefined || t.taken?.onBoard) continue;
      const why = t.taken ? (t.taken.mine ? "mine" : null) : t.forMe ? "forMe" : t.for ? null : "free";
      if (why) by[why].push({ handoff: h.key, point: pointOf("task", t.id), why, text: t.text, from: h.title, waiting: !!t.taken?.waiting });
    }
    for (const q of h.questions) if (q.open) by.question.push({ handoff: h.key, point: pointOf("question", q.id), why: "question", text: q.text, from: h.title, waiting: false });
  }
  return [...by.mine, ...by.forMe, ...by.free, ...by.question];
}

/** Everything in the room that hangs under a handoff: its answers, marks and who took its tasks. */
export const partsOf = (ids: readonly string[], handoff: string): string[] => ids.filter((id) => id !== handoff && parseKey(id)?.handoff === handoff);

/**
 * What this person's own device clears when they share: their own handoffs past the newest `KEEP_MOST` with all that hangs under
 * them, and answers or marks of their own whose handoff is gone. Never a teammate's handoff.
 */
export function toTrim(entries: readonly RoomEntry[], me: string, keep = KEEP_MOST): string[] {
  const ids = entries.map((e) => e.id), there = new Set(ids);
  const mine = entries.filter((e) => { const k = parseKey(e.id); return k?.kind === "h" && k.author === me && e.by === me; })
    .sort((a, b) => (b.pending ? 1 : 0) - (a.pending ? 1 : 0) || b.at - a.at || b.seq - a.seq);
  const old = mine.slice(keep).map((e) => e.id);
  const orphans = entries.filter((e) => { const k = parseKey(e.id); return k && k.kind !== "h" && e.by === me && !there.has(k.handoff); }).map((e) => e.id);
  return [...new Set([...old.flatMap((h) => [h, ...partsOf(ids, h)]), ...orphans])];
}
