// "Send to…" in an answer's ⋯ menu (ui/SendPanel.tsx): which apps are here, the things to do an answer lists, and whether its chat may be
// named in another app. Pure.
import { cutWords, plainWords } from "@mini/sdk";
import { runMayShare } from "./run-card";
import type { ActionInfo, Conversation, Run } from "./types";

export const BOARD_APP = "dev.mini.teamboard";
export const SCHEDULE_APP = "dev.mini.schedule";
export const SEND_LIMITS = { tasks: 40, task: 300 } as const;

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
