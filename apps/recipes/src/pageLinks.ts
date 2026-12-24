// Which recipes and routines name a web page (`page.links`, sdk/js/src/pageLinks.ts): a recipe with a page of its own in its steps,
// its instructions or an answer it starts with, and a routine by the answers it was given ("Watch a web page", every morning, on
// this page). An address that is a secret (a webhook, a link that signs in) is no page and stays here (lastAnswers.ts). Pure.
import { pageLinksCollector, pagesIn, type PageLinks } from "@mini/sdk/page-links";
import { describeWhen, type Recipe, type RecipeInput, type Routine } from "./core";
import { secretInput, secretValue } from "./lastAnswers";

/** Every text inside a step's input, however deep it lies. */
function textsIn(v: unknown, depth = 0): string[] {
  if (typeof v === "string") return [v];
  if (!v || typeof v !== "object" || depth > 8) return [];
  return Object.values(v).flatMap((x) => textsIn(x, depth + 1));
}

/** The addresses written out in full: one with a `{{template}}` in it is another page each time. */
const fixedPages = (texts: readonly unknown[]): string[] => texts.flatMap((t) => pagesIn(t)).filter((p) => !p.includes("{{") && !secretValue(p));

const pagesOfRecipe = (r: Recipe): string[] => {
  const inputs = r.inputs ?? [];
  return fixedPages([...inputs.filter((i) => !secretInput(i)).map((i) => i.default), ...(r.steps ?? []).flatMap((s) => textsIn(s.input)), r.prompt]);
};

function pagesOfRoutine(r: Routine, inputs: readonly RecipeInput[]): string[] {
  const secret = new Set(inputs.filter(secretInput).map((i) => i.name));
  return fixedPages([...Object.entries(r.inputs ?? {}).flatMap(([name, v]) => (secret.has(name) || secretInput({ name, label: name }) ? [] : [v])), r.heartbeat?.prompt]);
}

export function recipePageLinks(recipes: readonly Recipe[], routines: readonly Routine[]): PageLinks {
  const found = pageLinksCollector();
  const byId = new Map(recipes.map((r) => [r.id, r]));
  /** One that was stored in a shape this build cannot read is left out, and the others still answer. */
  const each = <T>(list: readonly T[], one: (x: T) => void) => { for (const x of list) try { one(x); } catch { /* left out */ } };
  each(recipes, (r) => {
    found.add({ id: `recipe:${r.id}`, title: r.title || "Untitled recipe", kind: "Recipe", updatedAt: r.updatedAt ?? r.createdAt, open: { view: "main", params: { recipeId: r.id } } }, pagesOfRecipe(r));
  });
  each(routines, (r) => {
    if (r.note) return; // its text is a note's, and Notes answers for that
    const recipe = byId.get(r.recipeId);
    found.add({ id: `routine:${r.id}`, title: r.label || recipe?.title || "Routine", kind: "Routine", sub: r.schedule.kind === "cron" ? "Custom schedule" : describeWhen(r), updatedAt: r.updatedAt, open: { view: "main", params: { tab: "routines", routineId: r.id } } }, pagesOfRoutine(r, recipe?.inputs ?? []));
  });
  return found.answer();
}
