// The Recipes tab, by the chore: which group a recipe stands in, what a search finds, and the few recipes worth offering first.
// Pure: no DOM, no storage. The view is ui/Gallery.tsx.
import { type Category, type Recipe, type Routine, AGENT_APP, CATEGORIES, OWN_ACTIONS, appInfo } from "./core";
import { doesWithout } from "./stepFail";

// ---------------------------------------------------------------- groups

/** In the order they are shown. One's own come first: a person looks for what they made. */
export const GROUPS = [
  { id: "yours", label: "Yours" },
  { id: "tidy", label: "Keep things tidy" },
  { id: "back", label: "Look back" },
  { id: "plan", label: "Plan and share" },
  { id: "home", label: "Home and life" },
  { id: "web", label: "Reading and web" },
  { id: "code", label: "Code" },
] as const;
export type GroupId = (typeof GROUPS)[number]["id"];
/** The groups Mini's own recipes stand in. */
type Chore = Exclude<GroupId, "yours">;

/** Within a group, the recipes most people want come first: only the first few of it show at rest (galleryView.ts). */
const CHORE_OF: ReadonlyMap<string, Chore> = new Map<string, Chore>([
  ["tidy-folder", "tidy"], ["big-old-files", "tidy"], ["backup-notes", "tidy"], ["old-notes", "tidy"],
  ["spending-to-file", "tidy"], ["copy-folder-today", "tidy"], ["copy-file-today", "tidy"], ["folder-list", "tidy"], ["save-note-as-file", "tidy"],
  ["daily-standup", "back"], ["daily-log", "back"], ["weekly-wrap-up", "back"], ["habits-in-log", "back"],
  ["day-sheet", "plan"], ["plan-tomorrow", "plan"], ["week-ahead", "plan"], ["open-todos", "plan"], ["forgotten-todos", "plan"], ["checklist-again", "plan"], ["carry-open-todos", "plan"], ["focus-and-log", "plan"], ["task-note", "plan"], ["task-focus", "plan"], ["task-next-week", "plan"], ["meeting-ready", "plan"], ["meeting-follow-up", "plan"], ["meeting-reminder", "plan"], ["board-update", "plan"], ["handed-todo", "plan"], ["handed-brief", "plan"], ["team-board-standup", "plan"],
  ["week-at-home", "home"], ["bills-next-week", "home"], ["shopping-for-week", "home"], ["chores-this-week", "home"], ["people-to-greet", "home"],
  ["return-or-claim", "home"], ["before-my-trip", "home"], ["money-this-month", "home"], ["habits-this-week", "home"],
  ["who-owes-whom", "home"], ["flashcards-ready", "home"], ["note-to-flashcards", "home"], ["belongings-to-file", "home"],
  ["watch-page", "web"], ["summarise-page", "web"], ["read-later-digest", "web"], ["weekly-reading-digest", "web"], ["to-read-this-week", "web"], ["highlights-this-week", "web"],
  ["tabs-to-note", "web"], ["week-of-bookmarks", "web"], ["pages-i-read", "web"], ["open-my-pages", "web"],
  ["explain-terminal-error", "code"], ["review-file", "code"], ["what-i-committed", "code"],
]);
/** A ready-made recipe this map does not know yet. Every category has an answer, or this does not compile. */
const BY_CATEGORY: Record<Category, Chore> = { notes: "back", browser: "web", developer: "code", team: "plan", other: "tidy" };

export const groupOf = (r: Pick<Recipe, "id" | "category" | "builtin">): GroupId => (r.builtin ? CHORE_OF.get(r.id) ?? BY_CATEGORY[r.category] ?? "tidy" : "yours");
const groupLabel = (id: GroupId): string => GROUPS.find((g) => g.id === id)?.label ?? "";

// ---------------------------------------------------------------- what a recipe needs

export const usesAgent = (r: Pick<Recipe, "prompt">): boolean => r.prompt.trim() !== "";
const appOf = (s: Pick<Recipe["steps"][number], "action">): string => `dev.mini.${s.action.split(".")[0]}`;
const appName = (id: string): string => { const { name } = appInfo(id); return name.charAt(0).toUpperCase() + name.slice(1); };

