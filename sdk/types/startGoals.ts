// "Start by goal": the short list of things a person wants to get done, and which app or two apps open for each. First run
// asks with it, the command bar finds it by words, and the Dashboard offers it. One list, so the words are the same everywhere.
//
// Pure: no DOM, no host. A goal's `open` is what `openView` takes. `params.startWith` names a start option inside the app; an
// app that does not know the id ignores it and opens as usual, so a goal is never worse than opening the app.

import * as MINI from "./appIds.ts";

/** One view to open for a goal. The first of a goal's `open` is the one with focus; the second opens beside it. */
export interface StartGoalOpen { app: string; view: string; params?: Record<string, unknown> }

export interface StartGoal {
  id: string;
  /** The thing a person wants to get done, as a plain verb. */
  title: string;
  /** What they have in front of them right after. */
  sub: string;
  /** Kit icon name. */
  icon: string;
  /** The words that mean this goal when typed, in their plain form (`week`, not `weeks`). */
  words: readonly string[];
  /** Words that fit this goal beside one of `words` ("packing list") and mean nothing alone. */
  also?: readonly string[];
  /** Where it stands under "More": the two plain groups there. */
  at: "work" | "home";
  open: readonly [StartGoalOpen] | readonly [StartGoalOpen, StartGoalOpen];
  /** Its apps work on files, so it starts in a workspace that has a folder. */
  folder?: true;
  /** What it starts belongs to the team whose place is in front, so it is not for somebody who may only look there. */
  team?: true;
}

const main = (app: string, startWith?: string): StartGoalOpen => ({ app, view: "main", ...(startWith ? { params: { startWith } } : {}) });
/** Notes beside something else, with a new note already named for what it is for. */
const notesFor = (title: string): StartGoalOpen => ({ app: MINI.notes, view: "main", params: { startWith: "note", title } });
/** Each of the small everyday apps opens at the first thing a person does in it. */
const first = (app: string): [StartGoalOpen] => [main(app, "first")];

/** The Reader's own sample document, by the path the Reader knows it under: a start is asked for once, and the path brings it back after a restart. */
const SAMPLE: StartGoalOpen = { app: MINI.reader, view: "main", params: { startWith: "sample", path: "mini:reading-in-mini.pdf" } };

/** The goals, most common first. A screen shows the first few (`GOALS_IN_SIGHT`) and keeps the rest behind "More". */
export const START_GOALS: readonly StartGoal[] = [
  { id: "write", title: "Write something down", sub: "A new note, ready to type in.", icon: "note", at: "work",
    words: ["write", "writing", "note", "jot", "draft", "list"], open: [main(MINI.notes, "note")] },
  { id: "week", title: "Plan my week", sub: "Your week on one page, ready to fill in.", icon: "cal", at: "work",
    words: ["plan", "planning", "week", "weekly", "schedule", "agenda"], open: [main(MINI.schedule, "week")] },
  { id: "ask", title: "Say what I need, in my own words", sub: "The Agent does it in your apps, and asks first.", icon: "agent", at: "work",
    words: ["ask", "agent", "assistant", "ai"], open: [main(MINI.agent, "ideas")] },
  { id: "project", title: "Keep track of a project", sub: "A board for what is next, under way and done.", icon: "kanban", at: "work",
    words: ["project", "track", "tracking", "task", "todo", "board", "kanban"], open: [main(MINI.teamboard, "project")], team: true },
  { id: "read", title: "Read a PDF and keep notes", sub: "A document to try, with your notes beside it.", icon: "reader", at: "work",
    words: ["read", "reading", "pdf", "document", "paper", "highlight"], open: [SAMPLE, notesFor("Notes from my reading")] },
  { id: "bills", title: "See which bills come next", sub: "What comes out soon, and what it costs in a year.", icon: "bell", at: "home",
    words: ["bill", "subscription", "renewal", "renew", "rent", "insurance"], also: ["track", "list", "cancel", "monthly", "month", "yearly", "pay", "due"], open: first(MINI.bills) },
  { id: "research", title: "Look something up and keep what matters", sub: "The web, with your notes beside it.", icon: "globe", at: "work",
    words: ["research", "compare", "study"], open: [main(MINI.browser), notesFor("Notes from the web")] },
  { id: "focus", title: "Get an hour of quiet work", sub: "A timer set for one hour, ready to start.", icon: "clock", at: "work",
    words: ["focus", "quiet", "hour", "timer", "concentrate", "deep"], open: [main(MINI.focus, "hour")] },
  { id: "sheet", title: "Make sense of a spreadsheet", sub: "Open an Excel or CSV file and ask it something.", icon: "grid", at: "work",
    words: ["spreadsheet", "excel", "csv", "xlsx", "sheet"], also: ["file", "table", "data", "open", "numbers", "chart"], open: first(MINI.tables) },
  { id: "day", title: "Plan today hour by hour", sub: "What you mean to do, in the hours you have left.", icon: "sun", at: "work",
    words: ["today", "day", "hour", "hourly"], open: [main(MINI.capital, "day")] },
  { id: "idea", title: "Sketch out an idea", sub: "Empty notes on a canvas, ready for your first thoughts.", icon: "edit", at: "work",
    words: ["sketch", "idea", "draw", "drawing", "brainstorm", "diagram", "canvas", "whiteboard", "mind"], open: [main(MINI.canvas, "brainstorm")] },
  { id: "code", title: "Work on code", sub: "An editor, with a terminal beside it.", icon: "code", at: "work",
    words: ["code", "coding", "program", "programming", "develop", "script"], open: [main(MINI.editor), main(MINI.terminal)], folder: true },
  { id: "tool", title: "Make a small app of my own", sub: "Describe it in your own words, then try it.", icon: "wand", at: "work",
    words: ["make", "making", "build", "tool"], open: [main(MINI.builder)] },
  { id: "trip", title: "Plan a trip", sub: "Its plan, bookings and packing list together.", icon: "map", at: "home",
    words: ["trip", "travel", "holiday", "vacation", "packing", "pack", "itinerary", "flight"], also: ["list", "weekend", "book", "city", "family", "summer"], open: first(MINI.trips) },
  { id: "habit", title: "Build a habit", sub: "One small thing to tick each day.", icon: "check", at: "home",
    words: ["habit", "routine"], also: ["daily", "day", "morning", "evening", "track", "tracker", "good"], open: first(MINI.habits) },
  { id: "learn", title: "Learn words or facts", sub: "Cards that come back when it is time.", icon: "copy", at: "home",
    words: ["learn", "flashcard", "vocabulary", "vocab", "language", "memorise", "memorize", "exam", "study"],
    also: ["spanish", "french", "german", "italian", "portuguese", "english", "japanese", "chinese", "korean", "dutch", "polish", "arabic", "hindi", "russian", "turkish", "card"], open: first(MINI.flashcards) },
  { id: "cook", title: "Decide what to cook this week", sub: "A few dinners, and one shopping list.", icon: "book", at: "home",
    words: ["cook", "dinner", "meal", "recipe", "menu", "grocery", "groceries", "shopping", "food"], also: ["list", "plan", "weekly", "family", "idea"], open: first(MINI.cookbook) },
  { id: "spend", title: "See where my money goes", sub: "Note what you spend, and see the month add up.", icon: "chart", at: "home",
    words: ["budget", "money", "spend", "spending", "expense", "saving"], also: ["track", "tracker", "monthly", "month", "household", "family", "plan"], open: first(MINI.spending) },
];

