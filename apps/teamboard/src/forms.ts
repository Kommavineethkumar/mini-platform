// Request forms: a team says what it needs to know when somebody asks it for something, and each answer becomes a task on the
// team's board. The forms are in one room of the board's own place, `board.forms`, one entry each, with that place's permissions:
// who can see the board can see its forms, who can add a task can send one, and nobody else sees either. There is no public page.
//
// What was asked is the task itself: its title is the answer to the first question and its notes hold the others, so an older
// Board, the phone and an agent read a request like any task. `board.requests` keeps only which form a task came from and who
// asked, one entry a task, in the asker's own hand: an entry somebody else wrote is not read.
// A request the team does not take on goes off the board, and `no:<task>` keeps why for a while, so that whoever asked can read it.
// Pure: useForms.ts keeps them, RequestForms.tsx draws them.
import { userAddress } from "@mini/types";
import { bare, type Person } from "./core";
import { dueWords } from "./howGoing";
import { TASK_ID, rec } from "./linkedWork";
import type { NewTask } from "./portal";

export const FORMS_ROOM = "board.forms", REQUESTS_ROOM = "board.requests";
export const MAX_FORMS = 30, MAX_ASKS = 10, MAX_CHOICES = 12;
export const NAME_MAX = 60, ABOUT_MAX = 300, LABEL_MAX = 120, CHOICE_MAX = 80;
/** The longest label a task takes (`clean_labels` in crates/mini-portal/src/tasks.rs), and the longest one a form that was saved before could hold. */
export const TAG_MAX = 24;
const SAVED_TAG_MAX = 40;
/** A task takes no more labels than this. */
const MOST_TAGS = 8;
/** A task's own limits (crates/mini-portal/src/tasks.rs). */
export const TITLE_MAX = 200, NOTES_MAX = 10_000;
export const LONG_MAX = 4_000;
const ID_MAX = 200, FORM_ID = /^form\.[a-z0-9][a-z0-9-]{5,39}$/, ASK_ID = /^[a-z0-9]{1,24}$/;
/** The form a shared item's key names (a form's own id, `form.<id>`), or undefined. Whether it is there, the board says. */
export const formOfKey = (key: string): string | undefined => (FORM_ID.test(key) ? key : undefined);
export const newFormId = (random: () => string = () => crypto.randomUUID()): string => `form.${random().toLowerCase()}`;

export type AskKind = "line" | "text" | "choice" | "due" | "date" | "yes";
/** In the order they are offered. */
export const ASK_KINDS: readonly { value: AskKind; label: string }[] = [
  { value: "line", label: "Short answer" }, { value: "text", label: "Long answer" }, { value: "choice", label: "Pick from a list" },
  { value: "due", label: "Due date of the task" }, { value: "date", label: "Another date" }, { value: "yes", label: "Tick box" },
];
export interface FormAsk { id: string; kind: AskKind; label: string; need?: true; choices?: string[]; /** What is picked is a label of the task, so its card says it. */ tag?: true }
export interface Named { id: string; name: string }
/** `asks[0]` is a short answer that has to be given: it is the task's title. `at`: when it was last saved (ms). */
export interface FormEntry {
  v: 1; name: string; about?: string; asks: FormAsk[];
  /** Where its tasks go: the board's first column while there is none, or the one it named is gone. */
  column?: Named; give?: Named; label?: string;
  /** It takes no requests for now. */
  shut?: true;
  by: Named; at: number;
}
export interface RequestForm extends FormEntry { id: string }
export type Answers = Readonly<Record<string, string>>;

const line = (t: string, most: number): string => t.replace(/\s+/g, " ").trim().slice(0, most).replace(/[\uD800-\uDBFF]$/, "").trim();
export const cleanName = (t: string): string => line(t, NAME_MAX);
export const YES = "yes";

// ---------------------------------------------------------------- what the room holds

const text = (v: unknown, most: number): v is string => typeof v === "string" && v.length > 0 && v.length <= most && v.trim() === v;
const named = (v: unknown): boolean => { const r = rec(v); return !!r && text(r.id, ID_MAX) && typeof r.name === "string" && r.name.length <= LABEL_MAX; };
const isTime = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;