/** What a recipe does, in its first sentence: the rest of the description is in its sheet. */
export const promiseOf = (r: Pick<Recipe, "description">): string => /^.*?[.!?](?=\s+\S)/s.exec(r.description.trim())?.[0] ?? r.description.trim();

/** The apps that are not here, by name: `all` of these are needed, and at least one of `oneOf`. */
export interface Missing { all: string[]; oneOf: string[] }
/**
 * None while it is not known what is installed. Of the apps it goes on without, one is enough: with none of them it would find
 * nothing, so then they are named as a choice. Not when an app it needs finds something too, as Trips does for a trip.
 */
export function missingNames(r: Pick<Recipe, "apps" | "prompt" | "steps">, installed: ReadonlySet<string>): Missing {
  if (!installed.size) return { all: [], oneOf: [] };
  const optional = r.apps.filter((a) => doesWithout(r, a)), needed = r.apps.filter((a) => !optional.includes(a));
  const all = [...new Set(usesAgent(r) ? [...needed, AGENT_APP] : needed)].filter((a) => !installed.has(a)).map((a) => (a === AGENT_APP ? "the Agent" : appName(a)));
  const last = r.steps.map((x) => optional.includes(appOf(x))).lastIndexOf(true), finds = r.steps.slice(0, Math.max(last, 0)).some((x) => needed.includes(appOf(x)));
  return { all, oneOf: !optional.length || finds || optional.some((a) => installed.has(a)) ? [] : optional.map(appName) };
}
/** The same for a card: "Files", or "Board, Focus or 2 others" where one is enough. */
export function missingApps(r: Pick<Recipe, "apps" | "prompt" | "steps">, installed: ReadonlySet<string>): string[] {
  const { all, oneOf: names } = missingNames(r, installed);
  if (!names.length) return all;
  const end = names.length > 3 ? `${names.length - 2} others` : names.at(-1);
  return [...all, names.length > 1 ? `${names.slice(0, names.length > 3 ? 2 : -1).join(", ")} or ${end}` : names[0] ?? ""];
}

export interface RecipeGroup { id: GroupId; label: string; recipes: Recipe[] }

/** Ready-made recipes stand in the order `CHORE_OF` names them, the ones most people want first; the rest keep their own order. */
const PLACE = new Map([...CHORE_OF.keys()].map((id, i) => [id, i]));
const placeOf = (r: Recipe): number => (r.builtin ? PLACE.get(r.id) ?? PLACE.size : 0);

/** Every recipe once, in its group. One that needs an app that is not here is last in it. Groups with nothing are left out. */
export function groupRecipes(recipes: readonly Recipe[], installed: ReadonlySet<string>): RecipeGroup[] {
  return GROUPS.map(({ id, label }) => {
    const own = recipes.filter((r) => groupOf(r) === id).sort((a, b) => placeOf(a) - placeOf(b));
    const needs = new Set(own.filter((r) => missingApps(r, installed).length));
    return { id, label, recipes: [...own.filter((r) => !needs.has(r)), ...needs] };
  }).filter((g) => g.recipes.length > 0);
}

// ---------------------------------------------------------------- search

/** Words people use for the same thing: any word of a row finds what holds another one of it. */
const SAME: readonly (readonly string[])[] = [
  ["tidy", "clean up", "cleanup", "clean", "organise", "organize", "sort", "declutter"],
  ["backup", "back up", "export", "archive", "safe copy"],
  ["todo", "to-do", "to do", "task", "checklist"],
  ["standup", "stand-up", "status", "progress"],
  ["bookmark", "favourite", "favorite", "read later"],
  ["summarise", "summarize", "summary", "digest", "recap", "report", "wrap up", "wrap-up"],
  ["browser", "web", "website", "internet", "online"],
  ["code", "developer", "programming", "git", "commit"],
  ["daily", "every day", "day"],
  ["weekly", "every week", "week"],
  ["log", "journal", "diary"],
  ["download", "folder", "file"],
  ["terminal", "command line", "shell", "console"],
  ["agent", "ai", "assistant"],
  ["team", "board", "colleague"],
  ["bill", "payment", "subscription", "rent"],
  ["money", "spending", "budget", "expense", "cost"],
  ["shopping", "grocery", "groceries"],
  ["dinner", "meal", "food", "cook"],
  ["chore", "housework", "cleaning"],
  ["trip", "travel", "holiday", "vacation", "packing"],
  ["birthday", "friend", "family", "people"],
  ["warranty", "warranties", "guarantee", "refund"],
  ["big", "large", "huge"],
  ["meeting", "event", "appointment", "call"],
];
export const SMALL: ReadonlySet<string> = new Set(["a", "an", "and", "for", "in", "into", "my", "of", "on", "the", "this", "to", "with"]);

