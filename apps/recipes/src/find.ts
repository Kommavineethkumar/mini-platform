// `recipes.find.v1`: which ready-made recipe does what a person asks for in their own words ("every Friday put my week in one
// note"). The gallery's search (gallery.ts) finds the recipes that hold every word; here the words that only say when, or are said
// out of habit, are left out of it, and when no recipe holds every word that is left, those that hold most of them are given.
// Pure: nothing is read, run or stored.
import { type Recipe, type RecipeInput, allowed } from "./core";
import { EVENTS, startsItself, suggestedFill } from "./events";
import { holdsTerm, plain, searchRecipes, termsOf, wordsOf } from "./gallery";
import { runsAsIs } from "./launcherScreen";
import { scheduleWords } from "./routineWords";
import { type OfferWhen, whenArgs } from "./offer";
import { type WeekAnswer, asksForWeek, weekAnswer } from "./setUpWeek";

export const FIND_LIMIT = 3;
export const FIND_MAX = 10;
/** What the search of the Recipes tab offers when nothing holds every word. */
export const NEAR_MAX = 3;
const WANT_MAX = 300;

/** Words that say when a thing should happen, or only ask for it, and never what it is. */
const HABIT = new Set(("i i'd i'll im i'm we you me us our mine it its them they that these those there is are be was do does did doing can could would should will shall may might"
  + " please hey hi thanks want need like let lets show help make makes put puts keep get gets give have has set just some any all one so then now again sometimes often always usually"
  + " when whenever once after before each every everyday time times while until by at from out about or if per how what which who"
  + " monday mondays tuesday tuesdays wednesday wednesdays thursday thursdays friday fridays saturday saturdays sunday sundays weekday weekdays weekend weekends"
  + " morning mornings evening evenings night nights noon midnight hour hours hourly minute minutes month monthly year am pm"
  + " automatically automatic auto regularly regular routine routines schedule scheduled recipe recipes finish finished finishes end ends ended start starts").split(" "));

/** What is asked for, without those words. */
export function whatOf(want: string): string {
  const said = plain(want.slice(0, WANT_MAX)).replace(/[\u2018\u2019]/g, "'").replace(/[^\p{L}\p{N}'\s-]+/gu, " ");
  // "when I finish a Board task" says what starts it, not what it does.
  const does = said.replace(/\b(?:when(?:ever)?|each time|every time)(?:\s+[^\s]+){1,5}?\s+(?:tasks?|events?|meetings?|pages?|bookmarks?|blocks?|sessions?)\b/g, " ");
  // "tidy up" is "tidy", but "back up" and "clean up" are words of their own.
  // "every day" and "every week" say how often, not which: "my week" stays.
  return (does.trim() ? does : said).replace(/(?<!\b(?:back|clean|wrap) )\bup\b/g, " ")
    .replace(/\b(every|each) (other )?(day|week|month|year)\b|\bnow and (then|again)\b|\bfrom time to time\b|\b\d{1,2}([:.]\d{2})?( ?[ap]m)?\b/g, " ")
    .split(/\s+/).filter((w) => w && !HABIT.has(w)).join(" ");
}

export interface Found { recipe: Recipe; /** `all`: it holds every word that matters. `some`: only some of them. */ match: "all" | "some" }

/** A recipe that holds less than this share of what was asked for is about something else. */
const ENOUGH = 0.28;

/** The recipes that do what is asked for, best first. */
export function findRecipes(recipes: readonly Recipe[], want: string, limit: number): Found[] {
  // "Start" alone may still be the beginning of a recipe's name.
  const what = whatOf(want) || want.slice(0, WANT_MAX);
  const all = searchRecipes(recipes, what);
  if (all.length) return all.slice(0, limit).map((recipe) => ({ recipe, match: "all" }));
  const terms = termsOf(what);
  if (terms.length < 2) return [];
  const titles = recipes.map((r) => plain(r.title)), texts = recipes.map(wordsOf);
  // A word that few recipes hold says more than one that many do.
  const weight = terms.map((t) => Math.log(1 + recipes.length / Math.max(1, texts.filter((x) => holdsTerm(x, t)).length)));
  const enough = ENOUGH * weight.reduce((a, b) => a + b, 0);
  return recipes.map((recipe, i) => {
    let score = 0, held = 0, named = false;
    terms.forEach((t, n) => {
      const w = weight[n] as number, inTitle = holdsTerm(titles[i] as string, t);
      if (!inTitle && !holdsTerm(texts[i] as string, t)) return;
      held += w;
      score += inTitle ? 2 * w : w;
      named ||= inTitle;
    });
    return { recipe, i, score, held, named };
  }).filter((x) => x.named && x.held >= enough).sort((a, b) => b.score - a.score || a.i - b.i).slice(0, limit).map(({ recipe }) => ({ recipe, match: "some" }));
}

// ---------------------------------------------------------------- the answer

export interface FoundRecipe {
  id: string; title: string; description: string; match: Found["match"];
  /** It runs as it is: nothing to fill in, nothing that asks first, no AI. */
  runsAsIs: boolean;
  usesAgent: boolean;
  inputs: Pick<RecipeInput, "name" | "label" | "type" | "required" | "options" | "default">[];
  /** The schedule that suits it, as `recipes.offer.v1` and `recipes.routine.create.v1` take it, and in words. */
  suggested?: OfferWhen & { words: string };
  /** What it could start on, with the inputs filled from what happened. */
  events: { triggerOnEvent: string; when: string; eventInputs?: Record<string, string> }[];
}
export interface FindOutput { recipes: FoundRecipe[]; /** Asked what Mini can do by itself: the sheet that offers it, and no recipe. */ setUp?: WeekAnswer }

function describe({ recipe: r, match }: Found): FoundRecipe {
  const events = Object.entries(EVENTS).filter(([id]) => !startsItself(id, (a) => allowed(r.actions, a))).map(([triggerOnEvent, e]) => {
    const eventInputs = suggestedFill(triggerOnEvent, r.inputs, {});
    return { triggerOnEvent, when: e.when, ...(Object.keys(eventInputs).length ? { eventInputs } : {}) };
  });
  return {
    id: r.id, title: r.title, description: r.description, match, runsAsIs: runsAsIs(r), usesAgent: r.prompt.trim() !== "",
    inputs: r.inputs.map((i) => ({ name: i.name, label: i.label, type: i.type, required: i.required === true, ...(i.options ? { options: i.options } : {}), ...(i.default ? { default: i.default } : {}) })),
    ...(r.suggested ? { suggested: { ...whenArgs(r.suggested), words: scheduleWords(r.suggested) } } : {}),
    events,
  };
}

export function findAnswer(recipes: readonly Recipe[], input: { want?: unknown; limit?: unknown } | undefined): FindOutput {
  const want = typeof input?.want === "string" ? input.want.trim() : "";
  if (!want) throw new Error("want is required: what should be done, in a few words.");
  if (asksForWeek(want)) return { recipes: [], setUp: weekAnswer(recipes) };
  const n = Math.floor(Number(input?.limit ?? FIND_LIMIT));
  const limit = Number.isFinite(n) ? Math.min(FIND_MAX, Math.max(1, n)) : FIND_LIMIT;
  return { recipes: findRecipes(recipes, want, limit).map(describe) };
}