function askProblem(v: unknown): string | null {
  const a = rec(v);
  if (!a || typeof a.id !== "string" || !ASK_ID.test(a.id)) return "a question has an id";
  if (!ASK_KINDS.some((k) => k.value === a.kind)) return "a question has a kind";
  if (!text(a.label, LABEL_MAX)) return `a question is 1 to ${LABEL_MAX} characters`;
  if (a.need !== undefined && a.need !== true) return "need is true or left out";
  if (a.tag !== undefined && a.tag !== true) return "tag is true or left out";
  if (a.kind !== "choice") return a.choices === undefined && !a.tag ? null : "only a list has choices";
  const c = a.choices;
  return Array.isArray(c) && c.length > 0 && c.length <= MAX_CHOICES && c.every((x) => text(x, CHOICE_MAX)) && new Set(c).size === c.length ? null : `a list has 1 to ${MAX_CHOICES} different choices`;
}
/** Why this is not an entry of the room, or null. Asked of what is written and of what is read. */
export function formProblem(id: string, value: unknown): string | null {
  const f = rec(value);
  if (!FORM_ID.test(id)) return "a form's id is form.<id>";
  if (f?.v !== 1) return "a form is an object with v: 1";
  if (!text(f.name, NAME_MAX) || cleanName(f.name) !== f.name) return `a name is 1 to ${NAME_MAX} characters on one line`;
  if (f.about !== undefined && !text(f.about, ABOUT_MAX)) return `about is 1 to ${ABOUT_MAX} characters`;
  const asks = f.asks;
  if (!Array.isArray(asks) || !asks.length || asks.length > MAX_ASKS) return `a form has 1 to ${MAX_ASKS} questions`;
  for (const a of asks) { const why = askProblem(a); if (why) return why; }
  if (new Set(asks.map((a: FormAsk) => a.id)).size !== asks.length) return "two questions have one id";
  if (asks[0].kind !== "line" || asks[0].need !== true) return "the first question is a short answer that is needed";
  if (asks.filter((a: FormAsk) => a.kind === "due").length > 1) return "a form asks for one due date";
  if (f.column !== undefined && !named(f.column)) return "column is {id, name}";
  if (f.give !== undefined && !named(f.give)) return "give is {id, name}";
  if (f.label !== undefined && !text(f.label, SAVED_TAG_MAX)) return `label is 1 to ${SAVED_TAG_MAX} characters`;
  if (f.shut !== undefined && f.shut !== true) return "shut is true or left out";
  if (!named(f.by)) return "by is who saved it: {id, name}";
  return isTime(f.at) ? null : "at is a time in milliseconds";
}
/** The forms of a room, by name, those that take no requests last. */
export const readForms = (entries: Iterable<{ id: string; value: unknown }>): RequestForm[] =>
  [...entries].flatMap(({ id, value }) => (formProblem(id, value) ? [] : [{ ...(value as FormEntry), id }]))
    .sort((a, b) => Number(!!a.shut) - Number(!!b.shut) || a.name.localeCompare(b.name, undefined, { numeric: true }) || (a.id < b.id ? -1 : 1));
export const nameTaken = (name: string, forms: readonly RequestForm[], but?: string): boolean => forms.some((f) => f.id !== but && f.name.toLocaleLowerCase() === cleanName(name).toLocaleLowerCase());

/** A room's entries as the portal gives them, without those that were removed. */
export function entriesOf(raw: unknown): { id: string; value: unknown; by: string }[] {
  return Object.entries(rec(rec(raw)?.entries) ?? {}).flatMap(([id, v]) => { const e = rec(v); return e && e.tomb !== true && typeof e.by === "string" ? [{ id, value: e.value, by: e.by }] : []; });
}

