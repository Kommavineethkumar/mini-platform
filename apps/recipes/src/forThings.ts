// "Run a recipe on these": another app opens Recipes with several picked things (`params.forThings`, @mini/sdk/run-on-several), and
// Recipes offers the recipes that take all of them (ui/PickForSeveral.tsx). A recipe takes them in one of two ways:
//
//   together  it has an input for several (`multiline`) of their kind: one run for all of them, with one Undo.
//   each      it takes one: it runs once for each, one after another, as "Run for a list" does (runList.ts), whose rules hold.
//
// Each thing is checked as one alone is (forThing.ts), and what can't be used is counted, never dropped in silence. Pure.
import { SEVERAL_MAX, SEVERAL_MORE, WHY_LEFT, type LeftOut, type WhyLeft } from "@mini/sdk/run-on-several";
import { type Recipe, type RecipeInput, TEXT_LINES, resolveInputs, stepName } from "./core";
import { type ForThing, INPUT_FOR, THING_WORD, type ThingKind, inputFor, inputsWith, readForThing } from "./forThing";
import { type ListItem, listOffer } from "./runList";
import { wholePath } from "./stepEach";
import type { RecipeForm } from "./ui/Editor";

export interface Picked { things: ForThing[]; /** The next ones, for a recipe that runs once for each: offered when those are done. */ more?: ForThing[]; /** What the sending app, or the check here, left out. */ left: LeftOut[] }

const LEFT_MOST = 100_000;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The things another app handed over, or null when none of them is one Recipes knows. */
export function readForThings(raw: unknown): Picked | null {
  if (!isObj(raw) || !Array.isArray(raw.things)) return null;
  const counts = new Map<WhyLeft, number>(), more = (why: WhyLeft, n: number) => counts.set(why, (counts.get(why) ?? 0) + n);
  for (const l of Array.isArray(raw.left) ? raw.left.slice(0, 20) : []) {
    const why = isObj(l) ? WHY_LEFT.find((w) => w === l.why) : undefined;
    if (why && isObj(l) && typeof l.n === "number" && Number.isInteger(l.n) && l.n > 0) more(why, Math.min(l.n, LEFT_MOST));
  }
  const things: ForThing[] = [], seen = new Set<string>();
  for (const r of raw.things) {
    const thing = readForThing(r);
    if (!thing || /[\r\n]/.test(thing.value)) { more("elsewhere", 1); continue; }
    if (seen.has(thingKey(thing))) continue;
    seen.add(thingKey(thing));
    if (things.length < SEVERAL_MAX) things.push(thing); else more("over", 1);
  }
  const after: ForThing[] = [];
  for (const r of Array.isArray(raw.more) ? raw.more.slice(0, SEVERAL_MORE) : []) {
    const thing = readForThing(r);
    if (thing && !/[\r\n]/.test(thing.value) && !seen.has(thingKey(thing))) { seen.add(thingKey(thing)); after.push(thing); }
  }
  return things.length ? { things, ...(after.length ? { more: after } : {}), left: WHY_LEFT.flatMap((why) => { const n = counts.get(why); return n ? [{ why, n }] : []; }) } : null;
}
export const thingKey = (t: ForThing): string => `${t.kind} ${t.value}`;
export const kindsOf = (things: readonly ForThing[]): ThingKind[] => [...new Set(things.map((t) => t.kind))];

// ---------------------------------------------------------------- which recipes take them

export type Way = { how: "together"; input: RecipeInput } | { how: "each" } | { how: "one"; why: string };

/** How `recipe` takes all of `things`: in one run, once for each, or only one at a time (and why). Null when it takes no such thing. */
export function wayFor(recipe: Recipe, things: readonly ForThing[]): Way | null {
  const [kind, ...others] = kindsOf(things);
  if (!kind) return null;
  if (!others.length) {
    const many = recipe.inputs.filter((i) => i.multiline && i.type === INPUT_FOR[kind]), input = many.find((i) => i.required) ?? many[0];
    if (input) return { how: "together", input };
  }
  const into = things.map((t) => inputFor(recipe, t));
  if (into.some((i) => !i)) return null;
  // Kinds that go into inputs of their own: a run for a file has no folder to give, so none of them may be needed.
  if (others.length && into.some((i) => i?.required && !i.default)) return null;
  if (recipe.prompt.trim()) return { how: "one", why: "Your agent does part of it." };
  const offer = listOffer(recipe);
  return offer.offered ? { how: "each" } : { how: "one", why: offer.why?.replace(/^It can’t run for a list: /, "").replace(/^./, (c) => c.toUpperCase()) ?? "It has no steps yet." };
}

export interface Fits { recipe: Recipe; way: Way }
/** The recipes that take all of `things`, best first, and the ones that take only one of them at a time. */
export function recipesForAll(recipes: readonly Recipe[], things: readonly ForThing[], installed: ReadonlySet<string>): { fits: Fits[]; one: Fits[] } {
  const all = recipes.flatMap((recipe): Fits[] => { const way = wayFor(recipe, things); return way ? [{ recipe, way }] : []; });
  const rank = ({ recipe: r, way }: Fits): number => {
    const own = new Set(way.how === "together" ? [way.input.name] : things.map((t) => inputFor(r, t)?.name));
    return (installed.size > 0 && r.apps.some((a) => !installed.has(a)) ? 8 : 0) + (r.inputs.some((i) => !own.has(i.name) && i.required && !i.default) ? 4 : 0) + (way.how === "together" ? 0 : 2) + (r.builtin ? 1 : 0);
  };
  const best = (l: Fits[]) => l.map((f) => ({ f, at: rank(f) })).sort((a, b) => a.at - b.at || a.f.recipe.title.localeCompare(b.f.recipe.title)).map((x) => x.f);
  return { fits: best(all.filter((f) => f.way.how !== "one")), one: best(all.filter((f) => f.way.how === "one")) };
}