export const plain = (s: string): string => s.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim();
const hasWord = (hay: string, word: string): boolean => {
  for (let i = hay.indexOf(word); i >= 0; i = hay.indexOf(word, i + 1)) if (i === 0 || !/[\p{L}\p{N}]/u.test(hay.charAt(i - 1))) return true;
  return false;
};

/** One thing asked for: the letters typed, found anywhere (one or two letters only where a word starts), and other words for it, found where a word starts. */
export interface Term { typed: string; same: readonly string[] }

export function termsOf(q: string): Term[] {
  let left = ` ${plain(q)} `;
  const terms: Term[] = [];
  // Words that belong together first ("clean up"), so "up" is not looked for by itself.
  for (const row of SAME) for (const w of row) if (w.includes(" ") && left.includes(` ${w} `)) { terms.push({ typed: w, same: row }); left = left.replace(` ${w} `, " "); }
  const words = left.trim().split(" ").filter(Boolean);
  const said = words.filter((w) => !SMALL.has(w));
  // Another word for it is tried once three letters say which one is meant: "clea" is on its way to "clean".
  for (const w of said.length || terms.length ? said : words) terms.push({ typed: w, same: SAME.filter((row) => row.some((s) => s === w || `${s}s` === w || (w.length > 2 && s.startsWith(w)))).flat() });
  return terms;
}

/** Every other word for one of them ("clean up" and "organise" for "tidy"). */
export const otherWords = (w: string): readonly string[] => SAME.filter((row) => row.includes(w)).flat();

export const wordsOf = (r: Recipe): string => plain([
  r.title, r.description, groupLabel(groupOf(r)), CATEGORIES.find((c) => c.value === r.category)?.label ?? "Other",
  ...r.apps.map(appName), usesAgent(r) ? "Agent" : "",
].join(" \n "));

const says = (hay: string, t: Term): boolean => (t.typed.length < 3 ? hasWord(hay, t.typed) : hay.includes(t.typed));
/** Does this text hold the word asked for, or another word for it? */
export const holdsTerm = (hay: string, t: Term): boolean => says(hay, t) || t.same.some((s) => hasWord(hay, s));

/** The things that hold every word of `q`, those named so first. An empty search finds everything, in its own order. */
export function searchBy<T>(list: readonly T[], q: string, titleOf: (x: T) => string, allOf: (x: T) => string): T[] {
  const terms = termsOf(q);
  if (!terms.length) return [...list];
  const rank = (x: T): number => {
    const title = plain(titleOf(x));
    if (terms.every((t) => says(title, t))) return 0;
    if (terms.every((t) => holdsTerm(title, t))) return 1;
    const all = allOf(x);
    return terms.every((t) => says(all, t)) ? 2 : terms.every((t) => holdsTerm(all, t)) ? 3 : 4;
  };
  return list.map((r, i) => ({ r, i, n: rank(r) })).filter((x) => x.n < 4).sort((a, b) => a.n - b.n || a.i - b.i).map((x) => x.r);
}
export const searchRecipes = (recipes: readonly Recipe[], q: string): Recipe[] => searchBy(recipes, q, (r) => r.title, wordsOf);

// ---------------------------------------------------------------- what to offer first

