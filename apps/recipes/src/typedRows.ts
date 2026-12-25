// A recipe by typing it in Mini's bar, with its details ("log call with Ravi about the lease", "tidy downloads"): the rows Recipes
// answers `launcher.search` with (CONTRACT § 2 "Launcher search"). Each row says what it does with the typed words.
//
// Return runs a row only when there is one meaning, nothing is left to fill in, and every step stays on this device and asks
// nothing. Anything else opens the recipe's form, filled in, where Run asks what it asked before. Words that only might mean a
// recipe get no row, because most of what is typed there is a search. What is typed goes to nobody: the names of files, folders and
// notes are asked of the apps that have them, on this device, and only after a recipe that takes one was named.
import type { LauncherAnswer, LauncherItem } from "@mini/types";
import { launcherLineOk } from "@mini/types/launcher";
import { planSteps } from "./barPreview";
import { type Recipe, type Routine, type SideEffect, OWN_ACTIONS } from "./core";
import { missingApps } from "./gallery";
import { runsAsIs } from "./launcherScreen";
import type { PauseAll } from "./pauseAll";
import type { Clock } from "./skip";
import { type Filled, type Meaning, type NamesOf, fillWith, sayTitle, stillEmpty } from "./typedFill";
import { type Named, holdsAll, namedRecipes, wordsAt } from "./typedName";
import { routineAsk, routineRows } from "./typedRoutines";

export const TYPED_SEARCH = "recipes.launcher.search.v1";
const QUERY_MAX = 500;
/** The shell reads a keyword of this many characters at most. */
const KEY_MAX = 120;
/** So many recipes are looked at for what the words after their name mean, and so many rows are given. */
const LOOKED = 4, SHOWN = 3;

export type ListedSide = { id: string; appId?: string; sideEffect: SideEffect };
export interface TypedFrom {
  recipes: () => Promise<readonly Recipe[]>;
  /** The host's list. Asked only when a row might run. */
  actions: () => Promise<readonly ListedSide[]>;
  routines: () => Promise<{ routines: readonly Routine[]; pause: PauseAll | null }>;
  clock: () => Promise<Clock>;
  names: NamesOf;
  now: number;
}

/** The words as a row's keyword: the shell then knows for which words it was made, and shows it for no others. */
export const keyOf = (query: string): string => query.trim().replace(/\s+/g, " ").slice(0, KEY_MAX).trim();

const OWN = new Map(OWN_ACTIONS.map((a) => [a.id, a.sideEffect] as const));
/** Every step runs, asks nothing and stays on this device. */
export function runsHere(recipe: Recipe, actions: readonly ListedSide[]): boolean {
  const side = new Map(actions.map((a) => [a.id, a.sideEffect] as const));
  return actions.length > 0 && runsAsIs({ ...recipe, inputs: [] })
    && planSteps(recipe, [], [...actions]).every((s) => s.fate === "runs")
    && recipe.steps.every((s) => { const is = OWN.get(s.action) ?? side.get(s.action); return is === "none" || is === "local"; });
}

const iconOf = (icon: string): string => (/^[a-z0-9-]{1,40}$/.test(icon) ? icon : "wand");
const line = (s: string, max: number): string => s.replace(/[\s\p{Cc}]+/gu, " ").trim().slice(0, max);
const nameOf = (r: Recipe): string => line(r.title, 200) || "Untitled recipe";

/** What it runs with beside the typed words, so that nothing is chosen without saying so. */
const alsoWith = (r: Recipe, inputs: Readonly<Record<string, string>>): string =>
  r.inputs.flatMap((i) => (i.default && !inputs[i.name] ? [`${i.label}: ${i.type === "folder" && i.default === "." ? "the whole workspace" : i.default}`] : [])).join(" · ");

interface Made { named: Named; meaning?: Meaning; inputs: Record<string, string>; title: string; runs: boolean; why?: string; needs: string[] }

function rowOf(m: Made): LauncherItem {
  const { recipe } = m.named, also = alsoWith(recipe, m.inputs);
  const open = { do: "open" as const, title: "Open the form", icon: "edit", view: "main", params: { recipeId: recipe.id, inputs: m.inputs } };
  const run = { do: "run" as const, title: "Run recipe", icon: "play", action: "recipes.run.v1", input: { id: recipe.id, inputs: m.inputs } };
  return {
    id: `say:${recipe.id}`, title: line(m.title, 200), subtitle: line(m.runs ? ["Runs now", also].filter(Boolean).join(" · ") : m.why ?? "Opens the form, filled in", 300), icon: iconOf(recipe.icon),
    ...(m.needs.length ? { tags: [{ text: `Needs ${m.needs.join(" and ")}`.slice(0, 40), tone: "warn" as const }] } : {}),
    actions: m.runs ? [run, open] : [open],
  };
}

const THING = { folder: "folder", path: "file", note: "note" } as const;

