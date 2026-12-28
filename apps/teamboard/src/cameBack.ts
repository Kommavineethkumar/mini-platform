// "Back to work" in My tasks: what came of the tasks a person handed over before time off, and which of them come back. Which
// tasks those are is kept on this device by "Hand over my work"; on another device the notes on the tasks say it. Everything
// else is read from each task and its comments. Pure: BackToWork.tsx draws it.
import { addressParts } from "@mini/types";
import { askBackBody, askerIn, finishedNote, finishedRound, handoverOf, progressNote, readyNote, saidDay, takeBackBody, takeBody } from "@mini/briefs/handover";
import { lookAt } from "@mini/briefs/look-over";
import { assignedUserId, dayString, daysUntil, isBotTask } from "./core";
import type { Comment, MyTask, Task } from "./core";
import { MOST, passOne, sayOne, tasksWord, type BoardFacts, type Count, type Pass, type PassApi, type Step } from "./handSeveral";
import { standing } from "./handing";

const DAY = 86_400_000;
/** The line comes back this many days after the newest of the tasks went: one whole day away fits between. */
export const BACK_DAYS = 2;
/** A longer absence is a hand-over for good. */
export const BACK_KEPT_DAYS = 180;
/** What went this shortly after another task belongs to the same time off. */
const ONE_ROUND_MS = 2 * DAY;
const KEPT_MOST = 200;

/** A task that was handed over, and when. */
export interface Given { id: string; at: number }

/** The newest time off: tasks that went within two days of each other. One task alone gives way to an earlier group. */
export function roundOf(given: readonly Given[]): Given[] {
  const rounds: Given[][] = [];
  for (const g of [...given].sort((a, b) => b.at - a.at)) {
    const last = rounds.at(-1), before = last?.at(-1);
    if (last && before && before.at - g.at <= ONE_ROUND_MS) last.push(g); else rounds.push([g]);
  }
  return rounds.find((r) => r.length > 1) ?? rounds[0] ?? [];
}

// ---------------------------------------------------------------- what is kept on this device (backStore.ts)

export interface Remembered { given: Given[]; /** The line about everything up to here was seen or put away. */ shut: number }
export const NOTHING_KEPT: Remembered = { given: [], shut: 0 };
/** What was stored, the newest first; whatever this file did not write counts as nothing. */
export function parseKept(raw: unknown, now: number): Remembered {
  const o = (raw && typeof raw === "object" ? raw : {}) as { given?: unknown; shut?: unknown };
  const given = Object.entries(o.given && typeof o.given === "object" ? o.given : {})
    .flatMap(([id, at]) => (typeof at === "number" && now - at < BACK_KEPT_DAYS * DAY ? [{ id, at }] : []));
  return { given: given.sort((a, b) => b.at - a.at).slice(0, KEPT_MOST), shut: typeof o.shut === "number" ? o.shut : 0 };
}
export const withGiven = (was: Remembered, id: string, at: number): Remembered => ({ ...was, given: [{ id, at }, ...was.given.filter((g) => g.id !== id)] });
export const withShut = (was: Remembered, upTo: number): Remembered => ({ ...was, shut: Math.max(was.shut, upTo) });

/**
 * The tasks the line speaks of, or null. Only a hand-over of several tasks is worth it, some days later, until it was looked at
 * or put away, and only while somebody else still has one of them or finished it. `tasks`: all this person can see now.
 */
export function lineOf(kept: Remembered, tasks: readonly MyTask[], meId: string, now: number): Given[] | null {
  const round = roundOf(kept.given), newest = round[0]?.at ?? 0;
  if (round.length < 2 || newest <= kept.shut) return null;
  const days = daysUntil(dayString(new Date(newest)), dayString(new Date(now))) ?? 0;
  const ids = new Set(round.map((g) => g.id));
  return -days >= BACK_DAYS && tasks.some((t) => ids.has(t.id) && assignedUserId(t) !== meId) ? round : null;
}
/** "You handed over 6 tasks on 3 January", or between two days. */
export function roundWords(round: readonly Given[], now: number): string {
  const last = saidDay(round[0]?.at ?? now, now), first = saidDay(round.at(-1)?.at ?? now, now);
  const on = (day: string) => (day === "today" || day === "yesterday" ? day : `on ${day}`);
  return `You handed over ${tasksWord(round.length)} ${first === last ? on(last) : `between ${first} and ${last}`}`;
}

// ---------------------------------------------------------------- after somebody covered