/** Which form a task came from, and who asked. */
export interface StoredRequest { t: "request"; v: 1; task: string; person: string; form: Named; at: number }
export const requestKey = (task: string): string => `r:${task}`;
export const requestOf = (task: string, person: string, form: Named, at: number): StoredRequest | null =>
  TASK_ID.test(task) && TASK_ID.test(person) ? { t: "request", v: 1, task, person, form: { id: form.id, name: cleanName(form.name) }, at } : null;
export function requestProblem(id: string, value: unknown): string | null {
  const r = rec(value);
  return r?.t === "request" && r.v === 1 && typeof r.task === "string" && TASK_ID.test(r.task) && typeof r.person === "string" && TASK_ID.test(r.person) && named(r.form) && isTime(r.at) && id === requestKey(r.task) ? null : "not a request";
}
export type RequestsByTask = ReadonlyMap<string, StoredRequest>;
export const NO_REQUESTS: RequestsByTask = new Map();
export function requestsByTask(entries: Iterable<{ id: string; value: unknown; by: string }>): RequestsByTask {
  const out = new Map<string, StoredRequest>();
  for (const e of entries) if (requestProblem(e.id, e.value) === null && bare(e.by) === (e.value as StoredRequest).person) out.set((e.value as StoredRequest).task, e.value as StoredRequest);
  return out;
}
/** A request that the team took off the board: who did, when, and why. Its title stays, because the task is gone. */
export interface Refusal { t: "no"; v: 1; task: string; title: string; why?: string; by: Named; at: number }
export type Refusals = ReadonlyMap<string, Refusal>;
export const NO_REFUSALS: Refusals = new Map();
export const WHY_MAX = 500, REFUSED = "Not taken on";
/** As long as the board can bring the task back (tasks.rs). */
export const REFUSED_KEPT_MS = 30 * 86_400_000;
export const refusalKey = (task: string): string => `no:${task}`;
export const refusalOf = (task: { id: string; title: string }, why: string, by: Named, at: number): Refusal => {
  const said = line(why, WHY_MAX);
  return { t: "no", v: 1, task: task.id, title: line(task.title, TITLE_MAX) || "Untitled", ...(said ? { why: said } : {}), by: { id: by.id, name: line(by.name, LABEL_MAX) }, at };
};
export function refusalProblem(id: string, value: unknown): string | null {
  const r = rec(value);
  return r?.t === "no" && r.v === 1 && typeof r.task === "string" && TASK_ID.test(r.task) && text(r.title, TITLE_MAX) && (r.why === undefined || text(r.why, WHY_MAX)) && named(r.by) && isTime(r.at) && id === refusalKey(r.task) ? null : "not a request that was turned down";
}
/** What the room holds beside the board: who asked, and why something was not taken on. */
export const askedProblem = (id: string, value: unknown): string | null => (rec(value)?.t === "no" ? refusalProblem(id, value) : requestProblem(id, value));
/** Each in the hand of the person it names. */
export function refusalsByTask(entries: Iterable<{ id: string; value: unknown; by: string }>): Refusals {
  const out = new Map<string, Refusal>();
  for (const e of entries) if (refusalProblem(e.id, e.value) === null && bare(e.by) === bare((e.value as Refusal).by.id)) out.set((e.value as Refusal).task, e.value as Refusal);
  return out;
}
export interface RefusedRow { task: string; title: string; form: string; at: number; no: Refusal }
/** What this person asked for and the team turned down, the last ones first. A task that is back on the board is not among them. */
export const refusedOf = (requests: RequestsByTask, refusals: Refusals, me: string, there: (task: string) => boolean, now: number): RefusedRow[] =>
  [...refusals.values()].flatMap((no): RefusedRow[] => {
    const r = requests.get(no.task);
    return r?.person === me && no.at > now - REFUSED_KEPT_MS && !there(no.task) ? [{ task: no.task, title: no.title, form: r.form.name, at: r.at, no }] : [];
  }).sort((a, b) => b.no.at - a.no.at).slice(0, 5);
