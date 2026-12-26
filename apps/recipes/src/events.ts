// "When something happens" (docs/design/cross-app-flow.md, "Apps to Recipes"): the events Mini's own apps really send to
// `recipes.trigger.event.v1`, in words, what each one carries, and how an answer of a recipe is filled from it. Pure: no imports
// but types, so the worker, the views and the tests share it.
import type { RecipeInput } from "./core";

/** What an event carries that an answer can be filled from: the payload's key, and the kinds of answer it fits. */
export interface EventThing {
  key: string;
  types: readonly RecipeInput["type"][];
  /** After "Use": "the page that was bookmarked". */
  use: string;
  /** The most characters of it, when that is not a name's (`TEXT_MAX`). Longer is left out: half an address opens nothing. */
  max?: number;
  /** It has several lines, which an answer that takes several keeps. In any other it is one line, cut like a name. */
  lined?: true;
  /** Not every one has it, so an answer that is not required stays empty without it. */
  maybe?: true;
  /**
   * The words of somebody outside Mini. A recipe gets them only where the person ticked it in Recipes: never suggested, never filled
   * in by a link, never turned on by an agent or another app (pageWords.ts).
   */
  ticked?: true;
}

export interface KnownEvent {
  /** The app that sends it. Nobody else's message counts as this event. */
  appId: string;
  app: string;
  /** In the list: "A page is bookmarked". */
  label: string;
  /** After "When": "a page is bookmarked". */
  when: string;
  /** After "because": "a page was bookmarked". */
  past: string;
  things: readonly EventThing[];
  /** What has to be on for it to happen, when something does. */
  needs?: string;
  /** Seconds between two runs unless the person says otherwise. */
  cooldown: number;
  /**
   * Actions that make this very event happen later, on their own time, so the app that sends it cannot tell who asked. A
   * recipe that may use one is refused for this event: it would start itself again.
   */
  causes?: readonly string[];
  /** Only an agent part makes it happen again: Recipes tells what its own steps did from what the person did (recordLook.ts). */
  byAgent?: true;
  /** Who made it happen, when that is not the person: a routine's quote says so, and the run is not taken as the person's own press. */
  from?: string;
  /** Each is a thing of its own (a bill, a trip): one that comes while a run is going, or waits for the person, has its turn after it. */
  turns?: true;
  /** No app tells of it: Recipes looks for it, about once an hour, while a routine waits for it (appLooks.ts). */
  looked?: true;
  /**
   * What it carries was written by somebody outside Mini, like a web page's name. The agent then sees it only in the quoted event,
   * never as words of its prompt, and none of it goes into a command.
   */
  outside?: true;
  /** One thing among several can make it happen, told apart by this part of it: each has a wait of its own. "for each page". */
  each?: { key: string; words: string };
}

const TITLE = (use: string): EventThing => ({ key: "title", types: ["text"], use });

/** Under one that Recipes looks for. */
const inTheMorning = (when: string): string => `Runs ${when}, from 8:00, while Mini is open.`;
const MOVES_TRIPS = ["trips.add.v1", "trips.update.v1", "trips.duplicate.v1", "trips.restore.v1", "trips.import.v1"];

/** A page the person watches in the Browser changed (pageChange.ts). */
export const PAGE_EVENT = "browser.page.changed";

