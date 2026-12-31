// Recipe files, in and out. In: schema.org recipes (the JSON-LD that recipe pages carry, saved as a page or as JSON), what Paprika
// and Mealie export, and a recipe as plain text or Markdown. Out: schema.org JSON that Mini reads back as it was, and Markdown to
// read. What a file says becomes the fields of a dish, held to the same rules as a dish that is typed. Pure; opening packed files
// is recipeOpen.ts.
//
// The shapes of Paprika's and Mealie's files are written from memory of their exports and Mealie's API, not checked against them.
import { htmlText, looksLikeHtml } from "@mini/bring/html";
import { cutTo, type Dish, type DishFields, dishProblem, flat, LIMITS, minutesText, oneLine, readLink, readTags, tidyFields } from "./dish";
import { readIngredient, tidyLine } from "./ingredient";
import { readMinutes, readWhole } from "./paste";

/** The fields of one recipe, tidy and within what a dish can hold. */
export type Recipe = DishFields & { name: string };
export interface LeftRecipe { text: string; why: string }
export interface RecipesRead { recipes: Recipe[]; left: LeftRecipe[]; /** Where the photo of a recipe is: a `data:` address, or its path in the ZIP the recipe came in. recipeOpen.ts gets them. */ photos: Map<Recipe, string>; /** Something in the file that Cookbook does not keep. */ pictures: boolean; ratings: boolean; nutrition: boolean; /** Notes too long to keep whole. */ cut: number }

export const RECIPES_MAX = 2000;
export const nothingRead = (): RecipesRead => ({ recipes: [], left: [], photos: new Map(), pictures: false, ratings: false, nutrition: false, cut: 0 });

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const listOf = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);
/** What a Mini file says about itself: its words are taken as they are, never read as HTML. */
const GENERATOR = "Mini Cookbook 1";
/** Longer than any field of a dish: what is past it would be cut anyway. */
const TEXT_MAX = 100_000;

// ------------------------------------------------------------------ in: single values

type Say = (v: unknown) => string;
const ownWords: Say = (v) => (typeof v === "string" ? v.slice(0, TEXT_MAX) : typeof v === "number" ? String(v) : "");
/** Pages put HTML in their recipes: `&amp;`, `<p>`. */
const webWords: Say = (v) => { const t = ownWords(v); return looksLikeHtml(t) ? htmlText(t) : t; };
/** The words of a thing that has a name, as tags and categories are written in some files. */
const named = (say: Say, v: unknown): string => say(isObj(v) ? v.name : v);

/** "PT1H30M", "P0DT45M", "1 hour 30 min" or a number of minutes. */
export function minutesOf(v: unknown): number | undefined {
  const t = ownWords(v).trim().slice(0, 80), iso = /^P(?:(\d{1,3})D)?(?:T(?:(\d{1,4}(?:[.,]\d+)?)H)?(?:(\d{1,6}(?:[.,]\d+)?)M)?(?:\d+(?:[.,]\d+)?S)?)?$/i.exec(t), n = (s?: string): number => Number((s ?? "0").replace(",", "."));
  const m = iso ? Math.round(n(iso[1]) * 1440 + n(iso[2]) * 60 + n(iso[3])) : /^\d{1,5}$/.test(t) ? Number(t) : (readMinutes(t) ?? 0);
  return m >= 1 && m <= LIMITS.minutes ? m : undefined;
}
/** "4", "4 servings", "Serves 4 to 6", ["4", "4 servings"]: the first number. */
export function servesOf(v: unknown): number | undefined {
  for (const x of listOf(v)) { const n = Number(/\d{1,4}/.exec(ownWords(isObj(x) ? x.value : x))?.[0]); if (n >= 1 && n <= LIMITS.serves) return n; }
  return undefined;
}

function ingredientsOf(say: Say, v: unknown): string[] {
  return listOf(v).flatMap((x) => {
    if (!isObj(x)) return say(x).split("\n");
    // Mealie keeps the parts of a line apart, and the line as it was read beside them.
    const amount = typeof x.quantity === "number" && x.quantity > 0 ? String(Math.round(x.quantity * 100) / 100) : "";
    const line = say(x.display) || say(x.originalText) || say(x.text) || [amount, named(say, x.unit), named(say, x.food), say(x.note)].filter(Boolean).join(" ") || say(x.name);
    return [...(say(x.title).trim() ? [`${say(x.title).trim().replace(/:$/, "")}:`] : []), line];
  });
}

