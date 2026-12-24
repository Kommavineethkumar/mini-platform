// Action items (Labs: Creative `labsActionItems`). Any card in a session can become an action item: who does it and by
// when. Everyone in the session sees the stamp land on the card, anyone can take one that has no owner yet ("I'll take
// it"), and the action items go to Mini's Tasks (the Board app) in one press, each a task that says which session it came
// from. The session keeps the task's id, so the card shows "In Tasks" and opens the task in Board.
//
// - One action item per card, under its own id (`ai:<card>`), written to the session's room like a vote: it is the
//   session's shared record, so the stamp, the tray and the wrap-up read the same thing.
// - Only who and when are kept, never anything else about a person: an owner is a session person's id and name.
// - Words on the card suggest the owner and the date ("Priya to send the deck by Friday"); the person can change both.
// - Sending is the person's own press, through the Board's own action (`teamboard.task.create.v1`), so the task is made as
//   them and Mini asks as it asks for any app. Two people pressing Send together: the first press writes who is sending,
//   and anyone else's Send leaves that item alone for a minute.
//
// Everything here is pure; ActionStamps.tsx draws it.
import type { Card, Entry, Item, Kind, Person } from "./model";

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

/** How long a press of Send holds an item for the person who pressed it. */
export const SENDING_HOLD_MS = 60_000;
/** A Board task's title holds 200 characters. */
export const TASK_TITLE_MAX = 200;
export const TASK_LABEL = "creative";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TASK_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isText = (x: unknown, max: number): x is string => typeof x === "string" && x.trim() !== "" && x.length <= max;
const isTime = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= 0;
const isPerson = (x: unknown): x is Person => isRecord(x) && Object.keys(x).length === 2 && isText(x.id, 256) && isText(x.name, 120);
const only = (x: Record<string, unknown>, keys: readonly string[]) => Object.keys(x).every((k) => keys.includes(k));