/** Every event that is offered. Each one is sent by a build of Mini this one ships with. */
export const EVENTS: Readonly<Record<string, KnownEvent>> = {
  "bills.bill.added": {
    appId: "dev.mini.bills", app: "Bills", label: "You add a bill", when: "you add a bill", past: "a bill was added", cooldown: 0, turns: true,
    things: [TITLE("what the bill is called"), { key: "date", types: ["text"], use: "the day it is due next", maybe: true }],
  },
  "bills.bill.due": {
    appId: "dev.mini.bills", app: "Bills", label: "A bill is due tomorrow", when: "a bill is due tomorrow", past: "a bill was almost due", cooldown: 0, turns: true, looked: true,
    needs: inTheMorning("the day before"),
    things: [TITLE("what the bill is called"), { key: "date", types: ["text"], use: "the day it is due" }],
    causes: ["bills.add.v1", "bills.update.v1", "bills.resume.v1", "bills.restore.v1", "bills.import.v1"],
  },
  "browser.bookmarked": {
    appId: "dev.mini.browser", app: "Browser", label: "A page is bookmarked", when: "a page is bookmarked", past: "a page was bookmarked", cooldown: 60,
    things: [{ key: "url", types: ["url", "text"], use: "the page that was bookmarked" }, TITLE("what the page is called")],
  },
  [PAGE_EVENT]: {
    appId: "dev.mini.browser", app: "Browser", label: "A page you watch changes", when: "a page you watch changes", past: "a page you watch changed", cooldown: 600,
    needs: "Runs while Mini is open. What changed while it was closed counts once, at the next look.",
    things: [
      { key: "url", types: ["url", "text"], use: "the page that changed", max: 2000 }, TITLE("what the page is called"),
      { key: "news", types: ["text"], use: "what is new on the page", maybe: true, ticked: true }, { key: "was", types: ["text"], use: "what it said before", maybe: true, ticked: true },
      { key: "price", types: ["text"], use: "the new price", maybe: true, ticked: true }, { key: "date", types: ["text"], use: "the day that the news names", maybe: true, ticked: true },
      { key: "lines", types: ["text"], use: "every line that changed, new and gone", maybe: true, ticked: true, lined: true },
      { key: "added", types: ["text"], use: "the lines that are new", maybe: true, ticked: true, lined: true }, { key: "removed", types: ["text"], use: "the lines that are gone", maybe: true, ticked: true, lined: true },
    ],
    outside: true, each: { key: "watchId", words: "for each page" },
  },
  "focus.session.ended": {
    appId: "dev.mini.focus", app: "Focus", label: "A focus block ends", when: "a focus block ends", past: "a focus block ended", cooldown: 60,
    things: [TITLE("what the focus block was called"), { key: "minutes", types: ["text"], use: "how many minutes it was" }],
  },
  "schedule.event.starting": {
    appId: "dev.mini.schedule", app: "Schedule", label: "An event is about to start", when: "an event is about to start", past: "an event was about to start", cooldown: 60,
    needs: "Runs 5 minutes before, while “Remind me before my events” is on in Schedule's settings.",
    things: [{ key: "eventId", types: ["event"], use: "the event that is about to start" }, TITLE("what the event is called")],
    causes: ["schedule.event.create.v1"],
  },
  "keepintouch.birthday.soon": {
    appId: "dev.mini.keepintouch", app: "Keep in touch", label: "A birthday is a week away", when: "a birthday is a week away", past: "a birthday was coming up", cooldown: 0, turns: true, looked: true,
    needs: inTheMorning("a week before"),
    things: [{ key: "name", types: ["text"], use: "whose birthday it is" }, TITLE("“Ravi’s birthday”, with their name"), { key: "date", types: ["text"], use: "the day of the birthday" }],
    causes: ["keepintouch.person.add.v1", "keepintouch.person.update.v1", "keepintouch.person.restore.v1", "keepintouch.people.import.v1", "keepintouch.undo.v1"],
  },
  "platform.item.handed": {
    appId: "dev.mini.platform", app: "Mini", label: "A teammate hands you something", when: "a teammate hands you something", past: "a teammate handed you something", cooldown: 0, from: "teammate",
    needs: "Runs in a workspace you share with others, while Mini is open. What you were handed while it was closed counts when you open it.",
    things: [TITLE("what was handed to you"), { key: "from", types: ["text"], use: "who handed it over" }, { key: "link", types: ["text"], use: "the link to it", max: 2048 }],
    causes: ["platform.team.item.handover.v1"],
  },
  "spending.limit.passed": {
    appId: "dev.mini.spending", app: "Spending", label: "You pass your budget for the month", when: "you pass your budget for the month", past: "this month’s spending passed its budget", cooldown: 0, looked: true,
    needs: "Runs once a month, within the hour, while Mini is open. Set the budget in Spending.",
    things: [TITLE("which month it is"), { key: "month", types: ["text"], use: "the month as 2026-12" }],
    causes: ["spending.add.v1", "spending.update.v1", "spending.restore.v1", "spending.import.v1", "spending.linked.update.v1", "spending.limit.set.v1", "spending.currency.set.v1", "bills.spending.set.v1", "bills.spending.write.v1", "bills.paid.v1"],
  },
  "teamboard.task.assigned": {
    appId: "dev.mini.teamboard", app: "Board", label: "A task is given to a bot", when: "a task is given to a bot", past: "a task was given to a bot", cooldown: 30,
    things: [{ key: "taskId", types: ["task"], use: "the task it is about" }, TITLE("what the task is called")],
  },
  "teamboard.task.done": {
    appId: "dev.mini.teamboard", app: "Board", label: "A task is done", when: "a task is done", past: "a task was done", cooldown: 60,
    things: [{ key: "taskId", types: ["task"], use: "the task it is about" }, TITLE("what the task is called")],
  },
  "teamboard.task.moved": {
    appId: "dev.mini.teamboard", app: "Board", label: "A task moves to another column", when: "a task moves to another column", past: "a task moved to another column", cooldown: 60,
    things: [{ key: "taskId", types: ["task"], use: "the task it is about" }, TITLE("what the task is called"), { key: "column", types: ["text"], use: "the column it moved to" }],
  },
  "trips.trip.soon": {
    appId: "dev.mini.trips", app: "Trips", label: "A trip is a week away", when: "a trip is a week away", past: "a trip was coming up", cooldown: 0, turns: true, looked: true,
    needs: inTheMorning("a week before"),
    things: [TITLE("what the trip is called"), { key: "start", types: ["text"], use: "its first day" }, { key: "end", types: ["text"], use: "its last day" }],
    causes: MOVES_TRIPS,
  },
  "trips.trip.ended": {
    appId: "dev.mini.trips", app: "Trips", label: "A trip is over", when: "a trip is over", past: "a trip was over", cooldown: 0, turns: true, looked: true,
    needs: inTheMorning("the day after"),
    things: [TITLE("what the trip is called"), { key: "start", types: ["text"], use: "its first day" }, { key: "end", types: ["text"], use: "its last day" }],
    causes: MOVES_TRIPS,
  },
};

