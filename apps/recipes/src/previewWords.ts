// What a preview says (ui/Practice.tsx draws it, practice.ts goes through the steps): one line for the whole of it, "Would write
// 1 note and move 12 files. Nothing has changed yet.", and for a step that did not run, what it would write as it would read,
// with ids and the rest kept for its details. Pure.
import { type Recipe, type SideEffect, BOT_TRIGGER } from "./core";
import { type ListedAction, type PracticeAgent, type PracticeStep, listedOf, practiceRight } from "./practice";
import { Mixed, keyWords, secretKey } from "./readable";
import { namesOfItems } from "./runEach";

/** A step that goes over several things says how many. */
export type PreviewStep = PracticeStep & { times?: number };

/** What an action does, around its count: `["write", "note", "notes"]` reads "write 1 note", "write 3 notes". */
type Does = readonly [before: string, one: string, many: string, after?: string];
const DOES: Readonly<Record<string, Does>> = {
  "notes.create.v1": ["write", "note", "notes"], "notes.append.v1": ["add to", "note", "notes"], "notes.update.v1": ["change", "note", "notes"],
  "notes.copy.v1": ["make", "new note", "new notes", "from it"], "notes.delete.v1": ["move", "note", "notes", "to Trash"], "notes.restore.v1": ["bring back", "note", "notes"], "notes.import.v1": ["import", "note", "notes"],
  "files.write.v1": ["write", "file", "files"], "files.create.v1": ["write", "file", "files"], "editor.write.v1": ["write", "file", "files"],
  "files.move.v1": ["move", "file", "files"], "files.copy.v1": ["make", "copy", "copies"], "files.write.many.v1": ["write", "file", "files"], "files.rename.v1": ["rename", "file", "files"],
  "files.trash.v1": ["move", "file", "files", "to Trash"], "files.folder.create.v1": ["make", "folder", "folders"], "files.tidy.apply.v1": ["tidy", "folder", "folders"],
  "files.bookmark.add.v1": ["bookmark", "folder", "folders"], "files.checkpoint.create.v1": ["keep a copy of", "file", "files"],
  "browser.bookmark.add.v1": ["add", "bookmark", "bookmarks"], "browser.open.v1": ["open", "page", "pages"], "browser.navigate.v1": ["open", "page", "pages"],
  "teamboard.task.create.v1": ["add", "task", "tasks", "to the board"], "teamboard.task.update.v1": ["change", "task", "tasks", "on the board"],
  "teamboard.task.comment.v1": ["comment on", "task", "tasks"], "teamboard.task.delete.v1": ["delete", "task", "tasks"],
  "focus.session.start.v1": ["start", "focus block", "focus blocks"],
  "flashcards.cards.add.v1": ["add", "flashcard", "flashcards"],
  "platform.notify.v1": ["show", "message", "messages"], "platform.reminder.set.v1": ["set", "reminder", "reminders"], "platform.git.commit.v1": ["make", "commit", "commits"],
  "platform.command.run.v1": ["run", "program", "programs"], "platform.command.online.v1": ["run", "program", "programs", "with the internet"], "platform.command.outside.v1": ["run", "program", "programs", "with full access to this computer"], "platform.web.fetch.v1": ["fetch", "web address", "web addresses"], "platform.model.ask.v1": ["ask an AI model", "question", "questions"],
  [BOT_TRIGGER]: ["start", "bot", "bots"],
};
const OTHER: Readonly<Record<SideEffect | "unknown", Does>> = {
  none: ["do", "more thing", "more things"], local: ["change", "more thing", "more things", "in Mini"], external: ["send", "thing", "things", "outside Mini"],
  destructive: ["delete or replace", "thing", "things"], unknown: ["do", "more thing", "more things"],
};

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v) && !(v instanceof Mixed);

/**
 * How many things a step works on: as it says, else the one list it is given, else one. Null when it goes over a list that is
 * not known yet. A step that goes through a list says so in its `why` ("It would do this for 12 things: …", practice.ts).
 */
function countOf(s: PreviewStep): number | null {
  if (typeof s.times === "number" && Number.isInteger(s.times) && s.times >= 0) return s.times;
  const said = /\bdo this for (\d{1,6}) things?\b/.exec(s.why)?.[1];
  if (said) return Number(said);
  if (/\bdo this once for each\b/.test(s.why)) return null;
  const lists = isRecord(s.input) ? Object.entries(s.input).filter(([k, v]) => Array.isArray(v) && /^(files|paths|notes|items|ids|tasks|cards)$/.test(k)) : [];
  const only = lists.length === 1 ? lists[0]?.[1] : undefined;
  return Array.isArray(only) ? Math.max(only.length, 1) : 1;
}

/** "A", "A and B", "A, B and C". */
const andList = (l: readonly string[]): string => (l.length < 2 ? l.join("") : `${l.slice(0, -1).join(", ")} and ${l[l.length - 1]}`);