/** The rows for recipes. `run`: the words came after "run", so a name that is not finished counts too. */
async function recipeRows(typed: string, run: boolean, from: TypedFrom): Promise<{ items: LauncherItem[]; sure: boolean }> {
  const recipes = await from.recipes(), words = wordsAt(typed), named = namedRecipes(recipes, typed);
  let listed: readonly ListedSide[] | undefined;
  const can = async (r: Recipe): Promise<boolean> => { if (!runsAsIs({ ...r, inputs: [] })) return false; listed ??= await from.actions().catch(() => []); return runsHere(r, listed); };
  const needs = (r: Recipe): string[] => (listed?.length ? missingApps(r, new Set(listed.flatMap((a) => a.appId ?? []))) : []);

  // Its whole name and nothing more is that recipe, also when it goes on from another one's name.
  const exact = named.filter((n) => n.rank === 3 && !n.rest && !(n.short && words.length === 1 && n.recipe.builtin));
  const said = exact.length ? exact : run && !named.some((n) => n.rest && n.rank >= 2) ? recipes.filter((r) => holdsAll(r.title, words)).map((recipe): Named => ({ recipe, rank: 2, rest: "", short: false })) : [];
  if (said.length) {
    const one = said.length === 1, items: LauncherItem[] = [];
    for (const n of said.slice(0, SHOWN)) {
      const ready = !stillEmpty(n.recipe, {}).length && await can(n.recipe);
      // Opening it is what the search among the recipes offers already.
      if (!run && !ready) continue;
      items.push(rowOf({ named: n, inputs: {}, title: nameOf(n.recipe), runs: one && ready, needs: needs(n.recipe), ...(one && ready ? {} : { why: "Opens the form" }) }));
    }
    return { items, sure: true };
  }

  const filled: { n: Named; f: Filled }[] = [], clock = named.some((n) => n.rest) ? await from.clock() : { tz: 0 };
  for (const n of named.filter((x) => x.rest).slice(0, LOOKED)) filled.push({ n, f: await fillWith(n.recipe, n.rest, { names: from.names, clock, now: from.now }) });
  const meant = filled.filter((x) => x.f.meanings.length), items: LauncherItem[] = [], one = meant.length === 1;
  for (const { n, f } of meant.slice(0, SHOWN)) {
    const meaning = f.meanings[0] as Meaning, empty = stillEmpty(n.recipe, meaning.inputs);
    // One word after one word ("log dentist") is as likely a search.
    const guess = n.short && meaning.into.type === "text" && wordsAt(n.rest).length < 2;
    const sure = one && f.meanings.length === 1 && !meaning.others && n.rank >= 2 && !guess, runs = sure && !empty.length && await can(n.recipe);
    const why = meaning.others ? `${meaning.others} ${THING[meaning.into.type as keyof typeof THING]}s have this name. Opens the form to check which`
      : empty.length ? `Opens the form. Still to fill in: ${empty.map((i) => i.label).join(", ")}` : sure || guess ? "Opens the form, filled in" : "Opens the form, filled in, for you to check";
    items.push(rowOf({ named: n, meaning, inputs: meaning.inputs, title: sayTitle(n.recipe, meaning), runs, why, needs: needs(n.recipe) }));
  }
  if (items.length) return { items, sure: meant.some((x) => x.n.rank >= 2) };
  // Named in more than a word, and nothing is called what follows: said, instead of leaving the words without an answer.
  const lost = filled.find((x) => x.f.missing && x.n.rank >= 2 && !x.n.short);
  if (!lost?.f.missing) return { items, sure: false };
  return { items: [rowOf({ named: lost.n, inputs: {}, title: nameOf(lost.n.recipe), runs: false, needs: [], why: line(`No ${THING[lost.f.missing.kind]} is called “${lost.f.missing.name.slice(0, 60)}”. Opens the form to choose one`, 300) })], sure: true };
}

export async function typedAnswer(input: { query?: unknown } | undefined, from: TypedFrom): Promise<LauncherAnswer> {
  const query = typeof input?.query === "string" ? input.query.trim() : "", none: LauncherAnswer = { screen: "list", placeholder: "Search recipes", search: "app", items: [], empty: { title: "No recipe does that", text: "Type a recipe’s name, then what it is for." } };
  if (query.length < 2 || query.length > QUERY_MAX || /[\r\n]/.test(query)) return none;
  const ask = routineAsk(query);
  // Read once for one answer.
  const load = from.recipes;
  let read: Promise<readonly Recipe[]> | undefined;
  from = { ...from, recipes: () => (read ??= load()) };
  let routines: LauncherItem[] = [];
  if (ask) {
    const [{ routines: list, pause }, clock, recipes] = await Promise.all([from.routines(), from.clock(), ask.do === "run" ? from.recipes() : []]);
    const titles = new Map(recipes.map((r) => [r.id, r.title]));
    routines = routineRows(ask, { routines: list, pause, clock, now: from.now, titleOf: (id) => titles.get(id) });
    if (ask.do !== "run") return { ...none, items: routines.map((i) => ({ ...i, keywords: [keyOf(query)] })) } as LauncherAnswer;
  }
  // "Run" may be the first word of a name: looked for as typed first.
  let got = await recipeRows(query, false, from);
  if (!got.items.length && ask?.do === "run") got = await recipeRows(ask.words, true, from);
  const now = ask?.do === "run" && ask.now;
  // A recipe and a routine of that name: what was meant is not said, so the recipe opens instead of running.
  if (routines.length && !now) got.items = got.items.map((i) => (i.actions?.[0]?.do === "run" ? { ...i, subtitle: "Opens the form", actions: [...i.actions].reverse() } : i));
  const items = (now ? [...routines, ...got.items] : [...got.items, ...routines]).slice(0, SHOWN + 1), key = keyOf(query);
  // Rows for half a name carry no key: they stay where the launcher puts any app's things.
  return { ...none, items: items.map((i) => ((got.sure || routines.includes(i)) && launcherLineOk(key, KEY_MAX) ? { ...i, keywords: [key] } : i)) } as LauncherAnswer;
}