/** Does one run of this recipe take `n` things in `input`? Its steps say how many lines they read; without a number that is few. */
const readsAll = (recipe: Recipe, input: RecipeInput, n: number): boolean => {
  const reads = recipe.steps.filter((s) => s.action === TEXT_LINES && wholePath(String(s.input?.text ?? ""))?.replace(/^inputs\./, "") === input.name);
  return reads.length > 0 && reads.every((s) => Number(s.input?.limit) >= n);
};
/** For one run on all of them: the next ones (`more`) go with the first where the recipe reads that many, so none is left for later. */
export function withMore(recipe: Recipe, picked: Picked): Picked {
  const way = wayFor(recipe, picked.things), all = [...picked.things, ...(picked.more ?? [])];
  if (!picked.more?.length || way?.how !== "together" || !all.every((t) => t.kind === all[0]?.kind) || !readsAll(recipe, way.input, all.length)) return picked;
  const n = picked.more.length;
  return { things: all, left: picked.left.flatMap((l) => (l.why !== "over" ? [l] : l.n > n ? [{ ...l, n: l.n - n }] : [])) };
}

/** The inputs that the things fill, by name: the person is not asked for these. */
export const filledBy = (recipe: Recipe, things: readonly ForThing[]): Set<string> => new Set(things.flatMap((t) => inputFor(recipe, t)?.name ?? []));

/** Every run's inputs, one run for each thing. Throws, as a run does, when an input that stays the same is missing or wrong. */
export const thingItems = (recipe: Recipe, same: Readonly<Record<string, string>>, things: readonly ForThing[]): ListItem[] =>
  things.map((t) => ({ name: t.title, value: thingKey(t), inputs: resolveInputs(recipe, { ...same, ...inputsWith(recipe, t) }) }));

/** The things as an input for several holds them: one on each line. */
export const linesOf = (things: readonly ForThing[]): string => things.map((t) => t.value).join("\n");

/**
 * The step that puts the same words into one and the same note at every run, or undefined. Notes takes the lines of one run
 * out again only while it can tell which they are, so of fifty runs most can't be undone: that is said before they run.
 */
export function addsToOneNote(recipe: Recipe, things: readonly ForThing[]): string | undefined {
  const own = [...filledBy(recipe, things)];
  const varies = (v: unknown) => typeof v === "string" && (/\{\{\s*steps\b/.test(v) || own.some((n) => new RegExp(`\\{\\{\\s*(?:inputs\\.)?${n}\\s*\\}\\}`).test(v)));
  const step = things.length > 1 ? recipe.steps.find((s) => s.action === "notes.append.v1" && !varies(s.input?.title) && !varies(s.input?.id) && (s.input?.replace === true || !varies(s.input?.text))) : undefined;
  return step && stepName(step);
}

// ---------------------------------------------------------------- in words

/** "7 notes", "5 files and 2 folders". */
export function thingsWords(things: readonly ForThing[]): string {
  const parts = kindsOf(things).map((k) => { const n = things.filter((t) => t.kind === k).length; return `${n} ${THING_WORD[k]}${n === 1 ? "" : "s"}`; });
  return parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

const LEFT_WORDS: Record<WhyLeft, readonly [one: string, many: string]> = {
  private: ["1 is private, so it was left out.", "are private, so they were left out."],
  closed: ["1 may hold passwords or keys, so it was left out.", "may hold passwords or keys, so they were left out."],
  shared: ["1 is in your team’s space, where a recipe can’t read it.", "are in your team’s space, where a recipe can’t read them."],
  runs: ["1 is a recipe or a notebook with a Run of its own.", "are recipes or notebooks with a Run of their own."],
  elsewhere: ["1 is not where a recipe can read it.", "are not where a recipe can read them."],
  unsaved: ["1 has no web address.", "have no web address."],
  over: ["You picked 1 more. A recipe takes up to {most} at a time, so pick that one again after this.", "more were picked. A recipe takes up to {most} at a time, so pick those again after this."],
};
/** For runs one for each: the next ones that `recipe` takes, which are run after the first (`more`), the line about those, and what is still left out. */
export function leftAfter({ left, more: all }: Pick<Picked, "left" | "more">, recipe: Recipe): { left: LeftOut[]; more?: ForThing[]; next?: string } {
  const more = (all ?? []).filter((t) => inputFor(recipe, t)), n = more.length;
  if (!n) return { left };
  return { more, left: left.flatMap((l) => (l.why !== "over" ? [l] : l.n > n ? [{ ...l, n: l.n - n }] : [])), next: `You picked ${n} more. ${n === 1 ? "It can" : "They can"} be run after these.` };
}
/** What was left out and why, a sentence for each reason. `most`: how many this recipe takes at a time. */
export const leftLine = (left: readonly LeftOut[], most = SEVERAL_MAX): string => left.map(({ why, n }) => { const [one, many] = LEFT_WORDS[why]; return n === 1 ? one : `${n.toLocaleString("en-US")} ${many}`; }).join(" ").replace("{most}", String(most));

/** What "Make one" starts the editor with: an input for each kind that was picked, and steps to add. */
export function starterForAll(things: readonly ForThing[]): RecipeForm {
  const kinds = kindsOf(things);
  return {
    title: "", description: "", icon: "wand", category: "other", mode: "ask", picked: [], steps: [], prompt: "",
    inputs: kinds.map((k) => ({ name: k, label: THING_WORD[k].replace(/^./, (c) => c.toUpperCase()), type: INPUT_FOR[k], required: kinds.length === 1, optionsText: "" })),
  };
}