/** Recipes' own event: another recipe or routine finished (chain.ts). Only a run here makes it, so nobody can send it, and `EVENTS`, which other apps send, leaves it out. */
export const FINISHED = "recipes.recipe.finished";
/** The other one: something changed in an app the person made. Only a look here finds it (recordLook.ts), and the routine itself says what (`waitsOn` in when.ts, recordStart.ts). */
export const RECORD = "recipes.record.changed";
/** What is so of every such start. Its words, and what it carries, are its own table's (recordStart.ts `recordEvent`). */
export const RECORD_EVENT: KnownEvent = {
  appId: "dev.mini.recipes", app: "The app", label: "Something changes in an app you made", when: "something changes in an app you made", past: "something changed in an app you made",
  cooldown: 0, turns: true, looked: true, outside: true, byAgent: true, things: [],
};
const FINISHED_EVENT: KnownEvent = {
  appId: "dev.mini.recipes", app: "Recipes", label: "Another recipe has finished", when: "another recipe has finished", past: "another recipe finished", cooldown: 10,
  things: [
    { key: "folder", types: ["folder"], use: "the folder the first one worked on" }, { key: "file", types: ["path"], use: "the file the first one worked on" },
    { key: "note", types: ["note"], use: "the note the first one worked on" }, { key: "page", types: ["url"], use: "the page the first one worked on" },
    { key: "text", types: ["text"], use: "the result of the first one, as text" },
  ],
};

/** The ones no app tells of (appLooks.ts). */
export const APP_LOOKED: ReadonlySet<string> = new Set(Object.entries(EVENTS).filter(([, e]) => e.looked).map(([id]) => id));

/** What `Routine.when` waits for (when.ts). */
export const FILE_EVENT = "files.arrived";
export const MEETING_EVENT = "schedule.event.soon";
export const DOWNLOAD_EVENT = "browser.download.finished";
/**
 * The same for what `Routine.when` waits for (docs/design/recipes-when.md). Each has a card of its own in the routine's sheet
 * and is told by the host, by Schedule's list or by the Browser when asked, so none of them is in the list of app events.
 */
const WHEN_EVENTS: Readonly<Record<string, KnownEvent>> = {
  [FILE_EVENT]: {
    appId: "mini", app: "Mini", label: "A file arrives", when: "a file arrives", past: "a file arrived", cooldown: 0,
    things: [{ key: "path", types: ["path"], use: "the file that arrived" }, { key: "name", types: ["text"], use: "what the file is called" }, { key: "folder", types: ["folder"], use: "the folder it arrived in" }],
  },
  [MEETING_EVENT]: {
    appId: "dev.mini.schedule", app: "Schedule", label: "An event starts soon", when: "an event is about to start", past: "an event was about to start", cooldown: 0,
    things: [
      { key: "eventId", types: ["event"], use: "the event that is about to start" }, TITLE("what the event is called"), { key: "time", types: ["text"], use: "its day and time" }, { key: "start", types: ["text"], use: "when it starts" },
      { key: "people", types: ["text"], use: "who is coming", max: 2000 }, { key: "link", types: ["url", "text"], use: "the link to join", max: 2000, maybe: true },
    ],
    causes: ["schedule.event.create.v1"],
  },
  [DOWNLOAD_EVENT]: {
    appId: "dev.mini.browser", app: "Browser", label: "A download finishes", when: "a download finishes", past: "a download finished", cooldown: 0,
    things: [{ key: "name", types: ["text"], use: "what the file is called" }, { key: "site", types: ["text"], use: "the site it came from" }],
  },
};