/** After this many different recipes have been run, the person knows their way: nothing is offered any more. */
export const ENOUGH_RUN = 3;
export const OFFER_MAX = 3;

export interface Here {
  recipes: readonly Recipe[];
  /** What the installed apps can do. Empty: not known, and nothing is offered. */
  actions: readonly { id: string; appId: string }[];
  routines: readonly Pick<Routine, "recipeId">[];
}

/** Could it run here now: its apps are installed and every action it names is there, but for a step it goes on without? */
export function worksHere(r: Recipe, here: Here): boolean {
  const known = new Set([...OWN_ACTIONS, ...here.actions].map((a) => a.id));
  const without = new Set(r.prompt.trim() ? [] : r.steps.filter((s) => s.onFail === "carry").map((s) => s.action));
  return !missingApps(r, new Set(here.actions.map((a) => a.appId))).length
    && [...r.steps.map((s) => s.action), ...r.actions.filter((a) => !a.endsWith(".*"))].every((a) => known.has(a) || without.has(a));
}
/** How easy a start it is, 0 the easiest: no AI model, nothing to fill in, nothing beyond what Mini asks about, not a tool for one trade. */
const effort = (r: Recipe): number => (usesAgent(r) ? 4 : 0) + (r.mode === "full" ? 2 : 0) + (r.inputs.some((i) => i.required && !i.default) ? 1 : 0) + (groupOf(r) === "code" || r.category === "team" ? 1 : 0);

/** Easiest first; among equals, one from a group that has none yet. */
function pick(from: readonly Recipe[], max: number): Recipe[] {
  const out: Recipe[] = [];
  for (const n of [...new Set(from.map(effort))].sort((a, b) => a - b)) {
    const left = from.filter((r) => effort(r) === n);
    while (left.length && out.length < max) {
      const i = Math.max(0, left.findIndex((r) => !out.some((o) => groupOf(o) === groupOf(r))));
      out.push(...left.splice(i, 1));
    }
  }
  return out;
}

const DAY = 86_400_000;
/** The number of the week `now` is in. It changes on Mondays. */
export const weekOf = (now: number): number => Math.floor((now / DAY + 3) / 7);

/**
 * At most three ready-made recipes to start with: they work here, were never run and run in no routine. The same ones all week,
 * whatever is drawn again; another week begins the list elsewhere. With no routine yet, one of them can run by itself.
 */
export function startWith(here: Here, ran: ReadonlySet<string>, now: number): Recipe[] {
  if (!here.actions.length || ran.size >= ENOUGH_RUN) return [];
  const own = here.recipes.filter((r) => r.builtin && worksHere(r, here));
  const at = own.length ? weekOf(now) % own.length : 0;
  const left = [...own.slice(at), ...own.slice(0, at)].filter((r) => !ran.has(r.id) && !here.routines.some((x) => x.recipeId === r.id));
  const out = pick(left, OFFER_MAX);
  if (!here.routines.length && out.length === OFFER_MAX && !out.some((r) => r.suggested)) {
    const other = pick(left.filter((r) => r.suggested), 1)[0];
    if (other && !usesAgent(other)) out[OFFER_MAX - 1] = other;
  }
  return out;
}

/** At most three recipes that suit a schedule, for a person with no routine yet. */
export const scheduleThese = (here: Here): Recipe[] =>
  (here.actions.length ? pick(here.recipes.filter((r) => r.builtin && r.suggested && worksHere(r, here)), OFFER_MAX) : []);

/** The recipes that were really run, from the kept runs (`KEY.recent`, as stored) and the routines' histories. A run skipped on purpose is none. */
export function recipesRun(recent: unknown, routines: readonly { recipeId: string; history: readonly { status: string }[] }[]): Set<string> {
  const ran = new Set<string>();
  if (Array.isArray(recent)) for (const r of recent as ({ recipeId?: unknown; status?: unknown } | null)[]) if (typeof r?.recipeId === "string" && r.status !== "skipped") ran.add(r.recipeId);
  for (const r of routines) if (r.recipeId && r.history.some((h) => h.status !== "skipped")) ran.add(r.recipeId);
  return ran;
}