const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
/** `{ back: { at, tasks } }` in view params: tasks that were due while this person was away and somebody covered, and since when (the shell's coverStore.ts). They may never have changed hands. Null for anything else. */
export function backParam(params: unknown): Given[] | null {
  const back = (params as { back?: unknown } | null | undefined)?.back as { at?: unknown; tasks?: unknown } | null | undefined, at = back?.at;
  if (!Array.isArray(back?.tasks) || typeof at !== "number" || !Number.isFinite(at)) return null;
  const ids = [...new Set(back.tasks.filter((id): id is string => typeof id === "string" && ID.test(id)))].slice(0, KEPT_MOST);
  return ids.length ? ids.map((id) => ({ id, at })) : null;
}

// ---------------------------------------------------------------- without a note on this device

const giverOf = (t: Pick<Task, "assignedBy">): string | null => { const p = t.assignedBy ? addressParts(t.assignedBy) : null; return p?.kind === "user" && p.host === null ? p.id : null; };
/** Tasks this person may have handed over with a note: what they gave to others, what came back, and their own that went on. The newest first. */
export function likelyGiven(tasks: readonly MyTask[], meId: string, now: number): MyTask[] {
  return tasks.filter((t) => {
    if (!(t.commentCount > 0) || now - t.updatedAt > BACK_KEPT_DAYS * DAY) return false;
    const holder = assignedUserId(t), by = giverOf(t);
    return by === meId ? holder !== null && holder !== meId : by !== null && (holder === meId || (by !== holder && t.createdBy?.id === meId));
  }).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MOST);
}
/** When this person last handed the task over with a note. */
export const givenAt = (comments: readonly Comment[], meId: string): number | undefined =>
  comments.flatMap((c) => { const h = handoverOf(c); return h?.by.id === meId ? [h.at] : []; }).sort((a, b) => b - a)[0];

// ---------------------------------------------------------------- what came of one task

export type Came = "finished" | "working" | "waiting" | "elsewhere";
export interface Back {
  task: MyTask; came: Came; at: number;
  /** Who has it, when a person does. */
  holder?: { id: string; name: string };
  /** What came of it, and the last thing they wrote about it. */
  words: string; said?: string;
  /** How it can come back: at once, or only by asking whoever has it. */
  way?: "take" | "ask";
  /** Finished, and nobody has said yet that it looks good. */
  look?: true;
  doneColumn: string | undefined;
}

const MENTION = /@\{(?:user:)?([^{}\s]+)\}/g;
/** A comment in one line, as it reads after its writer's name. */
function plain(c: Comment, meId: string, nameOf: (id: string) => string): string {
  const done = finishedNote(c), ready = readyNote(c);
  const text = progressNote(c)?.words ?? (done !== undefined ? done || "Finished" : ready !== undefined ? ["Ready for review", ready].filter(Boolean).join(": ") : c.body);
  const words = Array.from(text.replace(MENTION, (_, id: string) => (id === meId ? "" : nameOf(id))).replace(/\s+/g, " ").trim());
  return words.length > 240 ? `${words.slice(0, 239).join("").trimEnd()}…` : words.join("");
}

/** What came of a task that `meId` handed over at `at`, from the task and its comments as they are now. */
export function cameOf(task: MyTask, comments: readonly Comment[], board: Pick<BoardFacts, "write" | "doneColumn">, o: { meId: string; at: number; now: number; nameOf: (id: string) => string }): Back {
  const { meId, at, now, nameOf } = o;
  const id = assignedUserId(task), by = giverOf(task), holder = id && id !== meId ? { id, name: nameOf(id) } : undefined;
  const base = { task, at, doneColumn: board.doneColumn, ...(holder ? { holder } : {}) };
  const own = [...comments].filter((c) => !c.from && c.createdAt >= at).sort((a, b) => a.createdAt - b.createdAt);
  const line = (c: Comment | undefined) => { const text = c && plain(c, meId, nameOf); return c && text ? `${c.author.id === meId ? "You" : nameOf(c.author.id)}, ${saidDay(c.createdAt, now)}: ${text}` : undefined; };

  if (board.doneColumn ? task.column === board.doneColumn : task.done) {
    const round = holder && finishedRound(comments, holder.id, meId), note = own.find((c) => c.id === round?.note.id) ?? own.filter((c) => finishedNote(c) !== undefined).at(-1);
    const look = lookAt(task, comments, true, { me: meId, asker: askerIn(task) });
    const said = line(note);
    return { ...base, came: "finished", words: said ?? (holder ? `${holder.name} had it. Nothing was written about what was done.` : "Nothing was written about what was done."),
      ...(look?.is === "waiting" && look.giver.id === meId ? { look: true as const } : {}) };
  }
  const s = standing(task, comments);
  if (id === meId) {
    const from = s?.answer === "returned" ? s.to : by !== meId ? by : null;
    return { ...base, came: "elsewhere", words: from ? `${nameOf(from)} gave it back to you${s?.why ? `: ${s.why}` : ""}` : "You have it again" };
  }
  if (!holder) return { ...base, came: "elsewhere", words: isBotTask(task) ? "A bot has it now" : "Nobody has it now" };
  const last = line(own.filter((c) => c.author.id === holder.id && !c.body.startsWith(takeBody())).at(-1));
  if (s?.giver !== meId) return { ...base, came: "elsewhere", words: by && by !== holder.id && by !== meId ? `${nameOf(by)} passed it on to ${holder.name}` : `${holder.name} has it now`, ...(last ? { said: last } : {}) };
  if (s.wantedBack) return { ...base, came: "working", words: `You asked ${holder.name} for it back`, ...(last ? { said: last } : {}) };
  if (s.answer === "waiting" && !s.replied) return { ...base, came: "waiting", words: `${holder.name} has not answered`, ...(board.write ? { way: "take" as const } : {}) };
  return { ...base, came: "working", words: lookAt(task, comments, false)?.is === "missing" ? "You said what is missing" : `${holder.name} has this`, ...(last ? { said: last } : {}), ...(board.write ? { way: "ask" as const } : {}) };
}

