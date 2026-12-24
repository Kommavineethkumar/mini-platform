// "Send to…" in an answer's ⋯ menu (ui/SendPanel.tsx): what an answer can become in another app, worked out from its words. Which
// apps are here, the things to do it lists, the name a task made from it starts with, and what each hand-off carries. Pure.
//
// Only the words of the answer (or of the part the person selected), its own title and the sources that may leave with it go
// along, and the way back to the chat only when every run of the chat may share (`chatMayBeNamed`).
import { cutWords, plainWords, type InvokeResponse } from "@mini/sdk";
import type { IntentBack, IntentDataMap } from "@mini/types";
import { runMayShare } from "./run-card";
import type { ActionInfo, Conversation, Run } from "./types";

export const BOARD_APP = "dev.mini.teamboard";
export const SCHEDULE_APP = "dev.mini.schedule";
/** Board makes a task with this. */
export const TASK_CREATE = "teamboard.task.create.v1";
export const SEND_LIMITS = { tasks: 40, task: 300, taskTitle: 200 } as const;
/** Board keeps 10,000 characters of notes; the host takes 20,000 bytes of notes and 500 of a title, and a letter can be three. */
const NOTES_CHARS = 9_500, NOTES_BYTES = 19_500, TITLE_BYTES = 490;

const bytes = (s: string): number => new TextEncoder().encode(s).length;
const flat = (s: string): string => s.replace(/\s+/g, " ").trim();

// ---------------------------------------------------------------- which apps are here

/** Whether an app is installed and on here: its actions are listed only then. Undefined while the list is not known. */
export function appHere(actions: readonly Pick<ActionInfo, "appId">[] | undefined, app: string): boolean | undefined {
  return actions?.length ? actions.some((a) => a.appId === app) : undefined;
}

/** Whether another app may be given the way back to this chat: every run in it is on record and may share (no private tab, no Room). */
export function chatMayBeNamed(conv: Pick<Conversation, "items"> | undefined, runs: Readonly<Record<string, Run | undefined>> | undefined): boolean {
  return !!conv && (conv.items ?? []).every((i) => { const r = i.kind === "run" ? runs?.[i.runId] : undefined; return i.kind !== "run" || (!!r && runMayShare(r)); });
}
export const chatBack = (id: string): IntentBack => ({ view: "main", params: { conversationId: id } });

// ---------------------------------------------------------------- things to do

export interface Todo { text: string; done: boolean }

