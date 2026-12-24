// "Set up my week": five to eight ready-made routines that suit most people, on one sheet (ui/SetUpWeek.tsx). Which ones are
// offered follows from the installed apps and from what is really there: bills only when Bills has bills. That is found out with
// the apps' own reading actions, the same ones the recipes use, when the person opens the sheet; only "there is some" is kept,
// and only while it is open. Data and choices; nothing here saves or runs anything.
//
// It offers the recipes Mini has, and, with Labs `labsWhen`, the ready-made ones that something starts (ready/starts.ts) that have
// nothing for the person to choose. Each is made by the action that makes any routine, with its recipe's own mode and steps.
import { type Recipe, type Routine, type ScheduleForm, APP_ID, appInfo, dateVars, isHeartbeat } from "./core";
import { plain, worksHere } from "./gallery";
import type { ListedAction } from "./practice";
import type { Start } from "./ready/starts";
import { WHEN_NEEDED, type TellHow, tellAtFirst } from "./tellWhen";
import { eventOf } from "./when";

export const SHOWN_MAX = 8;
/** Filled up to this many with ones that suit most people, whatever is there yet. */
export const SHOWN_MIN = 5;
/** Ticked beforehand: few enough to read before the one press. */
export const TICKED_MAX = 3;

/** A reading action to ask whether there is anything for a recipe, and what in its answer says so. */
interface Look { action: string; input: (d: Record<string, string>) => Record<string, unknown>; some: (out: Record<string, unknown>) => boolean }
const has = (key: string) => (out: Record<string, unknown>) => (Array.isArray(out[key]) ? (out[key] as unknown[]).length > 0 : Number(out[key]) > 0);

const EVENTS: Look = { action: "schedule.events.list.v1", input: (d) => ({ from: d.today, to: d.weekAhead, limit: 1 }), some: has("events") };
const DATED: Look = { action: "notes.todos.dated.v1", input: (d) => ({ from: d.weekAgo, to: d.weekAhead, today: d.today }), some: has("todos") };
const TODOS: Look = { action: "notes.todos.open.v1", input: () => ({ limit: 1 }), some: has("count") };

interface Candidate {
  /** The recipe's id, or a Start's for one that something starts. */
  id: string;
  /** What the person gets, in one sentence. When it runs stands beside it. */
  says: string;
  looks: readonly Look[];
  /** Offered with nothing there yet too. */
  always?: true;
  /** It keeps something up to date quietly, or shows its own message: "Only when it needs me". The rest is there to be read at that time. */
  quiet?: true;
}

/** In the order they are offered. The ones for one app's things and the ones for all of a day or a week do not say the same twice. */
const CANDIDATES: readonly Candidate[] = [
  { id: "day-sheet", says: "Your meetings and what is due today, in one note.", looks: [EVENTS, DATED], always: true },
  { id: "bills-next-week", says: "What to pay in the next 7 days, and what it comes to.", looks: [{ action: "bills.list.v1", input: () => ({}), some: has("bills") }] },
  { id: "chores-this-week", says: "What is due at home this week, in one note.", looks: [{ action: "chores.list.v1", input: () => ({}), some: has("chores") }] },
  { id: "weekly-wrap-up", says: "What you did this week, in one note to look back on.", looks: [EVENTS, TODOS], always: true },
  { id: "open-todos", says: "Every open to-do from all your notes, in one place.", looks: [TODOS], always: true, quiet: true },
  { id: "shopping-for-week", says: "What to buy for the dinners you planned.", looks: [{ action: "cookbook.shopping.needed.v1", input: () => ({ days: 7 }), some: has("count") }] },
  { id: "meeting-note", says: "A note ready before each meeting, with who is coming.", looks: [EVENTS], quiet: true },
  { id: "people-to-greet", says: "Who you have not talked to for a while, and birthdays to come.", looks: [{ action: "keepintouch.coming.v1", input: () => ({ days: 30 }), some: (o) => has("hello")(o) || has("coming")(o) }] },
  { id: "habits-this-week", says: "How often you did each habit this week.", looks: [{ action: "habits.list.v1", input: () => ({}), some: has("habits") }], quiet: true },
  { id: "flashcards-ready", says: "A short message when flashcards are ready to review.", looks: [{ action: "flashcards.decks.list.v1", input: () => ({}), some: has("decks") }], quiet: true },
  { id: "return-or-claim", says: "What to return or claim before it is too late.", looks: [{ action: "belongings.coming.v1", input: () => ({}), some: has("coming") }] },
  { id: "who-owes-whom", says: "The payments that would make everyone even.", looks: [{ action: "sharedcosts.owed.v1", input: () => ({}), some: has("count") }] },
  { id: "week-ahead", says: "The next 7 days in one note, to plan from.", looks: [EVENTS, DATED], always: true },
  { id: "backup-notes", says: "A copy of all your notes as files, in a new folder each time.", looks: [], always: true, quiet: true },
];

