// The request forms of a board for the agent, the CLI and Mini's launcher: which there are and what they ask, what this person asked
// for with them, and sending one. The same rooms as the board on screen (forms.ts), read and written as the signed-in person, so who
// may see a form and who may send one is the portal's answer here too. The portal is reached by whoever calls (worker.ts).
import type { LauncherAnswer } from "@mini/types";
import { realDay } from "./comesRound";
import { bare, boardDoneColumn, cutTo, dayString, type BoardData } from "./core";
import { FOLLOW_ROOM, followKey, followOf } from "./follows";
import {
  ASK_KINDS, FORMS_ROOM, REFUSED, REQUESTS_ROOM, YES, answerProblems, asksWords, readForms, refusalsByTask, refusedOf, requestFor, requestKey, requestOf, requestTask, requestsByTask, seenBy, tooLong,
  type Answers, type FormAsk, type FormEntry, type Refusals, type RequestForm, type RequestsByTask,
} from "./forms";
import type { NewTask } from "./portal";

export interface FormRooms {
  read(room: string): Promise<{ id: string; value: unknown; by: string }[]>;
  /** One new entry. Throws when it was not taken. */
  put(room: string, id: string, value: unknown): Promise<void>;
}
export interface QuestionInfo { id: string; question: string; kind: string; needed: boolean; choices?: string[] }
export interface FormInfo { id: string; name: string; about?: string; /** It takes no requests for now. */ closed?: true; questions: QuestionInfo[]; goesTo: string | null; givenTo: string | null; seenBy: string }
export interface MineInfo { task: string; title: string; form: string; column: string; done: boolean; at: number; /** The team did not take it on: who said so, and why. */ turnedDown?: { by: string; why?: string } }
export interface FormsList { forms: FormInfo[]; mine: MineInfo[]; canSend: boolean }

const no = (code: string, words: string): Error => Object.assign(new Error(words), { code });
export const TEAM_ONLY = "Request forms belong to a team’s board. This workspace has a personal one.";
/** Finished requests that are still listed, the last ones first. */
const DONE_MOST = 5;

export const placeOf = ({ board }: Pick<BoardData, "board">): string => board.project?.name ?? board.workspace?.name ?? "";
/** The columns a request may start in, as on the board itself (Board.tsx `addColumns`). */
const addTo = ({ board }: BoardData) => board.columns.filter((c) => c.id !== board.reviewWorkflow?.doneColumn);

export function formInfo(f: RequestForm, data: BoardData): FormInfo {
  const { column, give } = requestTask(f, {}, { columns: addTo(data), people: data.people });
  return {
    id: f.id, name: f.name, ...(f.about ? { about: f.about } : {}), ...(f.shut ? { closed: true as const } : {}),
    questions: f.asks.map((a) => ({ id: a.id, question: a.label, kind: ASK_KINDS.find((k) => k.value === a.kind)?.label ?? a.kind, needed: !!a.need, ...(a.choices ? { choices: a.choices } : {}) })),
    goesTo: column?.name ?? null, givenTo: give?.name ?? null, seenBy: seenBy(placeOf(data)),
  };
}

/** What this person asked for: the open ones, then what the team turned down, then the last few that are done. */
export function mineOfForms(data: BoardData, requests: RequestsByTask, refusals: Refusals, me: string): MineInfo[] {
  const done = boardDoneColumn(data.board);
  const all = data.tasks.flatMap((t): MineInfo[] => {
    const r = requestFor(requests, t);
    return r?.person === me ? [{ task: t.id, title: t.title, form: r.form.name, column: data.board.columns.find((c) => c.id === t.column)?.name ?? t.column, done: !!done && t.column === done, at: r.at }] : [];
  }).sort((a, b) => b.at - a.at);
  const there = new Set(data.tasks.map((t) => t.id));
  const turned = refusedOf(requests, refusals, me, (id) => there.has(id), Date.now()).map(({ task, title, form, at, no: { by, why } }): MineInfo => ({ task, title, form, column: REFUSED, done: false, at, turnedDown: { by: by.name, ...(why ? { why } : {}) } }));
  return [...all.filter((r) => !r.done), ...turned, ...all.filter((r) => r.done).slice(0, DONE_MOST)];
}

export async function listForms(data: BoardData, rooms: FormRooms, me: () => Promise<string>): Promise<FormsList> {
  const [forms, asks] = await Promise.all([rooms.read(FORMS_ROOM), rooms.read(REQUESTS_ROOM)]), requests = requestsByTask(asks);
  return { forms: readForms(forms).map((f) => formInfo(f, data)), mine: requests.size ? mineOfForms(data, requests, refusalsByTask(asks), bare(await me())) : [], canSend: data.can.write };
}