/** Steps as text, a list of texts, HowToStep, or HowToSection with steps in it. The name of a section begins its first step. */
function stepsOf(say: Say, v: unknown, deep = 0): string[] {
  if (deep > 4) return [];
  return listOf(v).flatMap((x) => {
    if (!isObj(x)) return say(x).split("\n");
    const inside = x.itemListElement ?? x.steps;
    const steps = inside === undefined ? say(x.text ?? x.name ?? x.description).split("\n").filter((s) => s.trim()) : stepsOf(say, inside, deep + 1);
    const title = oneLine(say(inside === undefined ? x.title : x.name)).replace(/:$/, "");
    return title && steps.length ? [`${title}: ${steps[0]}`, ...steps.slice(1)] : steps;
  });
}

/** Words longer than a line of a dish holds, on several lines, broken after a sentence where there is one, or else between two words. */
function shortLines(words: string, max: number): string[] {
  const out: string[] = [];
  let rest = words.trim();
  while (rest.length > max) {
    const part = cutTo(rest, max), at = Math.max(part.lastIndexOf(". "), part.lastIndexOf("! ")), space = part.lastIndexOf(" "), cut = at > 200 ? at + 1 : space > 0 ? space : part.length;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  return rest ? [...out, rest] : out;
}

// ------------------------------------------------------------------ in: one recipe

interface Found { name: string; serves?: number; minutes?: number; ingredients: string[]; steps: string[]; notes: string[]; source: string; tags: string[]; photo?: string }

/** Holds what was found to the rules of a dish, and adds it, or says why not. A dish of Mini's own may be only a name. */
function take(out: RecipesRead, f: Found, own = false): void {
  const link = readLink(f.source.slice(0, 2 * LIMITS.source)), notes = f.notes.map((n) => n.trim()).filter(Boolean).join("\n\n");
  if (notes.length > LIMITS.notes) out.cut++;
  const recipe = tidyFields({
    name: cutTo(oneLine(f.name.slice(0, 1000)), LIMITS.name).trim(), ...(f.serves ? { serves: f.serves } : {}), ...(f.minutes ? { minutes: f.minutes } : {}),
    ingredients: f.ingredients.flatMap((l) => shortLines(l, LIMITS.ingredient)), steps: f.steps.flatMap((l) => shortLines(l, LIMITS.step)), notes: cutTo(notes, LIMITS.notes) || null, source: link && link.length <= LIMITS.source ? link : null,
    tags: readTags(f.tags.join(",")).filter((t) => t.length <= LIMITS.tag).slice(0, LIMITS.tags),
  });
  const text = recipe.name || "A recipe without a name";
  const why = !recipe.name ? "It has no name" : !own && !recipe.ingredients?.length && !recipe.steps?.length ? "No ingredients and no steps were found" : dishProblem(recipe)?.text.replace(/\.$/, "");
  if (why || !recipe.name) out.left.push({ text, why: why ?? "" });
  else {
    const kept: Recipe = { ...recipe, name: recipe.name };
    out.recipes.push(kept);
    if (f.photo) out.photos.set(kept, f.photo);
  }
}

const typeIs = (v: Json, type: string): boolean => listOf(v["@type"]).some((t) => typeof t === "string" && t.replace(/^https?:\/\/schema\.org\//, "") === type);
const isPaprika = (v: Json): boolean => typeof v.name === "string" && (typeof v.directions === "string" || typeof v.ingredients === "string");
const isRecipe = (v: Json): boolean => typeIs(v, "Recipe") || (typeof v.name === "string" && Array.isArray(v.recipeIngredient));

/** Said of Mealie's pictures: which one it is, is a code, and the file lies in a folder beside the recipe. */
export const BESIDE = "beside:";
/** Where the photo of a recipe is, when it is in the file at all. A web address is not: nothing a file names is fetched. */
function photoIn(v: Json, own: boolean): string {
  const raw = [v.photo_data, ...listOf(v.photos).map((p) => (isObj(p) ? p.data : ""))].find((p): p is string => typeof p === "string" && /^[A-Za-z0-9+/\s]{40,}={0,2}\s*$/.test(p));
  if (raw) return `data:image/jpeg;base64,${raw.replace(/\s+/g, "")}`;
  for (const x of listOf(v.image)) {
    const said = isObj(x) ? x.url ?? x.contentUrl : x, at = typeof said === "string" ? said : "";
    if (/^data:image\/[a-z+.-]+;base64,/i.test(at)) return at;
    if (at.length <= 1000 && !/^[a-z][a-z0-9+.-]*:/i.test(at) && /\.(?:jpe?g|png|webp|gif|heic|avif)$/i.test(at)) return at;
    if (!own && /^[\w-]{1,40}$/.test(at) && typeof v.slug === "string") return `${BESIDE}${at}`;
  }
  return "";
}

function readOne(out: RecipesRead, v: Json, own: boolean): void {
  const say = own ? ownWords : webWords, has = (x: unknown): boolean => listOf(x).some((y) => (isObj(y) ? Object.keys(y).length > 0 : y !== "" && y !== false && y !== 0));
  const photo = photoIn(v, own);
  if (!photo && (has(v.image) || has(v.photo_data) || has(v.photo))) out.pictures = true;
  if (has(v.aggregateRating) || has(v.rating)) out.ratings = true;
  if (has(v.nutrition) || has(v.nutritional_info)) out.nutrition = true;
  if (isPaprika(v) && !isRecipe(v)) {
    const total = minutesOf(v.total_time), parts = (minutesOf(v.prep_time) ?? 0) + (minutesOf(v.cook_time) ?? 0);
    take(out, {
      name: say(v.name), serves: servesOf(v.servings), minutes: total ?? (parts || undefined), ingredients: say(v.ingredients).split("\n"), steps: say(v.directions).split("\n"),
      notes: [say(v.description), say(v.notes)], source: ownWords(v.source_url), tags: listOf(v.categories).map((c) => named(say, c)), photo,
    });
    return;
  }
  const total = minutesOf(v.totalTime), parts = (minutesOf(v.prepTime) ?? 0) + (minutesOf(v.cookTime) ?? minutesOf(v.performTime) ?? 0);
  const page = isObj(v.mainEntityOfPage) ? v.mainEntityOfPage["@id"] : v.mainEntityOfPage;
  take(out, {
    name: named(say, v), serves: servesOf(v.recipeServings) ?? servesOf(v.recipeYield) ?? servesOf(v.yield), minutes: total ?? (parts || undefined),
    ingredients: ingredientsOf(say, v.recipeIngredient ?? v.ingredients), steps: stepsOf(say, v.recipeInstructions),
    notes: [say(v.description), ...listOf(v.notes).map((n) => (isObj(n) ? [say(n.title), say(n.text)].filter(Boolean).join(": ") : say(n)))],
    source: [v.url, v.orgURL, v.isBasedOn, page].map(ownWords).find((u) => readLink(u) && /^https?:/i.test(u)) ?? "",
    tags: [v.keywords, v.tags, v.recipeCategory, v.recipeCuisine].flatMap(listOf).map((t) => named(say, t)), photo,
  }, own);
}

/** Where recipes are kept inside a larger object. */
const HOLDERS = ["@graph", "mainEntity", "itemListElement", "item", "hasPart", "recipes", "recipe", "items", "data"] as const;
function walk(out: RecipesRead, v: unknown, own: boolean, deep = 0): void {
  if (deep > 8 || out.recipes.length + out.left.length >= RECIPES_MAX) return;
  if (Array.isArray(v)) { for (const x of v) walk(out, x, own, deep + 1); return; }
  if (!isObj(v)) return;
  if (isRecipe(v) || isPaprika(v)) readOne(out, v, own);
  else for (const k of HOLDERS) if (Object.hasOwn(v, k)) walk(out, v[k], own, deep + 1);
}

// ------------------------------------------------------------------ in: a file

function parse(text: string): unknown {
  try { return JSON.parse(text); } catch { /* many pages leave line breaks inside their texts */ }
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this takes out.
  try { return JSON.parse(text.replace(/[\u0000-\u001f]+/g, " ")); } catch { return undefined; }
}

/** The JSON-LD blocks of a page. One pass, so a damaged page costs no more than its length. */
function blocksIn(html: string): string[] {
  const out: string[] = [], open = /<script/gi, close = /<\/script/gi;
  for (let m = open.exec(html); m; m = open.exec(html)) {
    const start = html.indexOf(">", m.index);
    if (start < 0) break;
    close.lastIndex = start;
    const end = close.exec(html)?.index;
    if (end === undefined) break;
    if (/application\/ld\+json/i.test(html.slice(m.index, Math.min(start, m.index + 500)))) out.push(html.slice(start + 1, end));
    open.lastIndex = end;
  }
  return out;
}

const title = (path: string): string => path.slice(path.lastIndexOf("/") + 1).replace(/\.[a-z0-9]{1,14}$/i, "");

/** Adds the recipes in one text to `out`. `path` says what kind it is, and stands in for a missing name. */
export function readRecipes(out: RecipesRead, path: string, text: string): void {
  const before = out.recipes.length + out.left.length, plain = text.replace(/^\ufeff/, ""), none = (why: string): void => { if (out.recipes.length + out.left.length === before) out.left.push({ text: path, why }); };
  if (/\.html?$/i.test(path) || /^\s*<(?:!doctype html|html)\b/i.test(plain)) {
    for (const block of blocksIn(plain)) walk(out, parse(block), false);
    none("This page holds no recipe that Mini can read. Copy the recipe and use Paste a whole recipe");
    return;
  }
  if (/\.(?:json|paprikarecipe)$/i.test(path) || /^\s*[[{]\s*["{[]/.test(plain)) {
    const v = parse(plain);
    walk(out, v, isObj(v) && v.generator === GENERATOR);
    none(v === undefined ? "This file is damaged, so it could not be read" : "No recipe was found in it");
    return;
  }
  // Notes apps put a block of their own between two lines of dashes on top.
  const front = /^---\r?\n/.test(plain) ? plain.indexOf("\n---", 3) : -1, words = front > 0 ? plain.slice(plain.indexOf("\n", front + 1) + 1 || plain.length) : plain;
  const r = readWhole(words.slice(0, 5 * TEXT_MAX));
  take(out, { name: r.name || title(path), serves: r.serves, minutes: r.minutes ?? undefined, ingredients: r.ingredients, steps: r.steps, notes: [r.notes ?? ""], source: r.source ?? "", tags: r.tags });
}

// ------------------------------------------------------------------ before it is added

export interface Plan { add: Recipe[]; known: number; /** Recipes of the file with the name of another in it. */ twice: number }
/** A dish that is there already, by its name, is not added again. */
export function planRecipes(recipes: readonly Recipe[], names: readonly string[]): Plan {
  const there = new Set(names.map(flat)), seen = new Set<string>(), plan: Plan = { add: [], known: 0, twice: 0 };
  for (const r of recipes) {
    const key = flat(r.name);
    if (there.has(key)) plan.known++; else if (seen.has(key)) plan.twice++; else { seen.add(key); plan.add.push(r); }
  }
  return plan;
}

/** What stays behind, in a sentence, or "". */
export function behindWords(r: Pick<RecipesRead, "pictures" | "ratings" | "nutrition">): string {
  const what = [r.pictures ? "pictures" : "", r.ratings ? "ratings" : "", r.nutrition ? "nutrition facts" : ""].filter(Boolean);
  return what.length ? `What does not come along: ${what.length === 1 ? what[0] : `${what.slice(0, -1).join(", ")} and ${what[what.length - 1]}`}.` : "";
}

// ------------------------------------------------------------------ out

export type DishFile = Omit<Dish, "v" | "id" | "at">;

/** Dishes as schema.org recipes, which other recipe apps read too. */
export const recipesJson = (dishes: readonly DishFile[], /** Where the photo of a dish is: in it, or a file beside it. */ photoAt: (d: DishFile) => string | undefined = () => undefined): Json => ({
  "@context": "https://schema.org", generator: GENERATOR,
  "@graph": dishes.map((d) => ({
    "@type": "Recipe", name: d.name, recipeYield: `${d.serves} servings`, ...(d.minutes ? { totalTime: `PT${d.minutes}M` } : {}), recipeIngredient: d.ingredients,
    recipeInstructions: d.steps.map((text) => ({ "@type": "HowToStep", text })), ...(d.notes ? { description: d.notes } : {}), ...(d.source ? { url: d.source } : {}), ...(d.tags.length ? { keywords: d.tags } : {}), ...(photoAt(d) ? { image: photoAt(d) } : {}),
  })),
});

/** A dish as Markdown, in the shape that "Paste a whole recipe" reads. */
export function recipeMarkdown(d: DishFile): string {
  const lines = d.ingredients.map((l) => { const i = readIngredient(l); return i.head ? `\n**${i.text}:**\n` : `- ${tidyLine(l)}`; }).join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return `${[
    `# ${d.name}`, [`Serves ${d.serves}`, d.minutes ? `Time: ${minutesText(d.minutes)}` : "", d.tags.length ? `Tags: ${d.tags.join(", ")}` : "", d.source ?? ""].filter(Boolean).join("  \n"),
    lines ? `## Ingredients\n\n${lines}` : "", d.steps.length ? `## Method\n\n${d.steps.map((s, i) => `${i + 1}. ${s}`).join("\n")}` : "", d.notes ? `## Notes\n\n${d.notes}` : "",
  ].filter(Boolean).join("\n\n")}\n`;
}