/** One line of the sheet, before it is known whether there is anything for it. */
export interface Offered { id: string; title: string; says: string; recipe: Recipe; /** What starts it, in place of a schedule. */ start?: Start; looks: readonly Look[]; always: boolean; tell: TellHow }

/** The ones that could run here: their apps are installed and offer every action. `starts`: none with the lab off. */
export function candidates(here: { recipes: readonly Recipe[]; actions: readonly { id: string; appId: string }[]; starts?: readonly Start[]; setting?: unknown }): Offered[] {
  return CANDIDATES.flatMap(({ id, says, looks, always, quiet }) => {
    const start = here.starts?.find((s) => s.id === id), recipe = start?.recipe ?? here.recipes.find((r) => r.id === id && r.builtin);
    if (!recipe || (!start && (!recipe.suggested || !worksHere(recipe, { recipes: here.recipes, actions: here.actions, routines: [] })))) return [];
    const usual = tellAtFirst(here.setting, false);
    return [{ id, title: start?.title ?? recipe.title, says, recipe, ...(start ? { start } : {}), looks, always: always === true, tell: quiet && usual === "toast" ? WHEN_NEEDED : usual }];
  });
}

// ---------------------------------------------------------------- what it reads and writes

const appOf = (action: string): string => `dev.mini.${action.split(".")[0]}`;
const nameOf = (id: string): string => { const { name } = appInfo(id); return name.charAt(0).toUpperCase() + name.slice(1); };
const text = (v: unknown): string => (typeof v === "string" ? v : "");
/** The note an adding step writes in, when its title is the same every time. */
const noteOf = (step: Recipe["steps"][number]): string => { const t = text(step.input?.title); return step.action === "notes.append.v1" && t && !t.includes("{{") ? t : ""; };

export interface Touches { /** The apps it reads, by name. */ reads: string[]; /** What it writes, in words. */ writes: string[] }
/** What a run of a recipe reads and writes, from its own steps and what the host says each one does. */
export function touches(recipe: Recipe, actions: readonly ListedAction[]): Touches {
  const side = new Map(actions.map((a) => [a.id, a] as const)), reads = new Set<string>(), writes = new Set<string>();
  const usual = (s: string) => s.replace(/\{\{\s*([a-zA-Z]+)\s*\}\}/g, (all, name: string) => recipe.inputs.find((i) => i.name === name)?.default ?? all);
  for (const s of recipe.steps) {
    if (s.action.startsWith("recipes.")) continue;
    const known = side.get(s.action) as (ListedAction & { title?: string }) | undefined;
    if (!known) continue; // its app is not here, so its part is left out
    if (known.sideEffect === "none") { reads.add(nameOf(appOf(s.action))); continue; }
    const note = noteOf(s), folder = usual(text(s.input?.folder));
    if (s.action === "notes.create.v1") writes.add("A new note each time");
    else if (note) writes.add(`Its own part of the note “${note}”`);
    else if (s.action === "notes.append.v1") continue; // the note it has just made
    else if (s.action === "files.write.many.v1" && folder) writes.add(folder.endsWith("/{{today}}") ? `New files in a folder with the date, in “${folder.slice(0, -"/{{today}}".length)}”` : `A new file in “${folder}”`);
    else if (s.action === "platform.notify.v1") writes.add("Nothing. It shows you a message");
    else writes.add(known.title ?? s.label ?? s.action);
  }
  return { reads: [...reads], writes: [...writes] };
}