/** What a tidy would move, from the plan a step before it made. */
function planOf(s: PreviewStep, all: readonly PreviewStep[]): { files: number; folders: number } | undefined {
  if (s.action !== "files.tidy.apply.v1" || !isRecord(s.input)) return undefined;
  const digest = s.input.expectedDigest;
  const plan = all.find((p) => p.action === "files.tidy.plan.v1" && isRecord(p.output) && typeof digest === "string" && p.output.digest === digest)?.output;
  return isRecord(plan) && typeof plan.count === "number" && Array.isArray(plan.groups) ? { files: plan.count, folders: plan.groups.length } : undefined;
}

/** "write 1 note and move 12 files", the same kinds of work counted together, in the order they come. */
function workOf(steps: readonly PreviewStep[], sideOf: (action: string) => SideEffect | "unknown", all: readonly PreviewStep[]): string {
  const kinds = new Map<string, { does: Does; n: number | null }>();
  for (const s of steps) {
    const input = isRecord(s.input) ? s.input : {};
    const tidy = planOf(s, all);
    if (tidy) { kinds.set(`tidy ${kinds.size}`, { does: ["move", "file", "files", `into ${tidy.folders === 1 ? "1 folder" : `${tidy.folders} folders`}`], n: tidy.files }); continue; }
    const does = s.action === "notes.delete.v1" && input.permanent === true ? (["delete", "note", "notes", "for good"] as const)
      : s.action === "notes.append.v1" && input.replace === true ? (["update", "note", "notes"] as const) : DOES[s.action] ?? OTHER[sideOf(s.action)];
    const key = does.join("|");
    const n = countOf(s), before = kinds.has(key) ? (kinds.get(key)?.n ?? null) : 0;
    kinds.set(key, { does, n: n === null || before === null ? null : before + n });
  }
  return andList([...kinds.values()].map(({ does: [before, one, many, after], n }) => `${before} ${n === null ? many : `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`}${after ? ` ${after}` : ""}`));
}

/** The steps with those of a recipe that one runs in its place. One that would run for several things counts its steps as often. */
export function throughAll(steps: readonly PreviewStep[]): PreviewStep[] {
  return steps.flatMap((s) => {
    if (!s.inside) return [s];
    const times = countOf(s), inner = throughAll(s.inside);
    // What it is for each thing is not known when the list is not.
    return [...inner.map((x) => (times === 1 || x.fate !== "held" ? x : times === null ? { ...x, why: "do this once for each" } : { ...x, times: (countOf(x) ?? 1) * times })), ...(s.insideAgent ? [{ ...s, fate: "todo" as const, inside: undefined }] : [])];
  });
}

/** The whole preview in a line or two of plain words. */
export function previewLine(given: readonly PreviewStep[], agent: PracticeAgent | null, stopped: boolean, actions: readonly ListedAction[] = []): string {
  const list = listedOf(actions);
  const sideOf = (a: string) => list.get(a)?.side ?? "unknown";
  const steps = throughAll(given);
  const by = (...f: PreviewStep["fate"][]) => steps.filter((s) => f.includes(s.fate));
  const work = workOf(by("held"), sideOf, steps), asked = workOf(by("asks"), sideOf, steps);
  const agentToo = !!agent?.reached || steps.some((s) => s.insideAgent);
  const out: string[] = [];
  if (work) out.push(`Would ${work}${agentToo ? ", then ask Mini’s agent to do the rest" : ""}.`);
  if (asked) out.push(`${work ? "It would also" : "Would"} ${asked}, once you say yes.`);
  if (!work && agentToo) out.push(asked || by("read").length ? "Then it would ask Mini’s agent to do the rest." : "Would ask Mini’s agent to do it.");
  const later = by("waits", "screen").length, skipped = by("skipped").filter((s) => !s.quiet).length;
  // A step with nothing to do is only worth a word when it is all there is.
  if (!out.length && !agentToo && by("skipped").some((s) => s.quiet)) out.push("There is nothing to do now.");
  const stops = given.findIndex((s) => throughAll([s]).some((x) => (x.fate === "missing" || x.fate === "failed") && !x.carried));
  if (!out.length && !later && !skipped && stops < 0 && !stopped) out.push("Would only read.");
  const questions = by("question").length;
  if (questions) out.push(`It would stop to ask you ${questions === 1 ? "a question" : `${questions} questions`} on the way.`);
  if (later) out.push(`${later === 1 ? "1 step" : `${later} steps`} can only be seen in a real run.`);
  if (skipped) out.push(`${skipped === 1 ? "1 step" : `${skipped} steps`} would be skipped.`);
  if (stops >= 0) out.push(`It would stop at step ${stops + 1}.`);
  return [...(stopped ? ["You stopped the preview."] : []), ...out, "Nothing has changed yet."].join(" ");
}

// ---------------------------------------------------------------- what one step would write