/** "Priya: “We have no budget for it.”", under a request that was turned down. */
export const refusedWords = ({ by, why }: Refusal): string => `${by.name || "A teammate"}${why ? `: “${why}”` : " gave no reason"}`;
/** The request this task was made with. Only the word of whoever added the task counts: a teammate cannot say it for them. */
export const requestFor = (requests: RequestsByTask, task: { id: string; createdBy?: { id: string } | null }): StoredRequest | undefined => {
  const r = requests.get(task.id);
  return r && task.createdBy && bare(task.createdBy.id) === r.person ? r : undefined;
};
/** The form this task was asked for with, by name. */
export const askedWith = (requests: RequestsByTask, task: { id: string; createdBy?: { id: string } | null }): string | undefined => requestFor(requests, task)?.form.name;

// ---------------------------------------------------------------- making a form

/** A question while a form is being written. `choices` is one a line. */
export interface AskDraft { id: string; kind: AskKind; label: string; need: boolean; choices: string; tag: boolean }
export interface FormDraft { name: string; about: string; asks: AskDraft[]; column: string; give: string; label: string }
export const newAsk = (asks: readonly { id: string }[], kind: AskKind = "line"): AskDraft => {
  let n = asks.length + 1;
  while (asks.some((a) => a.id === `q${n}`)) n++;
  return { id: `q${n}`, kind, label: "", need: false, choices: "", tag: false };
};
/** A question added to a form. Its id is its own for good: somebody may be answering the question whose place it takes. */
export const addedAsk = (random: () => string = () => crypto.randomUUID()): AskDraft => ({ ...newAsk([]), id: `q${random().toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 12)}` });
export const blankForm = (): FormDraft => ({ name: "", about: "", asks: [{ ...newAsk([]), label: "What do you need?", need: true }], column: "", give: "", label: "" });
type Line = readonly [AskKind, string, ("need" | "")?, string?, "tag"?];
const start = (name: string, about: string, ...asks: readonly Line[]): FormDraft => ({
  ...blankForm(), name, about, asks: asks.map(([kind, label, need, choices, tag], i) => ({ id: `q${i + 1}`, kind, label, need: need === "need", choices: choices ?? "", tag: !!tag })),
});
/** Ready-made forms to start a new one from. Each can be changed before it is saved. */
export const STARTS: readonly { label: string; draft: FormDraft }[] = [
  { label: "Design request", draft: start("Design request", "For anything that needs a designer.",
    ["line", "What do you need designed?", "need"], ["text", "What is it for, and who will see it?", "need"], ["line", "Where will it be used?"], ["due", "When do you need it?"]) },
  { label: "Something is broken", draft: start("Something is broken", "Tell us what went wrong and we will look at it.",
    ["line", "What is broken?", "need"], ["text", "What happened, and what did you expect?", "need"], ["choice", "How bad is it?", "need", "I cannot work\nI can work around it\nIt can wait", "tag"], ["line", "Where did you see it?"]) },
  { label: "Ask for help", draft: start("Ask for help", "For a question or a second pair of hands.",
    ["line", "What do you need help with?", "need"], ["text", "What have you tried so far?"], ["due", "When do you need it?"]) },
  { label: "Equipment or access", draft: start("Equipment or access", "For a device, a tool or a way in to something.",
    ["line", "What do you need?", "need"], ["text", "What will you use it for?", "need"], ["due", "When do you need it?"]) },
];
/** Nothing of the person's own is in it yet, so another start may take its place. */
export const untouched = (d: FormDraft): boolean => [blankForm(), ...STARTS.map((s) => s.draft)].some((x) => JSON.stringify(x) === JSON.stringify(d));
export const draftOf = (f: FormEntry): FormDraft => ({
  name: f.name, about: f.about ?? "", column: f.column?.id ?? "", give: f.give?.id ?? "", label: line(f.label ?? "", TAG_MAX),
  asks: f.asks.map((a) => ({ id: a.id, kind: a.kind, label: a.label, need: !!a.need, choices: (a.choices ?? []).join("\n"), tag: !!a.tag })),
});
export const choicesOf = (lines: string): string[] => [...new Set(lines.split("\n").map((l) => line(l, CHOICE_MAX)).filter(Boolean))].slice(0, MAX_CHOICES);