/** How many goals a screen shows before "More". */
export const GOALS_IN_SIGHT = 6;

/** What "More" shows, under two plain headings. One heading alone says nothing, so a list from one group has none. */
export function goalGroups<T>(rest: readonly T[], of: (x: T) => StartGoal): { title?: string; goals: T[] }[] {
  const at = (where: StartGoal["at"]) => rest.filter((x) => of(x).at === where);
  const work = at("work"), home = at("home");
  if (!work.length || !home.length) return rest.length ? [{ goals: [...rest] }] : [];
  return [{ title: "At work", goals: work }, { title: "At home", goals: home }];
}

export const startGoal = (id: string | null | undefined): StartGoal | undefined => START_GOALS.find((g) => g.id === id);

/** The app ids a goal needs, in the order they open. */
export const goalApps = (g: StartGoal): string[] => [...new Set(g.open.map((o) => o.app))];

/** The apps to install before a goal can open, in the order they open. Empty: it can open now. */
export function goalMissing(g: StartGoal, installed: Iterable<string>): string[] {
  const have = new Set(installed);
  return goalApps(g).filter((id) => !have.has(id));
}

/** The goals that can start here: each app is installed, or is in the catalogue that comes with Mini. */
export function goalsHere(installed: Iterable<string>, local: Iterable<string> = [], goals: readonly StartGoal[] = START_GOALS): StartGoal[] {
  const reach = [...installed, ...local];
  return goals.filter((g) => goalMissing(g, reach).length === 0);
}

/** The goals for somebody in this place: with view only, not the ones that begin something for its team. */
export const goalsFor = (mayWrite: boolean, goals: readonly StartGoal[] = START_GOALS): readonly StartGoal[] => (mayWrite ? goals : goals.filter((g) => !g.team));

/** Words that say nothing about which goal is meant. */
const SMALL = new Set("a an the my me i id of and or to on in for with some something want need how do can let lets go start new please it this that where when what which does is are".split(" "));
const split = (s: string): string[] => s.normalize("NFKD").replace(/[\u0300-\u036f']/g, "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const ENDINGS = ["s", "es", "ing", "ed", "d"];

/** 3 for the word itself (or a plain ending of it), 2 for the start of it (three letters or more), else 0. */
function wordScore(typed: string, word: string): number {
  if (typed === word || ENDINGS.some((e) => typed === word + e)) return 3;
  return typed.length >= 3 && word.startsWith(typed) ? 2 : 0;
}

/**
 * The goals someone means by what they typed, best first. Strict on purpose, because the answer sits among a person's own things:
 * every word that says something must fit the goal, and one of them must be one of its `words` (or two must be in its title).
 * Small words ("my", "a", "how do I") are left out, and a query of nothing else finds nothing.
 */
export function searchGoals(query: string, goals: readonly StartGoal[] = START_GOALS, max = 2): StartGoal[] {
  const typed = split(query).filter((w) => !SMALL.has(w));
  if (!typed.length) return [];
  const best = (w: string, list: readonly string[]) => list.reduce((n, x) => Math.max(n, wordScore(w, x)), 0);
  const scored = goals.map((goal, at) => {
    const rest = split(goal.title);
    let named = false, titled = 0;
    let score = 0;
    for (const w of typed) {
      const strong = best(w, goal.words);
      const inTitle = best(w, rest);
      const any = strong || Math.max(inTitle, best(w, goal.also ?? [])) - 1;
      if (any <= 0) return { goal, at, score: 0 };
      if (strong || (inTitle && ++titled > 1)) named = true;
      score += any;
    }
    return { goal, at, score: named ? score : 0 };
  });
  return scored.filter((s) => s.score > 0).sort((a, b) => b.score - a.score || a.at - b.at).slice(0, max).map((s) => s.goal);
}