/** A real calendar day, written `YYYY-MM-DD`. */
export function isDay(x: unknown): x is string {
  if (typeof x !== "string" || !DAY.test(x)) return false;
  const [y, m, d] = x.split("-").map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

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

/**
 * The session's action items, oldest first, each with its card's words. An item whose card is gone is left out, so a
 * deleted card takes its action item with it. `cards` are the session's cards by id; without them, every item is listed
 * with no words (the wrap-up and other readers that only need who and when).
 */
export function actionsOf(entries: Iterable<Entry<Item>>, cards?: ReadonlyMap<string, Pick<Card, "text" | "lane">>): ActionView[] {
  const out: ActionView[] = [];
  for (const e of entries) {
    const v = e.value as unknown as ActionItem;
    if (v.t !== "todo" || e.id !== actionId(v.card)) continue;
    const c = cards?.get(v.card);
    if (cards && !c) continue;
    out.push({ id: e.id, card: v.card, text: c?.text ?? "", lane: c?.lane ?? "", owner: v.owner, due: v.due, task: v.task ?? null, sending: v.sending ?? null, item: v, at: v.at });
  }
  return out.sort((a, b) => a.at - b.at || (a.card < b.card ? -1 : a.card > b.card ? 1 : 0));
}

/** For the wrap-up and recap: each action item's owner, date and whether it is in Tasks. */
export function actionItemsOf(entries: Iterable<Entry<Item>>, cards?: ReadonlyMap<string, Pick<Card, "text" | "lane">>): { card: string; text: string; owner: Person | null; due: string | null; inTasks: boolean }[] {
  return actionsOf(entries, cards).map((a) => ({ card: a.card, text: a.text, owner: a.owner, due: a.due, inTasks: a.task !== null }));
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

// ---------------------------------------------------------------- days

/** `YYYY-MM-DD` of the local day of `at`. */
export function dayOf(at: number): string {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
const localDate = (day: string): Date => {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return new Date(y, m - 1, d, 12);
};
const plusDays = (day: string, n: number): string => {
  const d = localDate(day);
  d.setDate(d.getDate() + n);
  return dayOf(d.getTime());
};
const daysBetween = (from: string, to: string): number => Math.round((localDate(to).getTime() - localDate(from).getTime()) / 86_400_000);
/** 0 Sunday … 6 Saturday. */
const weekday = (day: string): number => localDate(day).getDay();
/** The next `wd` on or after `day` (`strict`: after). */
const nextWeekday = (day: string, wd: number, strict = false): string => {
  const n = (wd - weekday(day) + 7) % 7;
  return plusDays(day, n === 0 && strict ? 7 : n);
};

/** The quick dates the who-and-when card offers: today, tomorrow, this week's Friday (next week's on a weekend) and next Monday. */
export function quickDays(today: string): { day: string; label: string }[] {
  const friday = weekday(today) === 6 || weekday(today) === 0 ? nextWeekday(today, 5, true) : nextWeekday(today, 5);
  const out = [
    { day: today, label: "Today" },
    { day: plusDays(today, 1), label: "Tomorrow" },
    { day: friday, label: "This Friday" },
    { day: nextWeekday(today, 1, true), label: "Next week" },
  ];
  // Friday may be today or tomorrow: each day is offered once, with its plainest word.
  const seen = new Set<string>();
  return out.filter((d) => {
    if (seen.has(d.day)) return false;
    seen.add(d.day);
    return true;
  });
}

/** A due day in a few words: "Today", "Tomorrow", "Fri", "Dec 23", "Was due Dec 15". */
export function dueWords(due: string, today: string, locale?: string): string {
  const n = daysBetween(today, due);
  const date = localDate(due);
  const short = date.toLocaleDateString(locale, { month: "short", day: "numeric" });
  if (n < 0) return `Was due ${short}`;
  if (n === 0) return "Today";
  if (n === 1) return "Tomorrow";
  if (n < 7) return date.toLocaleDateString(locale, { weekday: "short" });
  return short;
}

/** The same day said in full, for a screen reader and a title: "Friday, December 20". */
export function dueLong(due: string, locale?: string): string {
  return localDate(due).toLocaleDateString(locale, { weekday: "long", month: "long", day: "numeric" });
}

const WEEKDAYS: Record<string, number> = { sun: 0, mon: 1, tue: 2, tues: 2, wed: 3, thu: 4, thur: 4, thurs: 4, fri: 5, sat: 6 };
const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };

/** A date a card's words name ("by Friday", "tomorrow", "next week", "end of the month", "Dec 20", "in 3 days"), or null. */
export function guessDue(text: string, today: string): string | null {
  const t = ` ${text.toLowerCase().replace(/[’']/g, "'")} `;
  if (/\b(today|tonight|eod|end of (the )?day)\b/.test(t)) return today;
  if (/\btomorrow\b/.test(t)) return plusDays(today, 1);
  const iso = t.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (iso && isDay(iso[1])) return iso[1] as string;
  const inN = t.match(/\bin (\d{1,2}|a|one|two|three) (day|days|week|weeks)\b/);
  if (inN) {
    const word = inN[1] as string;
    const n = word === "a" || word === "one" ? 1 : word === "two" ? 2 : word === "three" ? 3 : Number(word);
    return plusDays(today, (inN[2] as string).startsWith("week") ? n * 7 : n);
  }
  if (/\b(end of (the )?week|eow)\b/.test(t)) return weekday(today) === 6 || weekday(today) === 0 ? nextWeekday(today, 5, true) : nextWeekday(today, 5);
  if (/\bnext week\b/.test(t)) return nextWeekday(today, 1, true);
  if (/\b(end of (the )?month|eom)\b/.test(t)) {
    const d = localDate(today);
    return dayOf(new Date(d.getFullYear(), d.getMonth() + 1, 0, 12).getTime());
  }
  const md = t.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\.? (\d{1,2})(st|nd|rd|th)?\b/) ?? null;
  const dm = md ? null : t.match(/\b(\d{1,2})(st|nd|rd|th)? (jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\b/);
  const hit = md ? { month: md[1], day: md[2] } : dm ? { month: dm[3], day: dm[1] } : null;
  if (hit) {
    const month = MONTHS[hit.month as string] as number;
    const dayN = Number(hit.day);
    const year = Number(today.slice(0, 4));
    for (const y of [year, year + 1]) {
      const day = `${y}-${String(month).padStart(2, "0")}-${String(dayN).padStart(2, "0")}`;
      if (isDay(day) && daysBetween(today, day) >= -14) return day;
    }
    return null;
  }
  // A day's full name anywhere ("Friday"); a short one only after a word that sets a date ("by Fri"), as "sat" is a word.
  const wd = t.match(/\b(sun|mon|tues|wednes|thurs|fri|satur)day\b/) ?? t.match(/\b(?:by|on|before|this|next|until|till|due) (sun|mon|tues?|wed|thu(?:rs?)?|fri|sat)\b/);
  if (wd) {
    const key = (wd[1] as string).replace(/^wednes$/, "wed").replace(/^satur$/, "sat");
    const n = WEEKDAYS[key];
    if (n !== undefined) return /\bnext (sun|mon|tue|wed|thu|fri|sat)/.test(t) ? plusDays(nextWeekday(today, n, true), weekday(today) < n ? 7 : 0) : nextWeekday(today, n);
  }
  return null;
}

// ---------------------------------------------------------------- owners

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? "";

/**
 * Who a card's words name as the one doing it: "@Priya", "Priya to send…", "Priya will…", "Priya:"; "I'll…" or "I will…"
 * is the card's writer. Only someone in `people`, matched by full or first name, and only when one person matches.
 */
export function guessOwner(text: string, people: readonly Person[], writer?: Person | null): Person | null {
  const t = text.replace(/[’]/g, "'");
  if (writer && /^\s*(i'll|i will|i can|i'm on it|me\b)/i.test(t)) return writer;
  const named = (pattern: (name: string) => RegExp): Person | null => {
    const found = new Map<string, Person>();
    for (const p of people) {
      for (const n of new Set([p.name.trim(), firstName(p.name)])) {
        if (n.length >= 2 && pattern(escapeRe(n)).test(t)) found.set(p.id, p);
      }
    }
    return found.size === 1 ? ([...found.values()][0] as Person) : null;
  };
  return named((n) => new RegExp(`@${n}(?![\\w])`, "i"))
    ?? named((n) => new RegExp(`(^|[\\s(])${n}(?:'s)?\\s*(?::|to\\b|will\\b|takes\\b|owns\\b|is on\\b|handles\\b|does\\b)`, "i"));
}

/** A new action item for a card, with what its words suggest. */
export function newAction(card: Pick<Card, "text" | "by">, cardId: string, people: readonly Person[], by: Person, now: number): ActionItem {
  return { t: "todo", card: cardId, owner: guessOwner(card.text, people, card.by ?? null), due: guessDue(card.text, dayOf(now)), by, at: now };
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
    const about = [a.owner ? a.owner.name : "No one yet", a.due ? `by ${localDate(a.due).toLocaleDateString(locale, { month: "short", day: "numeric" })}` : "", a.task ? "in Tasks" : ""].filter((s) => s !== "");
    return `- ${a.text.replace(/\s+/g, " ").trim() || "A card"} (${about.join(", ")})`;
  });
  return `\n## Action items\n\n${lines.join("\n")}\n`;
}