/** The two ask the same: at most, one of them takes no requests for now. */
export const sameForm = (a: FormEntry, b: FormEntry): boolean => JSON.stringify(draftOf(a)) === JSON.stringify(draftOf(b));

/** Words that say something else about a task where they are its label: core.ts and decisions.ts read them. */
const TAKEN = new Set(["blocked", "decision", "high risk"]);
/** Why the board would not take these words as a label, or "". */
const tagProblem = (t: string): string => {
  const n = [...t].length;
  return n > TAG_MAX ? `“${t}” is too long for a card: a label has up to ${TAG_MAX} characters, and this has ${n}.` : TAKEN.has(t.toLowerCase()) ? `“${t}” has a meaning of its own as a label. Use other words.` : t.includes(",") ? `“${t}” has a comma, which a label cannot have.` : "";
};

/** What still stops this form from being saved, by where it is: "name", "label", or a question's id. */
export function draftProblems(d: FormDraft, forms: readonly RequestForm[], but?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cleanName(d.name)) out.name = "Give the form a name.";
  else if (nameTaken(d.name, forms, but)) out.name = "There is a form with this name. Choose another.";
  for (const a of d.asks) {
    if (!line(a.label, LABEL_MAX)) out[a.id] = "Write the question, or remove it.";
    else if (a.kind === "choice" && choicesOf(a.choices).length < 2) out[a.id] = "Give at least two choices, one on each line.";
    else if (a.kind === "choice" && a.tag) { const why = choicesOf(a.choices).map(tagProblem).find(Boolean); if (why) out[a.id] = why; }
  }
  const tag = tagProblem(line(d.label, TAG_MAX));
  if (tag) out.label = tag;
  return out;
}
/** The entry a finished draft makes. Ask draftProblems first. */
export function formOf(d: FormDraft, o: { columns: readonly Named[]; people: readonly Pick<Person, "id" | "name">[]; was?: FormEntry | undefined; by: Named; at: number }): FormEntry {
  const about = d.about.trim().slice(0, ABOUT_MAX).trim(), label = line(d.label, TAG_MAX);
  const pick = (id: string, from: readonly Named[], was?: Named): Named | undefined => { const x = from.find((y) => y.id === id); return x ? { id: x.id, name: line(x.name, LABEL_MAX) } : id && was?.id === id ? was : undefined; };
  const column = pick(d.column, o.columns, o.was?.column), give = pick(d.give, o.people, o.was?.give);
  return {
    v: 1, name: cleanName(d.name), ...(about ? { about } : {}),
    asks: d.asks.map((a, i) => {
      const first = i === 0;
      return { id: a.id, kind: first ? "line" as const : a.kind, label: line(a.label, LABEL_MAX), ...(first || (a.need && a.kind !== "yes") ? { need: true as const } : {}), ...(!first && a.kind === "choice" ? { choices: choicesOf(a.choices), ...(a.tag ? { tag: true as const } : {}) } : {}) };
    }),
    ...(column ? { column } : {}), ...(give ? { give } : {}), ...(label ? { label } : {}), ...(o.was?.shut ? { shut: true as const } : {}), by: o.by, at: o.at,
  };
}