/** Events that used to be offered and that no app sends. A routine that waits for one still says what it waits for. */
const RETIRED: Readonly<Record<string, { label: string; when: string }>> = {
  "notes.updated": { label: "A note changes", when: "a note changes" },
  "portal.bot.published": { label: "A Bot is published", when: "a Bot is published" },
};

/** An event by its name, or the one a routine describes itself: a record of an app the person made (recordStart.ts). */
export type EventRef = string | KnownEvent;
const nameOf = (e: EventRef | undefined): string | undefined => (typeof e === "string" ? e : undefined);

export const knownEvent = (event: EventRef | undefined): KnownEvent | undefined => (!event ? undefined : typeof event === "object" ? event : event === FINISHED ? FINISHED_EVENT : event === RECORD ? RECORD_EVENT : Object.hasOwn(EVENTS, event) ? EVENTS[event] : Object.hasOwn(WHEN_EVENTS, event) ? WHEN_EVENTS[event] : undefined);
/** An app's own event, which a recipe can be offered on by its name alone. The lab's three need more: which folder, how long before. */
export const isAppEvent = (event: string): boolean => Object.hasOwn(EVENTS, event);
export const isRetired = (event: string): boolean => Object.hasOwn(RETIRED, event);
export const eventLabel = (event: string): string | undefined => knownEvent(event)?.label ?? (isRetired(event) ? RETIRED[event]?.label : undefined);
/** "a page is bookmarked"; an event typed in by hand is named as it is. */
export const eventWhen = (event: EventRef): string => { const name = nameOf(event) ?? ""; return knownEvent(event)?.when ?? ((isRetired(name) ? RETIRED[name]?.when : undefined) ?? `“${name}” happens`); };
/** Written by somebody outside Mini, as far as anyone can tell (`KnownEvent.outside`). */
export const isOutside = (event: string | undefined): boolean => knownEvent(event)?.outside === true;
/** Why a kept run ran: "a page was bookmarked". */
export const eventPast = (event: string): string => knownEvent(event)?.past ?? "something happened";
export const eventCooldown = (event: string): number => knownEvent(event)?.cooldown ?? 30;

/** What a burst comes to: one run, and the rest left out until it may start again. `perDay`: the most in a day. Empty when nothing is left out. */
export function burstWords(cooldownSec: number, event?: string, perDay?: number): string {
  if (!(cooldownSec > 0)) return perDay ? `Runs for each one, at most ${perDay} times a day. Change that in More options.` : "";
  const n = Math.round(cooldownSec);
  const often = n === 60 ? "minute" : n % 60 === 0 ? `${n / 60} minutes` : n === 1 ? "second" : `${n} seconds`;
  const each = knownEvent(event)?.each?.words;
  return `Runs at most once every ${often}${each ? ` ${each}` : ""}. Anything in between is left out${perDay ? `, and so is more than ${perDay} a day` : ""}; change that in More options.`;
}

// ---------------------------------------------------------------- an answer from what happened

type Asks = Pick<RecipeInput, "name" | "label" | "type" | "required" | "multiline">;

/** What of this event could answer this input, the best fit first. `gives`: only these, when what happened carries less (chain.ts `givesOf`). */
export function thingsFor(event: EventRef | undefined, input: Pick<RecipeInput, "type">, gives?: readonly string[]): EventThing[] {
  return (knownEvent(event)?.things ?? []).filter((t) => t.types.includes(input.type) && (!gives || gives.includes(t.key))).sort((a, b) => Number(b.types[0] === input.type) - Number(a.types[0] === input.type));
}

/**
 * What to use when an event is first picked: a page for an address, a note for a note, since the recipe asks for just that.
 * Words the person would rather write themselves stay theirs, unless the recipe needs them and has none, or asks for the very
 * thing by its name.
 */
export function suggestedFill(event: EventRef, inputs: readonly Asks[], values: Readonly<Record<string, string>>, gives?: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of inputs) {
    const things = thingsFor(event, i, gives).filter((t) => !t.ticked), named = things.find((t) => t.key === i.name), fit = named ?? things[0];
    if (fit && (i.type !== "text" || ((i.required || named) && !values[i.name]?.trim()))) out[i.name] = fit.key;
  }
  return out;
}