/** The notes it keeps by name, when notes are all it writes: new ones, and those. Null when it changes anything else. */
export function ownNotes(recipe: Recipe, actions: readonly ListedAction[]): string[] | null {
  const side = new Map(actions.map((a) => [a.id, a.sideEffect])), notes: string[] = [];
  for (const s of recipe.steps) {
    if (s.action.startsWith("recipes.") || side.get(s.action) === "none" || !side.has(s.action) || s.action === "notes.create.v1" || s.action === "platform.notify.v1") continue;
    const note = noteOf(s);
    if (!note) return null;
    notes.push(note);
  }
  return notes;
}

// ---------------------------------------------------------------- what is there

/** The sheet's line for one: there is something for it, a routine does it already, and whether it starts out ticked. */
export interface Line<R = Routine> extends Offered { some: boolean; on?: R; ticked: boolean }

type Runs = Pick<Routine, "recipeId" | "enabled" | "when" | "triggerOnEvent" | "kind">;
/** The routine that does this already, one that is switched on first. */
export function already<R extends Runs>(o: Pick<Offered, "recipe" | "start">, routines: readonly R[]): R | undefined {
  const same = routines.filter((r) => !isHeartbeat(r as unknown as Routine) && r.recipeId === o.recipe.id && (!o.start || eventOf(r) === eventOf({ when: o.start.when })));
  return same.find((r) => r.enabled) ?? same[0];
}

/**
 * Look what is there and choose. Every look is asked once, whatever it is for; one that fails says there is nothing. `call` is a
 * call to a reading action as this app: the host's rules hold for it as for any step.
 */
export async function chooseWeek<R extends Runs>(from: readonly Offered[], d: { routines: readonly R[]; actions: readonly ListedAction[]; now: number; tz: number; call: (action: string, input: Record<string, unknown>) => Promise<unknown> }): Promise<Line<R>[]> {
  const dates = dateVars(d.now, d.tz), asked = new Map<string, Promise<unknown>>();
  const listed = new Map(d.actions.map((a) => [a.id, a.sideEffect]));
  const ask = (action: string, input: Record<string, unknown>): Promise<unknown> => {
    if (listed.get(action) !== "none") return Promise.resolve(undefined);
    const key = `${action} ${JSON.stringify(input)}`, before = asked.get(key);
    if (before) return before;
    const answer = Promise.resolve().then(() => d.call(action, input)).catch(() => undefined);
    asked.set(key, answer);
    return answer;
  };
  const some = async (o: Offered) => (await Promise.all(o.looks.map(async (l) => { const out = await ask(l.action, l.input(dates)); return typeof out === "object" && out !== null && l.some(out as Record<string, unknown>); }))).includes(true);
  const lines = await Promise.all(from.map(async (o): Promise<Line<R>> => { const on = already(o, d.routines); return { ...o, some: on ? true : await some(o), ...(on ? { on } : {}), ticked: false }; }));

  const there = lines.filter((l) => l.some).slice(0, SHOWN_MAX);
  for (const l of lines) if (there.length < SHOWN_MIN && l.always && !there.includes(l)) there.push(l);
  // What can be chosen first, in the order of the list; what is on already closes it.
  const shown = lines.filter((l) => there.includes(l)).sort((a, b) => Number(!!a.on) - Number(!!b.on));

  let left = TICKED_MAX - shown.filter((l) => l.on?.enabled).length;
  for (const l of shown) {
    if (left <= 0) break;
    const notes = l.some && !l.on && l.start === undefined ? ownNotes(l.recipe, d.actions) : null;
    if (!notes) continue;
    // A note of that name may be the person's own: then it is theirs to say so.
    const taken = await Promise.all(notes.map(async (title) => { const out = (await ask("notes.search.v1", { query: title, limit: 20 })) as { notes?: { title?: unknown }[] } | undefined; return !Array.isArray(out?.notes) || out.notes.some((n) => plain(String(n?.title ?? "")) === plain(title)); }));
    if (taken.includes(true)) continue;
    l.ticked = true;
    left--;
  }
  return shown;
}