// ---------------------------------------------------------------- filling one in

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const answer = (a: FormAsk, answers: Answers): string => {
  const v = (answers[a.id] ?? "").trim();
  if (a.kind === "line") return line(v, a.need ? TITLE_MAX : LONG_MAX);
  if (a.kind === "choice") return a.choices?.includes(v) ? v : "";
  if (a.kind === "date" || a.kind === "due") return DAY.test(v) ? v : "";
  return a.kind === "yes" ? (v === YES ? YES : "") : v.slice(0, LONG_MAX);
};
/** What still stops these answers from being sent, by question. */
export function answerProblems(form: Pick<FormEntry, "asks">, answers: Answers, today: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const a of form.asks) {
    const v = answer(a, answers);
    if (a.need && !v) out[a.id] = a.kind === "choice" ? "Pick one." : a.kind === "date" || a.kind === "due" ? "Pick a date." : "This one needs an answer.";
    else if (a.kind === "due" && v && v < today) out[a.id] = "This day has passed. Pick another.";
  }
  return out;
}
/** What was answered besides the title, as the task's notes: they are plain text on the Board, so each answer stands under its question. */
export function answersText(form: Pick<FormEntry, "name" | "asks">, answers: Answers): string {
  const parts = form.asks.slice(1).flatMap((a) => {
    const v = answer(a, answers);
    if (a.kind === "yes") return [`${a.label}\n${v ? "Yes" : "No"}`];
    return v ? [`${a.label}\n${a.kind === "date" || a.kind === "due" ? dueWords(v) : v}`] : [];
  });
  return [...parts, `Asked with the form “${form.name}”.`].join("\n\n");
}
/** The task these answers make on a board as it is now, and in words what the form named that is not there any more. */
export function requestTask(form: FormEntry, answers: Answers, b: { columns: readonly Named[]; people: readonly Pick<Person, "id" | "name">[] }): { task: NewTask; column: Named | undefined; give: Named | undefined } {
  const [first] = form.asks, dueAsk = form.asks.find((a) => a.kind === "due"), due = dueAsk ? answer(dueAsk, answers) : "";
  const column = b.columns.find((c) => c.id === form.column?.id) ?? b.columns[0], give = b.people.find((p) => p.id === form.give?.id), to = give && userAddress(give.id);
  const labels = [form.label ?? "", ...form.asks.flatMap((a) => (a.tag ? [answer(a, answers)] : []))].map((l) => [...l].slice(0, TAG_MAX).join("").trim()).filter((l, i, all) => l && all.findIndex((x) => x.toLowerCase() === l.toLowerCase()) === i).slice(0, MOST_TAGS);
  return {
    task: {
      title: first ? answer(first, answers) : "", notes: answersText(form, answers), ...(column ? { column: column.id } : {}),
      ...(to ? { assignee: to } : {}), ...(due ? { due } : {}), ...(labels.length ? { labels } : {}),
    },
    column, give,
  };
}
export const tooLong = (notes: string): string => (notes.length > NOTES_MAX ? `Your answers are ${(notes.length - NOTES_MAX).toLocaleString()} characters longer than a task can hold. Shorten them, or link to a document.` : "");

// ---------------------------------------------------------------- words

export const asksWords = (n: number): string => (n === 1 ? "1 question" : `${n} questions`);
/** "3 questions · Goes to To do · Given to Priya", for a form in the list. */
export function formWords(f: FormEntry, b: { columns: readonly Named[]; people: readonly Pick<Person, "id" | "name">[] }): string {
  const column = b.columns.find((c) => c.id === f.column?.id) ?? b.columns[0], give = b.people.find((p) => p.id === f.give?.id);
  return [asksWords(f.asks.length), column && `Goes to ${column.name}`, give && `Given to ${give.name}`].filter(Boolean).join(" · ");
}
/** Who will read what somebody writes in a form. `place`: the board's project or workspace. */
export const seenBy = (place: string): string =>
  `Everyone who can open ${place ? `the ${place} board` : "this board"} will see your answers, guests and view-only people included. Nobody else will.`;

export const FORMS_FULL = `There are ${MAX_FORMS} forms here, as many as Board keeps. Remove one first.`;
export const FORMS_OFFLINE = "You are offline. Forms can be changed when you are back online.";
export const FORMS_LOOK_ONLY = "You can only view this board now, so its forms stay as they are.";
export const FORM_GONE = "That form is not here any more.";
export const FORM_CHANGED = "Somebody changed this form meanwhile, so yours was not saved over it. Open it again to see theirs.";
export const FORM_NOT_SENT = "Your request was not sent.";
export const FORM_MOVED_ON = "This form or its board was changed while it was open, so your request was not sent yet. Check your answers, then send it.";
export const FORM_FAILED = "The form was not changed. Check your connection and try again.";