// ---------------------------------------------------------------- Tasks

/** A person on the board, as `teamboard.project.people.v1` lists them. */
export interface BoardPerson { id: string; name: string; email?: string }

/** The board person an owner is: the same id, else the one person with the same name, else the one with the same first name. */
export function boardPersonOf(owner: Person, people: readonly BoardPerson[]): BoardPerson | null {
  const bare = (id: string) => id.replace(/^user:/, "");
  const byId = people.find((p) => bare(p.id) === bare(owner.id));
  if (byId) return byId;
  const name = owner.name.trim().toLowerCase();
  const same = people.filter((p) => p.name.trim().toLowerCase() === name);
  if (same.length === 1) return same[0] as BoardPerson;
  if (same.length > 1) return null;
  const first = firstName(name);
  const firsts = people.filter((p) => firstName(p.name.toLowerCase()) === first);
  return firsts.length === 1 ? (firsts[0] as BoardPerson) : null;
}

/** Where the action item came from, for the task's notes: the session and its day, and the card's words when they are long. */
export interface SessionRef { title: string; day: string }

/** The input for `teamboard.task.create.v1`. The owner goes in only when the board knows them; otherwise the notes say who. */
export function taskInput(a: Pick<ActionView, "text" | "owner" | "due">, from: SessionRef, people: readonly BoardPerson[] | null, locale?: string): {
  title: string; notes: string; labels: string[]; due?: string; assignee?: string;
} {
  const words = a.text.replace(/\r\n?/g, "\n").trim();
  const line = words.replace(/\s+/g, " ");
  const title = line.length > TASK_TITLE_MAX ? `${line.slice(0, TASK_TITLE_MAX - 1).trimEnd()}…` : line;
  const who = a.owner && people ? boardPersonOf(a.owner, people) : null;
  const notes = [
    `From the Creative session "${from.title}", ${localDate(from.day).toLocaleDateString(locale, { month: "short", day: "numeric", year: "numeric" })}.`,
    ...(a.owner && !who ? [`For ${a.owner.name}.`] : []),
    ...(title !== words ? ["", words] : []),
  ].join("\n");
  return { title, notes, labels: [TASK_LABEL], ...(a.due ? { due: a.due } : {}), ...(who ? { assignee: `user:${who.id.replace(/^user:/, "")}` } : {}) };
}

/** The words after a press of Send: "Sent 3 action items to Tasks.", with what did not go and why, in one line. */
export function sentText(sent: number, failed: number, unassigned: number): string {
  const parts: string[] = [];
  if (sent) parts.push(`Sent ${actionCount(sent)} to Tasks.`);
  if (unassigned) parts.push(unassigned === 1 ? "1 owner is not on the board, so the task says who it is for." : `${unassigned} owners are not on the board, so the tasks say who they are for.`);
  if (failed) parts.push(failed === 1 ? "1 could not be sent. Try again." : `${failed} could not be sent. Try again.`);
  return parts.join(" ");
}