const FENCE = /^\s*(`{3,}|~{3,})/;
const HEADING = /^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/;
const ITEM = /^(\s*)(?:[-*+]|\d{1,9}[.)])\s+(?:\[([ xX])\]\s+)?(.*)$/;
/** What stands over a plain list that says what to do. "Steps" alone is not one: it is as often how something works. */
const TO_DO = /\b(?:to[- ]?dos?|things to do|what to do|(?:left|still) to do|action (?:items?|points?)|next steps?|follow[- ]?ups?|tasks?|checklist)\b/i;

interface Item { depth: number; box?: string; text: string; list: number; lead: string }

/** The list items of `md`, each with the words that stand over its list: the line just before it, or else its heading. */
function itemsOf(md: string): Item[] {
  const out: Item[] = [];
  let fence = "", heading = "", before = "", lead = "", list = 0, inList = false;
  for (const line of md.replace(/\r\n?/g, "\n").split("\n")) {
    const mark = FENCE.exec(line)?.[1];
    if (fence) { if (mark?.[0] === fence[0] && mark && mark.length >= fence.length) fence = ""; continue; }
    if (mark) { fence = mark; inList = false; before = ""; continue; }
    if (!line.trim()) continue;
    const head = HEADING.exec(line), item = head ? null : ITEM.exec(line), last = out[out.length - 1];
    if (head) { heading = plainWords(head[1] ?? ""); before = ""; inList = false; }
    else if (item) {
      if (!inList) { list++; lead = before || heading; inList = true; }
      const text = flat(plainWords(item[3] ?? ""));
      if (/[\p{L}\p{N}]/u.test(text)) out.push({ depth: item[1]?.length ?? 0, ...(item[2] ? { box: item[2] } : {}), text, list, lead });
    } else if (inList && last && /^\s{2,}\S/.test(line)) last.text = flat(`${last.text} ${plainWords(line)}`);
    else { before = plainWords(line); inList = false; }
  }
  return out;
}

/** An item the person selected, whole or in part. What the page writes after it (a source's number) is no matter. */
const pickedIn = (lines: readonly string[]) => (i: Item): boolean => lines.some((l) => (l.length > 2 && i.text.includes(l)) || l.startsWith(i.text));

/**
 * The things to do an answer lists, at most 40: its ticked and unticked boxes, or else the items under words like "Next steps". In a
 * part the person selected, any list of two or more is one, since they chose it. Fewer than two still to do is no list.
 */
export function todosIn(md: string, picked?: string): Todo[] {
  const lines = picked?.split("\n").map(flat).filter(Boolean);
  const all = itemsOf(md), items = lines ? all.filter(pickedIn(lines)) : all;
  const top = (list: readonly Item[]) => list.filter((i) => i.depth === Math.min(...list.filter((x) => x.list === i.list).map((x) => x.depth)));
  const boxes = items.filter((i) => i.box), named = boxes.length ? boxes : top(items.filter((i) => TO_DO.test(i.lead)));
  const found = named.length || !lines ? named : top(items);
  const todos = found.slice(0, SEND_LIMITS.tasks).map((i) => ({ text: cutWords(i.text, SEND_LIMITS.task), done: !!i.box && i.box !== " " }));
  return todos.filter((t) => !t.done).length > 1 ? todos : [];
}

// ---------------------------------------------------------------- one task

/** What a task made from these words is called to begin with: their first line that says something. */
export function taskTitle(text: string): string {
  let fence = false;
  for (const line of text.split("\n")) {
    if (FENCE.test(line)) { fence = !fence; continue; }
    const words = fence ? "" : flat(plainWords(HEADING.exec(line)?.[1] ?? ITEM.exec(line)?.[3] ?? line.replace(/^\s*>\s?/, "")));
    if (/[\p{L}\p{N}]/u.test(words)) return cutWords(words, SEND_LIMITS.taskTitle);
  }
  return "";
}

/** `write` cut to what a task's notes hold. It is asked for the text in at most so many characters, sources and all. */
export function taskNotes(write: (max: number) => string): string {
  let max = NOTES_CHARS, notes = write(max);
  for (let size = bytes(notes); size > NOTES_BYTES; size = bytes(notes)) { max = Math.floor((max * NOTES_BYTES) / size) - 1; notes = write(max); }
  return notes.replace(/[\ud800-\udbff]$/, "").trim();
}

/** `create.task`: the title as the person left it, and the answer as its notes when it says more than the title. */
export function taskShare(title: string, notes: string, back?: IntentBack): { intent: "create.task"; data: IntentDataMap["create.task"] } {
  const name = flat(title), fits = bytes(name) <= TITLE_BYTES ? name : cutWords(name, 160);
  return { intent: "create.task", data: { title: fits, ...(notes && flat(plainWords(notes)) !== name ? { notes } : {}), ...(back ? { back } : {}) } };
}

/** `create.event`: Schedule opens with it filled in, and the person picks the time there. No time is guessed from the words. */
export function eventShare(title: string, notes: string, back?: IntentBack): { intent: "create.event"; data: IntentDataMap["create.event"] } {
  return { intent: "create.event", data: { ...taskShare(title, notes, back).data } };
}

// ---------------------------------------------------------------- several tasks

/** One line as Board takes it: a title it keeps whole, and the rest of a long one in the notes. */
export const taskInput = (text: string): { title: string; notes?: string } => {
  const title = cutWords(text, SEND_LIMITS.taskTitle);
  return title === text ? { title } : { title, notes: text };
};

/** `unsure`: nobody knows whether that task was made, so it must not be sent again unseen. */
export interface TasksMade { /** The tasks Board made, in order. */ ids: string[]; failed?: { why: string; unsure: boolean } }
/** Codes that say the call was turned down, so nothing was made. After any other the task may be on the board all the same. */
const REFUSED = new Set(["request_denied", "request_expired", "denied_by_rule", "forbidden", "unauthenticated", "invalid_input", "not_found", "conflict", "capability_not_granted", "capability_not_declared"]);
function failure(e: unknown, text: string): NonNullable<TasksMade["failed"]> {
  const { code, message } = (typeof e === "object" && e !== null ? e : {}) as { code?: unknown; message?: unknown };
  const words = typeof message === "string" ? flat(message.replace(/^(?:Error|worker_error):\s*/i, "")).slice(0, 300) : "", why = words && !/[.?!]$/.test(words) ? `${words}.` : words;
  if (REFUSED.has(String(code))) return { why: why || "Board did not take it.", unsure: false };
  return { why: [code === "worker_error" ? why : "Mini could not hear back from Board.", `Look there before you make “${cutWords(text, 60)}” again.`].filter(Boolean).join(" "), unsure: true };
}

/** Make the tasks one after another, in their order. It stops at the first that is not surely made, or when asked to. Never throws. */
export async function makeTasks(texts: readonly string[], make: (input: { title: string; notes?: string }) => Promise<InvokeResponse>, o: { stop: () => boolean; step?: (n: number) => void }): Promise<TasksMade> {
  const ids: string[] = [];
  for (const [n, text] of texts.entries()) {
    if (o.stop()) break;
    o.step?.(n);
    try {
      const r = await make(taskInput(text)), id = r.status === "ok" ? (r.output as { task?: { id?: unknown } } | null)?.task?.id : undefined;
      if (typeof id !== "string" || !id) return { ids, failed: failure(r.status === "denied" ? r.error : undefined, text) };
      ids.push(id);
    } catch (e) { return { ids, failed: failure(e, text) }; }
  }
  return { ids };
}
