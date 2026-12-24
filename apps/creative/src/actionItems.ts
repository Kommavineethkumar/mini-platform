// Action items (Labs: Creative `labsActionItems`). Any card in a session can become an action item: who does it and by
// when. Everyone in the session sees the stamp land on the card, anyone can take one that has no owner yet ("I'll take
// it"), and the action items go to Mini's Tasks (the Board app) in one press, each as its card's one task (cardTasks.ts), the same
// that Make a task makes: a card that has a task already is in Tasks, and is not sent again.
//
// - One action item per card, under its own id (`ai:<card>`), written to the session's room like a vote: it is the
//   session's shared record, so the stamp, the tray and the wrap-up read the same thing.
// - Only who and when are kept, never anything else about a person: an owner is a session person's id and name.
// - Words on the card suggest the owner and the date (whoWhen.ts); the person can change both.
// - Sending is the person's own press, through the Board's own action (`teamboard.task.create.v1`), so the task is made as
//   them and Mini asks as it asks for any app. Two people pressing Send together: the first takes the card's place, and
//   anyone else's Send leaves that item alone.
// - Before the two were one, an item kept its own `task` and who was `sending` it. Both are still read, and no longer written.
//
// Everything here is pure; ActionStamps.tsx draws it.
import type { CardTask } from "./cardTaskItems";
import type { Card, Entry, Item, Kind, Person } from "./model";
import { dayMonth, dayOf, dueOf, guessOwner, isDay } from "./whoWhen";

export const ACTION_ITEMS_SETTING = "labsActionItems";

export function actionItemsLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[ACTION_ITEMS_SETTING] === true;
}

/** Where a card's action item lives in the session's room. */
export const ACTION_PREFIX = "ai:";
export const actionId = (card: string): string => `${ACTION_PREFIX}${card}`;

/** The task the action item became in Tasks, and who sent it there. */
export interface SentTask { id: string; by: Person; at: number }
/** Someone pressed Send and the task is being made. */
export interface Sending { by: Person; at: number }

/** A card's action item. `owner` null is "no one yet"; `due` null is "no date"; a day is `YYYY-MM-DD`. */
export interface ActionItem {
  t: "todo"; card: string; owner: Person | null; due: string | null; by: Person; at: number;
  task?: SentTask | null; sending?: Sending | null;
}

/** How long a press of Send holds an item for the person who pressed it: as long as it holds the card's place (cardTasks.ts). */
export const SENDING_HOLD_MS = 2 * 60_000;
export const TASK_LABEL = "creative";

const TASK_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isText = (x: unknown, max: number): x is string => typeof x === "string" && x.trim() !== "" && x.length <= max;
const isTime = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= 0;
const isPerson = (x: unknown): x is Person => isRecord(x) && Object.keys(x).length === 2 && isText(x.id, 256) && isText(x.name, 120);
const only = (x: Record<string, unknown>, keys: readonly string[]) => Object.keys(x).every((k) => keys.includes(k));

/** Why a value cannot be stored as an action item; null when it can. Only its own keys: nothing else rides along. */
export function actionProblem(x: Record<string, unknown>): string | null {
  if (!only(x, ["t", "card", "owner", "due", "by", "at", "task", "sending"])) return "The action item cannot be read.";
  if (!isText(x.card, 256)) return "The action item does not say which card it is for.";
  if (x.owner !== null && !isPerson(x.owner)) return "The action item's owner cannot be read.";
  if (x.due !== null && !isDay(x.due)) return "The action item's date cannot be read.";
  if (x.task !== undefined && x.task !== null) {
    const t = x.task;
    if (!isRecord(t) || !only(t, ["id", "by", "at"]) || typeof t.id !== "string" || !TASK_ID.test(t.id) || !isPerson(t.by) || !isTime(t.at)) return "Where the action item went in Tasks cannot be read.";
  }
  if (x.sending !== undefined && x.sending !== null) {
    const s = x.sending;
    if (!isRecord(s) || !only(s, ["by", "at"]) || !isPerson(s.by) || !isTime(s.at)) return "Who is sending the action item cannot be read.";
  }
  return null;
}

/** An action item lives under its card's own id, and that id holds nothing else. */
export function actionEntryProblem(id: string, value: unknown): string | null {
  const todo = isRecord(value) && value.t === "todo";
  if (todo !== id.startsWith(ACTION_PREFIX)) return todo ? "An action item has its own place in a session." : "This place holds an action item.";
  if (todo && id !== actionId((value as unknown as ActionItem).card)) return "An action item has its own place in a session.";
  return null;
}

/** An action item as the screen shows it: with the card's words, and whether it is in Tasks or on its way there. */
export interface ActionView {
  id: string; card: string; text: string; lane: string; owner: Person | null; due: string | null;
  task: SentTask | null; sending: Sending | null; item: ActionItem; at: number;
}

/** The cards' tasks, as the session has them (CardTask.tsx). `gone`: the Board says for certain that it was deleted. */
export interface CardsTasks { task(card: string): CardTask | undefined; gone(task: string): boolean }

/**
 * The session's action items, oldest first, each with its card's words. An item whose card is gone is left out, so a
 * deleted card takes its action item with it. `cards` are the session's cards by id; without them, every item is listed
 * with no words (the wrap-up and other readers that only need who and when). `tasks`: what the cards' tasks are, so an
 * item whose card has one is in Tasks, and one whose own task was deleted on the Board is not.
 */