// ---------------------------------------------------------------- it comes back

export interface BackJob { id: string; title: string; way: "take" | "ask"; holder: { id: string; name: string }; me: string; /** When it was first tried. */ since: number; doneColumn?: string | undefined }
/** Taking back a task that nobody answered, and telling its holder. An answer that came meanwhile keeps it where it is. */
export const takePass = (j: Omit<BackJob, "way" | "title">): Pass => ({ id: j.id, from: j.holder.id, to: j.me, me: j.me, body: takeBackBody(j.holder.id), since: j.since, doneColumn: j.doneColumn,
  unless: (now, said) => { const n = standing(now, said); return n?.answer === "taken" || n?.replied ? `${j.holder.name} answered a moment ago, so it stays with them. Ask for it back instead.` : null; } });
/** One task back: at once, or asked for in a comment, after the task was read again. */
export function backOne(api: PassApi, j: BackJob, nameOf: (id: string) => string, again: boolean): Promise<{ step: Step; goOn: boolean }> {
  if (j.way === "take") return passOne(api, takePass(j), nameOf, again);
  return sayOne(api, { id: j.id, holder: j.holder.id, me: j.me, body: askBackBody(j.holder.id), since: j.since, again,
    there: (task, comments) => standing(task, comments)?.wantedBack === true,
    unless: (task) => (j.doneColumn && task.column === j.doneColumn ? "It is finished now, so there is nothing to ask for." : null) }, nameOf);
}

const list = (names: readonly string[]): string => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
const people = (jobs: readonly Pick<BackJob, "holder">[]): string[] => [...new Map(jobs.map((j) => [j.holder.id, j.holder.name])).values()];
/** What the press does and who is told, before it. */
export function pressWords(jobs: readonly Pick<BackJob, "way" | "holder">[]): string {
  const take = jobs.filter((j) => j.way === "take"), ask = jobs.filter((j) => j.way === "ask"), asked = people(ask);
  return [
    take.length && `${tasksWord(take.length)} ${take.length === 1 ? "comes" : "come"} back to you at once, and ${list(people(take))} will be told.`,
    ask.length && `${list(asked)} will be asked for ${tasksWord(ask.length)}, and ${asked.length === 1 ? "keeps" : "keep"} ${ask.length === 1 ? "it" : "them"} until ${ask.length === 1 ? "it is" : "they are"} given back.`,
  ].filter(Boolean).join(" ");
}
export function pressLabel(jobs: readonly Pick<BackJob, "way">[]): string {
  const take = jobs.filter((j) => j.way === "take").length, ask = jobs.length - take;
  return take && ask ? `Take back ${take}, ask for ${ask}` : ask ? `Ask for ${tasksWord(ask)}` : take ? `Take back ${tasksWord(take)}` : "Take back";
}
/** How it went, in one line. `came`: tasks that are back; `asked`: tasks that were asked for. */
export const backWords = (c: Count, came: number, asked: number): string => [
  came ? `${tasksWord(came)} came back to you.` : "", asked ? `You asked for ${tasksWord(asked)}.` : "",
  !came && !asked ? "Nothing was changed." : c.unsent ? `${c.unsent === 1 ? "One person was" : "Some people were"} not told.` : "",
  c.kept && (came || asked) ? `${tasksWord(c.kept)} ${c.kept === 1 ? "was" : "were"} not changed.` : "",
].filter(Boolean).join(" ");