// ---------------------------------------------------------------- asked for in words

/** What opens the sheet, for the view, a launcher row and an agent's answer. */
export const SET_UP_PARAMS = { setUp: true } as const;
export const SET_UP_TITLE = "Set up my week";
export const SET_UP_SAYS = "Choose a few things Mini does by itself, such as a note with what is due today.";

const ITSELF = /\b(?:by (?:itself|themselves|myself)|on (?:its|their) own|automatic(?:ally)?|automate[ds]?|automations?|routines?|unattended|without me)\b/g;
/** Words around such a question that name no chore. */
const AROUND = new Set(("a about all an and any are at best can could day days do does doing each every everything first for from get give good had has have help helpful how i idea ideas in is it know life list made make me mini more"
  + " most my new of offer on one ones or please popular ready recommend recipe recipes run running runs set setup should show some something start started starter stuff suggest suggestions suit suitable suits tell that the there these thing things"
  + " this to turn up use useful want week weekly weeks what when which while will with work works would you your").split(" "));

/** Is it asked in general what Mini can do by itself, rather than for one chore? "Back up my notes automatically" is a chore. */
export function asksForWeek(want: string): boolean {
  const said = plain(want.slice(0, 300)).replace(/[\u2018\u2019]/g, "'").replace(/[^\p{L}\p{N}'\s]+/gu, " ").replace(/\s+/g, " ").trim();
  if (/\bset ?up (?:my|the|a|our) (?:week|days?|routines?)\b/.test(said)) return true;
  ITSELF.lastIndex = 0;
  return ITSELF.test(said) && said.replace(ITSELF, " ").split(/\s+/).every((w) => !w || AROUND.has(w));
}
/** The same while it is still being typed in the search of the Recipes tab. */
export const typesForWeek = (q: string): boolean => { const t = plain(q); return (t.length > 2 && (plain(SET_UP_TITLE).startsWith(t) || ["my week", "by itself", "automatic", "routine"].some((w) => w.startsWith(t) || t === `${w}s`))) || asksForWeek(q); };

export interface WeekAnswer { title: string; text: string; /** Some of what it offers. The rest depends on what is in the person's apps. */ examples: { recipeId: string; title: string; does: string }[]; open: { app: string; view: "main"; params: typeof SET_UP_PARAMS } }
/** What `recipes.find.v1` says to that question. It reads nothing of the person's: the sheet does, once they open it. */
export const weekAnswer = (recipes: readonly Recipe[]): WeekAnswer => ({
  title: SET_UP_TITLE,
  text: "One sheet in Recipes with five to eight ready-made routines that fit what is in the person's apps, each with when it would run and what it reads and writes. They open it, choose, and press Turn on there. Nothing runs before that.",
  examples: CANDIDATES.filter((c) => c.always).flatMap((c) => { const r = recipes.find((x) => x.id === c.id); return r ? [{ recipeId: r.id, title: r.title, does: c.says }] : []; }),
  open: { app: APP_ID, view: "main", params: SET_UP_PARAMS },
});
/** Every reading action the sheet may ask, for the tests. */
export const LOOKS: readonly { id: string; action: string; input: Record<string, unknown> }[] = CANDIDATES.flatMap((c) => c.looks.map((l) => ({ id: c.id, action: l.action, input: l.input(dateVars(0, 0)) })));
export const CANDIDATE_IDS: readonly string[] = CANDIDATES.map((c) => c.id);