const TEXT_KEYS = ["text", "content", "markdown", "body", "message", "prompt"] as const;
const isText = (v: unknown): v is string | Mixed => v instanceof Mixed || (typeof v === "string" && v.trim() !== "");
const isId = (key: string) => keyWords(key).some((w) => ["id", "ids", "expected", "digest", "revision", "hash", "sha256", "key", "kin", "event"].includes(w));

export interface WouldWrite {
  /** What it would write or send, as it would read. */
  text?: string | Mixed;
  /** The rest that says something to a person: a title, a path, where to. */
  facts: Record<string, unknown>;
  /** There is more in its input than that. */
  more: boolean;
}

/** A step's input as what it would write, the few plain fields that go with it, and whether anything is left for its details. */
export function wouldWrite(input: unknown, names: Readonly<Record<string, string>> = {}): WouldWrite {
  if (!isRecord(input)) return { facts: {}, more: input !== undefined && input !== null };
  const at = TEXT_KEYS.find((k) => isText(input[k]) && !secretKey(k));
  const facts: Record<string, unknown> = {};
  // Files to write: the one there is as it would read, several by their names.
  const files = Array.isArray(input.files) && input.files.every((f) => isRecord(f) && (typeof f.name === "string" || f.name instanceof Mixed)) ? (input.files as Record<string, unknown>[]) : [];
  if (files.length && at === undefined) {
    const { files: _all, ...rest } = input;
    const [one] = files;
    const inside = files.length === 1 && isText(one?.content) ? { text: one.content } : {};
    const names = files.length === 1 ? { File: one?.name } : { Files: namesOfItems(files.map((f) => (typeof f.name === "string" ? f.name : "")), files.length) };
    const w = wouldWrite(rest);
    return { ...inside, facts: { ...w.facts, ...names }, more: true };
  }
  let more = false;
  for (const [k, v] of Object.entries(input)) {
    if (k === at || v === undefined || v === null || v === "") continue;
    if (typeof v === "string" && names[v] && isId(k)) facts[/task/i.test(k) ? "Task" : /event/i.test(k) ? "Event" : "Note"] = names[v];
    else if (isId(k) || typeof v === "boolean" || (typeof v === "object" && !(v instanceof Mixed) && !(Array.isArray(v) && v.every((x) => typeof x === "string")))) more = true;
    else facts[k] = v;
  }
  return { ...(at ? { text: input[at] as string | Mixed } : {}), facts, more };
}

export interface Found extends WouldWrite {
  /** What it found is a list, drawn as one. */
  list?: unknown[];
}

/**
 * What a step found, without the wrapping an app's answer comes in: the text of the one note it read, the list it was given.
 * `asked`: what it was given, which an answer that says it again ("Path: Downloads") doesn't have to.
 */
export function whatFound(output: unknown, asked?: unknown): Found {
  let v = output;
  for (let i = 0; i < 2 && isRecord(v); i++) {
    const inner = Object.entries(v).filter(([, x]) => x !== undefined && x !== null);
    const only = inner.length === 1 ? inner[0]?.[1] : undefined;
    if (!isRecord(only)) break;
    v = only;
  }
  if (typeof v === "string") return { text: v, facts: {}, more: false };
  if (Array.isArray(v)) return { list: v, facts: {}, more: false };
  if (!isRecord(v)) return { facts: {}, more: false };
  const w = wouldWrite(v);
  const lists = Object.entries(v).filter(([, x]) => Array.isArray(x));
  if (w.text === undefined && lists.length === 1) return { list: lists[0]?.[1] as unknown[], facts: {}, more: true };
  // A yes or no and the times are for the details; so is a title the text opens with.
  // With words of its own, a list of the same things and the days it looked at are for the details too.
  // So is what the text says already, and a longer text beside it.
  const said = w.text !== undefined, words = typeof w.text === "string" ? w.text : "";
  const facts = Object.fromEntries(Object.entries(w.facts).filter(([k, x]) => !(said && (Array.isArray(x) || (typeof x === "string" && (/^\d{4}-\d{2}-\d{2}/.test(x) || x.includes("\n") || (words !== "" && words.includes(x)))))) && typeof x !== "boolean" && typeof x !== "number" && k !== "kind" && !(isRecord(asked) && k in asked) && !(k === "title" && typeof x === "string" && typeof w.text === "string" && w.text.trimStart().replace(/^#+\s*/, "").startsWith(x))));
  return { ...(w.text !== undefined ? { text: w.text } : {}), facts, more: true };
}

/** Is there something to look at before running: a step that would change something? Not known before the host's list is, so not then. */
export function changesSomething(recipe: Pick<Recipe, "steps">, actions: readonly ListedAction[]): boolean {
  const list = listedOf(actions);
  return recipe.steps.some((s) => { const l = list.get(s.action); return !!l && practiceRight(s.action, l) === "held"; });
}