/** The saved choices that still make sense: the input is there and the event carries it. */
export function fillFor(event: EventRef | undefined, inputs: readonly Asks[], saved: unknown, gives?: readonly string[]): Record<string, string> {
  if (typeof saved !== "object" || saved === null || Array.isArray(saved)) return {};
  const o = saved as Record<string, unknown>;
  return Object.fromEntries(inputs.flatMap((i) => { const key = Object.hasOwn(o, i.name) ? o[i.name] : undefined; return typeof key === "string" && thingsFor(event, i, gives).some((t) => t.key === key) ? [[i.name, key]] : []; }));
}

const TEXT_MAX = 200;
/** The most of a record's long text in an answer that takes several lines. */
const RECORD_TEXT_MAX = 4000;
/** A name as another app sent it: one line, no control or direction characters, at most `TEXT_MAX`. */
const oneLine = (s: string, whole?: number): string => {
  const line = s.replace(/[\p{Cc}\u2028\u2029\u202a-\u202e\u2066-\u2069]+/gu, " ").replace(/\s+/g, " ").trim();
  return whole ? (line.length > whole ? "" : line) : line.slice(0, TEXT_MAX).replace(/[\ud800-\udbff]$/, "");
};

/** A result for an input that takes several lines keeps its lines. */
const lines = (s: string): string => s.replace(/\r\n?/g, "\n").replace(/[\u202a-\u202e\u2066-\u2069]|(?![\n\t])\p{Cc}/gu, "").trim();

const KEY_RE = /^[a-zA-Z][a-zA-Z0-9_]{0,39}$/;
/** What a step can use of an app's event, as `{{event.title}}`: its names, numbers and addresses, each on one line. */
export function eventParts(payload: unknown): Record<string, string | number> {
  const p = typeof payload === "object" && payload !== null && !Array.isArray(payload) ? (payload as Record<string, unknown>) : {};
  return Object.fromEntries(Object.entries(p).slice(0, 40).flatMap(([key, v]): [string, string | number][] =>
    !KEY_RE.test(key) ? [] : typeof v === "number" && Number.isFinite(v) ? [[key, v]] : typeof v === "string" ? [[key, oneLine(v, /^https?:/i.test(v) ? 2000 : undefined)]] : []));
}

/** A run's answers with the ones taken from the event filled in. Throws, in words, when the event did not carry one. */
export function answersFromEvent(event: EventRef, payload: unknown, inputs: readonly Asks[], values: Readonly<Record<string, string>>, fill: Readonly<Record<string, string>>): Record<string, string> {
  const p = (typeof payload === "object" && payload !== null ? payload : {}) as Record<string, unknown>;
  const out = { ...values };
  for (const i of inputs) {
    const key = fill[i.name];
    if (key === undefined) continue;
    const thing = knownEvent(event)?.things.find((t) => t.key === key);
    const raw = Object.hasOwn(p, key) ? p[key] : undefined;
    const v = typeof raw === "number" && Number.isFinite(raw) ? String(raw) : typeof raw === "string" ? (i.type !== "text" ? raw.trim() : (event === FINISHED || thing?.lined) && i.multiline ? lines(raw) : typeof event === "object" && i.multiline ? lines(raw).slice(0, RECORD_TEXT_MAX) : oneLine(raw, thing?.max)) : "";
    if (!v) {
      if (!i.required && (i.type === "text" || thing?.maybe)) { out[i.name] = ""; continue; } // a block or a page without a name is common
      throw new Error(`“${i.label}” uses ${useOf(event, key)}, and ${event === FINISHED ? (typeof p.recipe === "string" ? `“${oneLine(p.recipe)}”` : "it") : knownEvent(event)?.app ?? "the app"} did not say. Nothing was run.`);
    }
    out[i.name] = v;
  }
  return out;
}

const useOf = (event: EventRef | undefined, key: string): string => knownEvent(event)?.things.find((t) => t.key === key)?.use ?? "what happened";

/** Why a routine that takes an answer from its event cannot run by hand or on a time, or null when it can. */
export function needsEvent(event: EventRef | undefined, inputs: readonly Asks[], values: Readonly<Record<string, string>>, fill: Readonly<Record<string, string>>): string | null {
  const i = inputs.find((x) => x.required && fill[x.name] !== undefined && !values[x.name]?.trim());
  return i && event ? `“${i.label}” uses ${useOf(event, fill[i.name] ?? "")}, so this runs only when ${eventWhen(event)}.` : null;
}

/** Why this recipe cannot wait for this event, or null. `may`: whether the recipe may use an action. */
export function startsItself(event: EventRef | undefined, may: (action: string) => boolean): string | null {
  return knownEvent(event)?.causes?.some(may) ? `This recipe can make that happen itself, so it would keep starting itself again. Pick something else to wait for.` : null;
}