export function actionsOf(entries: Iterable<Entry<Item>>, cards?: ReadonlyMap<string, Pick<Card, "text" | "lane">>, tasks?: CardsTasks): ActionView[] {
  const out: ActionView[] = [];
  for (const e of entries) {
    const v = e.value as unknown as ActionItem;
    if (v.t !== "todo" || e.id !== actionId(v.card)) continue;
    const c = cards?.get(v.card);
    if (cards && !c) continue;
    const own = v.task && !tasks?.gone(v.task.id) ? v.task : null, link = tasks?.task(v.card);
    const task = own ?? (link?.state === "made" ? { id: link.task, by: link.by, at: link.at } : null);
    const sending = link?.state === "making" ? { by: link.by, at: link.at } : v.sending ?? null;
    out.push({ id: e.id, card: v.card, text: c?.text ?? "", lane: c?.lane ?? "", owner: v.owner, due: v.due, task, sending, item: v, at: v.at });
  }
  return out.sort((a, b) => a.at - b.at || (a.card < b.card ? -1 : a.card > b.card ? 1 : 0));
}

/** Whether a card reads as an action without being one yet: labelled Action, or in a meeting's Actions lane. */
export function looksLikeAction(card: Pick<Card, "label" | "lane">, kind: Kind): boolean {
  return card.label === "action" || (kind === "meeting" && card.lane === "actions");
}

/** Whether someone else's press of Send still holds this item at `now`. */
export function heldBy(a: Pick<ActionView, "sending" | "task">, me: string, now: number): Person | null {
  if (a.task || !a.sending || a.sending.by.id === me) return null;
  return now - a.sending.at < SENDING_HOLD_MS && a.sending.at <= now + SENDING_HOLD_MS ? a.sending.by : null;
}

/** The items a press of "Send to Tasks" sends: not in Tasks yet, and not on their way there from someone else. */
export function toSend(actions: readonly ActionView[], me: string, now: number): ActionView[] {
  return actions.filter((a) => !a.task && !heldBy(a, me, now));
}

/** A new action item for a card, with what its words suggest. */
export function newAction(card: Pick<Card, "text" | "by" | "at">, cardId: string, people: readonly Person[], by: Person, now: number): ActionItem {
  return { t: "todo", card: cardId, owner: guessOwner(card.text, people, card.by ?? null), due: dueOf(card, dayOf(now)), by, at: now };
}

/** The people an owner can be: this person first, then everyone here and everyone who wrote a card, each once. */
export function ownerChoices(me: Person, here: readonly Person[], writers: readonly Person[], max = 8): Person[] {
  const out = new Map<string, Person>([[me.id, me]]);
  for (const p of [...here, ...writers]) if (p.id && p.name && !out.has(p.id)) out.set(p.id, { id: p.id, name: p.name });
  return [...out.values()].slice(0, max);
}

/** The action items gathered by who does them: people by name (this person first), then "No one yet". */
export function byOwner(actions: readonly ActionView[], me: string): { owner: Person | null; items: ActionView[] }[] {
  const groups = new Map<string, { owner: Person | null; items: ActionView[] }>();
  for (const a of actions) {
    const key = a.owner ? a.owner.id : "";
    const g = groups.get(key) ?? { owner: a.owner, items: [] };
    g.items.push(a);
    groups.set(key, g);
  }
  return [...groups.values()].sort((a, b) => {
    if (!a.owner || !b.owner) return a.owner ? -1 : b.owner ? 1 : 0;
    if (a.owner.id === me || b.owner.id === me) return a.owner.id === me ? -1 : 1;
    return a.owner.name.localeCompare(b.owner.name);
  });
}

/** "1 action item", "3 action items". */
export const actionCount = (n: number): string => (n === 1 ? "1 action item" : `${n} action items`);

/** What the tray says about where the items are: "2 in Tasks", "All in Tasks", "" when none is. */
export function inTasksText(actions: readonly ActionView[]): string {
  const sent = actions.filter((a) => a.task).length;
  if (!sent) return "";
  return sent === actions.length ? "All in Tasks" : `${sent} in Tasks`;
}

/**
 * The action items as the recap's copied summary and saved file give them, after the lanes: what, who, by when and
 * whether it is in Tasks. Names, never "You", since the summary is read by people who were not there.
 */
export function actionItemsText(actions: readonly Pick<ActionView, "text" | "owner" | "due" | "task">[], locale?: string): string {
  if (actions.length === 0) return "";
  const lines = actions.map((a) => {
    const about = [a.owner ? a.owner.name : "No one yet", a.due ? `by ${dayMonth(a.due, locale)}` : "", a.task ? "in Tasks" : ""].filter((s) => s !== "");
    return `- ${a.text.replace(/\s+/g, " ").trim() || "A card"} (${about.join(", ")})`;
  });
  return `\n## Action items\n\n${lines.join("\n")}\n`;
}

/** The words after a press of Send: "Sent 3 action items to Tasks.", with what did not go and `why`, in one line. `taken`: someone else was first. */
export function sentText(sent: number, failed: number, unassigned: number, taken = 0, why = "Try again."): string {
  const parts: string[] = [];
  if (sent) parts.push(`Sent ${actionCount(sent)} to Tasks.`);
  if (unassigned) parts.push(unassigned === 1 ? "1 owner is not on the board, so the task says who it is for." : `${unassigned} owners are not on the board, so the tasks say who they are for.`);
  if (taken) parts.push(`Someone else was first with ${taken === 1 ? "1 card" : `${taken} cards`}.`);
  if (failed) parts.push(`${failed} could not be sent. ${why}`);
  return parts.join(" ");
}