const same = (a: string, b: string): boolean => a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();
export function pickForm(forms: readonly RequestForm[], asked: unknown): RequestForm {
  if (typeof asked !== "string" || !asked.trim()) throw no("invalid_input", '"form" is needed: a form’s id or its name, from teamboard.forms.list.v1.');
  const f = forms.find((x) => x.id === asked.trim()) ?? forms.find((x) => same(x.name, asked));
  if (!f) throw no("not_found", forms.length ? `There is no form called “${asked.trim().slice(0, 80)}” on this board. It has: ${forms.map((x) => x.name).join(", ")}.` : "This board has no request forms.");
  if (f.shut) throw no("conflict", `“${f.name}” takes no requests for now.`);
  return f;
}

const YES_WORDS = new Set(["yes", "true", "on"]), NO_WORDS = new Set(["no", "false", "off", ""]);
/** One answer as the form keeps it. Throws when it is none of what the question takes, so that nothing is left out unsaid. */
function given(a: FormAsk, v: unknown, day: (v: string) => string): string {
  if (a.kind === "yes") {
    const t = typeof v === "boolean" ? String(v) : typeof v === "string" ? v.trim().toLowerCase() : "?";
    if (YES_WORDS.has(t)) return YES;
    if (NO_WORDS.has(t)) return "";
    throw no("invalid_input", `“${a.label}” takes yes or no.`);
  }
  if (typeof v !== "string" && typeof v !== "number") throw no("invalid_input", `The answer to “${a.label}” is text.`);
  const t = String(v).trim();
  if (!t) return "";
  if (a.kind === "choice") {
    const c = a.choices?.find((x) => same(x, t));
    if (!c) throw no("invalid_input", `“${a.label}” takes one of: ${(a.choices ?? []).join(", ")}.`);
    return c;
  }
  if (a.kind !== "date" && a.kind !== "due") return t;
  const d = day(t);
  if (!realDay(d)) throw no("invalid_input", `“${a.label}” takes a day like 2026-12-24.`);
  return d;
}
/** Answers by a question's id or its words. */
export function readAnswers(form: Pick<FormEntry, "asks">, raw: unknown, day: (v: string) => string): Answers {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw no("invalid_input", '"answers" is an object: a question’s id or its words, and the answer.');
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    const a = form.asks.find((x) => x.id === k) ?? form.asks.find((x) => same(x.label, k));
    if (!a) throw no("invalid_input", `The form has no question “${k.slice(0, 120)}”. It asks: ${form.asks.map((x) => `${x.label} (${x.id})`).join(", ")}.`);
    if (v !== null && v !== undefined) out[a.id] = given(a, v, day);
  }
  return out;
}

/** The task an answered form makes. Throws, saying each thing that is missing or wrong. */
export function answeredTask(form: RequestForm, answers: Answers, data: BoardData, today = dayString(new Date())): NewTask {
  const wrong = answerProblems(form, answers, today), bad = form.asks.filter((a) => wrong[a.id]);
  if (bad.length) throw no("invalid_input", bad.map((a) => `“${a.label}” (${a.id}): ${wrong[a.id]}`).join(" "));
  const { task } = requestTask(form, answers, { columns: addTo(data), people: data.people }), long = tooLong(task.notes ?? "");
  if (long) throw no("invalid_input", long);
  return task;
}

/** Says who asked and has them follow the task. The task is there whatever becomes of either: the answer says whether it is followed. */
export async function keepRequest(rooms: FormRooms, task: string, person: string, form: RequestForm, at = Date.now()): Promise<{ listed: boolean; follows: boolean }> {
  const put = (room: string, id: string, value: unknown) => (value ? rooms.put(room, id, value).then(() => true, () => false) : Promise.resolve(false));
  const [listed, follows] = await Promise.all([put(REQUESTS_ROOM, requestKey(task), requestOf(task, person, form, at)), put(FOLLOW_ROOM, followKey(task, person), followOf(task, person, at))]);
  return { listed, follows };
}

// ---------------------------------------------------------------- the launcher

const oneLine = (s: string, max: number): string => cutTo(s.replace(/[\s\p{Cc}]+/gu, " ").trim(), max);
/** "Make a request": the board's open forms. Picking one opens it on the board, where the person answers it. */
export function formsScreen(forms: readonly RequestForm[], data: BoardData | null): LauncherAnswer {
  const open = forms.filter((f) => !f.shut), place = data ? oneLine(placeOf(data), 80) : "";
  return {
    screen: "list", placeholder: "Find a form", search: "mini",
    items: open.map((f) => ({
      id: f.id, title: oneLine(f.name, 200), subtitle: oneLine(f.about ?? asksWords(f.asks.length), 200), icon: "hand",
      actions: [{ do: "open" as const, title: "Fill in this form", icon: "edit", view: "main", params: { requestForm: f.id } }],
    })),
    empty: data ? { title: "No request forms here", text: `${place || "This board"} has none that takes requests. In Board, open More, then Set up this board, then Request forms, to make one or to ask another team.` } : { title: "This is a personal board", text: TEAM_ONLY },
  };
}
