// A dish: what is kept of it, what it may hold, how it is found and how it is served to more or fewer people. Pure.
import { hasUnread, type Ingredient, LINE_MAX, readIngredient, scaleIngredient, tidyLine } from "./ingredient";
import { shopName } from "./food";
import { isPhotoId } from "./photos";

export interface Dish {
  v: 1; id: string; name: string; serves: number;
  /** Minutes from start to table, when the person wrote it down. */
  minutes?: number;
  /** Lines as the person wrote them. They are read again each time, so a better reading reaches old dishes too. */
  ingredients: string[]; steps: string[]; notes?: string;
  /** The web page it came from, http or https only. */
  source?: string;
  /** The id of its photo, which is kept beside the dishes (photos.ts). */
  photo?: string;
  tags: string[]; at: number;
}
/** What is known of a dish without opening it: one line of the list. */
export interface DishRow {
  id: string; name: string; serves: number; minutes: number | null; tags: string[]; /** What it is made of, for searching. */ items: string[];
  /** The web page it came from, "" without one. Not there in a row kept before version 0.2.0: then only the dish itself knows. */
  page?: string;
  /** The id of its photo, when it has one. */ photo?: string;
}
/** What can be written about a dish. `null` empties a field that may be empty. */
export interface DishFields { name?: string; serves?: number; minutes?: number | null; ingredients?: string[]; steps?: string[]; notes?: string | null; source?: string | null; photo?: string | null; tags?: string[] }

export const LIMITS = { name: 120, ingredients: 100, ingredient: LINE_MAX, steps: 80, step: 2000, notes: 5000, source: 1000, tags: 12, tag: 30, serves: 1000, minutes: 7 * 24 * 60, dishes: 1000 } as const;
export const SERVES = 4;

// ------------------------------------------------------------------ writing one down

/** The first `max` characters, and never half of an emoji. */
export const cutTo = (s: string, max: number): string => s.slice(0, max).replace(/\p{Cs}$/u, "");
export const oneLine = (s: string): string => s.replace(/[\s\u00a0\u200b]+/g, " ").trim();
/** Several lines, each tidy, with at most one empty line between them. */
const manyLines = (s: string): string => s.replace(/\r\n?/g, "\n").split("\n").map((l) => oneLine(l)).join("\n").replace(/\n{3,}/g, "\n\n").trim();

/** A web address in its parts: how it is read, where, and the rest. Written out, because the worker has no `URL`. */
const ADDRESS = /^(https?):\/\/([\p{L}\p{N}](?:[\p{L}\p{N}.-]*[\p{L}\p{N}])?)(:\d{1,5})?(?:([/?#])([^\s\\<>"`{}|^]*))?$/iu;
/** "example.com/dal" is meant as a web page; anything that is not http or https is refused. */
export function readLink(text: string): string | null {
  const t = text.trim(), m = ADDRESS.exec(/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(t) ? `https://${t}` : t), host = m?.[2]?.toLowerCase() ?? "";
  if (!m || !host.includes(".") || host.includes("..")) return null;
  const [, scheme = "", , port = "", mark = "", rest = ""] = m;
  return `${scheme.toLowerCase()}://${host}${port}/${mark === "/" ? "" : mark}${rest}`;
}

/** Tags as typed, with commas between, each once. */
export function readTags(text: string): string[] {
  const seen = new Set<string>();
  return text.split(/[,;\n]/).map((t) => oneLine(t).replace(/^#/, "")).filter((t) => { const k = t.toLowerCase(); if (!t || seen.has(k)) return false; seen.add(k); return true; });
}

/** The typed or pasted lines of one box: empty ones dropped, bullets and step numbers taken off. */
export const ingredientLines = (text: string): string[] => text.split(/\r\n?|\n/).map(tidyLine).filter(Boolean);
export const stepLines = (text: string): string[] => text.split(/\r\n?|\n/).map(tidyStep).filter(Boolean);
export const tidyStep = (raw: string): string => stepText(tidyLine(raw));
/** "2. 10 minutes later" is the second step too; "1.5 l water" begins with an amount. */
const STEP_NUMBER = /^\s*(?:step\s*)?\d{1,2}(?:\s*[.):]\s*(?=\D)|[.)]\s+(?=\d))/i;
const stepText = (s: string): string => s.replace(STEP_NUMBER, "").replace(/^step\s*\d{1,2}\s*$/i, "").trim();

/** What is wrong with the fields of a dish, as a sentence that says what to do, or null. */
export function dishProblem(f: DishFields): { field: keyof DishFields; text: string } | null {
  const bad = (field: keyof DishFields, text: string): { field: keyof DishFields; text: string } => ({ field, text });
  if (f.name !== undefined && !f.name) return bad("name", "Give the dish a name.");
  if (f.name !== undefined && f.name.length > LIMITS.name) return bad("name", `A name can be up to ${LIMITS.name} characters.`);
  if (f.serves !== undefined && !(Number.isInteger(f.serves) && f.serves >= 1 && f.serves <= LIMITS.serves)) return bad("serves", `Serves must be a whole number from 1 to ${LIMITS.serves}.`);
  if (f.minutes !== undefined && f.minutes !== null && !(Number.isInteger(f.minutes) && f.minutes >= 1 && f.minutes <= LIMITS.minutes)) return bad("minutes", "The time must be in whole minutes, like 45. Leave it empty when you do not know it.");
  if (f.ingredients && f.ingredients.length > LIMITS.ingredients) return bad("ingredients", `A dish can have up to ${LIMITS.ingredients} ingredients.`);
  if (f.ingredients?.some((i) => i.length > LIMITS.ingredient)) return bad("ingredients", `An ingredient can be up to ${LIMITS.ingredient} characters. Put a long one on several lines.`);
  if (f.steps && f.steps.length > LIMITS.steps) return bad("steps", `A dish can have up to ${LIMITS.steps} steps.`);
  if (f.steps?.some((s) => s.length > LIMITS.step)) return bad("steps", `A step can be up to ${LIMITS.step} characters. Put a long one on several lines.`);
  if (f.notes && f.notes.length > LIMITS.notes) return bad("notes", `Notes can be up to ${LIMITS.notes} characters.`);
  if (f.source && (f.source.length > LIMITS.source || readLink(f.source) !== f.source)) return bad("source", "Give a web address, like https://example.com/dal, or leave it empty.");
  if (f.photo && !isPhotoId(f.photo)) return bad("photo", "photo must be the id of a photo, or null for none.");
  if (f.tags && f.tags.length > LIMITS.tags) return bad("tags", `A dish can have up to ${LIMITS.tags} tags.`);
  if (f.tags?.some((t) => t.length > LIMITS.tag)) return bad("tags", `A tag can be up to ${LIMITS.tag} characters.`);
  return null;
}

/** Fields as they are kept: trimmed, without empty lines. */
export function tidyFields(f: DishFields): DishFields {
  const out: DishFields = {};
  if (f.name !== undefined) out.name = oneLine(f.name);
  if (f.serves !== undefined) out.serves = f.serves;
  if (f.minutes !== undefined) out.minutes = f.minutes;
  if (f.ingredients) out.ingredients = f.ingredients.flatMap(ingredientLines);
  if (f.steps) out.steps = f.steps.flatMap(stepLines);
  if (f.notes !== undefined) out.notes = manyLines(f.notes ?? "") || null;
  if (f.source !== undefined) { const s = (f.source ?? "").trim(); out.source = s ? readLink(s) ?? s : null; }
  if (f.photo !== undefined) out.photo = f.photo || null;
  if (f.tags) out.tags = readTags(f.tags.join(","));
  return out;
}

/** `was` with tidy fields written over it. */
export function withFields(was: Dish, f: DishFields): Dish {
  const { minutes, notes, source, photo, ...rest } = { ...was, ...Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined)) } as Dish & { minutes?: number | null; notes?: string | null; source?: string | null; photo?: string | null };
  return { ...rest, ...(minutes ? { minutes } : {}), ...(notes ? { notes } : {}), ...(source ? { source } : {}), ...(photo ? { photo } : {}) };
}

// ------------------------------------------------------------------ reading what was kept

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const texts = (v: unknown, max: number): string[] => (Array.isArray(v) ? v.filter((t): t is string => typeof t === "string" && t.trim() !== "").slice(0, max) : []);
const whole = (v: unknown, max: number): number | undefined => (typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= max ? v : undefined);

/** A dish from storage, or null when it is not one. */
export function readDish(v: unknown): Dish | null {
  if (!isObj(v) || typeof v.id !== "string" || typeof v.name !== "string" || !v.name.trim()) return null;
  const minutes = whole(v.minutes, LIMITS.minutes);
  return {
    v: 1, id: v.id, name: v.name, serves: whole(v.serves, LIMITS.serves) ?? SERVES, ingredients: texts(v.ingredients, LIMITS.ingredients), steps: texts(v.steps, LIMITS.steps), tags: texts(v.tags, LIMITS.tags),
    at: typeof v.at === "number" ? v.at : 0, ...(minutes ? { minutes } : {}), ...(typeof v.notes === "string" && v.notes ? { notes: v.notes } : {}),
    // Checked again on the way out: what is shown can be pressed.
    ...(typeof v.source === "string" && readLink(v.source) === v.source ? { source: v.source } : {}), ...(isPhotoId(v.photo) ? { photo: v.photo } : {}),
  };
}

export function readRow(v: unknown): DishRow | null {
  if (!isObj(v) || typeof v.id !== "string" || typeof v.name !== "string" || !v.name) return null;
  return { id: v.id, name: v.name, serves: whole(v.serves, LIMITS.serves) ?? SERVES, minutes: whole(v.minutes, LIMITS.minutes) ?? null, tags: texts(v.tags, LIMITS.tags), items: texts(v.items, LIMITS.ingredients), ...(typeof v.page === "string" ? { page: v.page } : {}), ...(isPhotoId(v.photo) ? { photo: v.photo } : {}) };
}

export function rowOf(d: Dish): DishRow {
  const items = [...new Set(d.ingredients.map(readIngredient).filter((i) => !i.head).map((i) => cutTo(shopName(i.item).toLowerCase(), 40)))];
  return { id: d.id, name: d.name, serves: d.serves, minutes: d.minutes ?? null, tags: d.tags, items, page: d.source ?? "", ...(d.photo ? { photo: d.photo } : {}) };
}

// ------------------------------------------------------------------ finding

/** Text as it is compared: no capitals, no accents. */
export const flat = (s: string): string => s.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase();
const byName = (a: { name: string }, b: { name: string }): number => { const x = flat(a.name), y = flat(b.name); return x < y ? -1 : x > y ? 1 : 0; };

/** Dishes in which every word of the query is found: in the name, in a tag or in an ingredient. Names that match come first. */
export function findDishes(rows: readonly DishRow[], query = "", tag?: string | null): DishRow[] {
  const words = flat(query).split(/[\s,]+/).filter(Boolean), wanted = tag ? flat(tag) : "";
  const hits = rows.filter((r) => {
    if (wanted && !r.tags.some((t) => flat(t) === wanted)) return false;
    const all = flat([r.name, ...r.tags, ...r.items].join("\n"));
    return words.every((w) => all.includes(w));
  });
  const named = (r: DishRow): boolean => words.length > 0 && words.every((w) => flat(r.name).includes(w));
  return hits.sort((a, b) => Number(named(b)) - Number(named(a)) || byName(a, b));
}

/** Every tag in use with how many dishes have it, the most used first. */
export function tagsOf(rows: readonly DishRow[]): { name: string; count: number }[] {
  const all = new Map<string, { name: string; count: number }>();
  for (const t of rows.flatMap((r) => r.tags)) { const k = flat(t), was = all.get(k); all.set(k, { name: was?.name ?? t, count: (was?.count ?? 0) + 1 }); }
  return [...all.values()].sort((a, b) => b.count - a.count || byName(a, b));
}

/** The dish a name means: the whole name, else a part of only one. Several, or none, is said in a sentence. */
export function pickDish(rows: readonly DishRow[], name: string): DishRow | { problem: string; several: boolean } {
  const wanted = flat(oneLine(name)), exact = rows.filter((r) => flat(r.name) === wanted), some = exact.length ? exact : wanted ? rows.filter((r) => flat(r.name).includes(wanted)) : [];
  const [one] = some;
  if (one && some.length === 1) return one;
  if (!one) return { problem: `There is no dish called “${oneLine(name)}”.`, several: false };
  const shown = some.slice(0, 5).map((r) => r.name).join(", ");
  return { problem: `Several dishes fit “${oneLine(name)}”: ${shown}${some.length > 5 ? ` and ${some.length - 5} more` : ""}. Say which one.`, several: true };
}

// ------------------------------------------------------------------ reading it out

/** The ingredients for `servings`, as they read. The saved dish is never changed by this. */
export const ingredientsFor = (d: Pick<Dish, "ingredients" | "serves">, servings = d.serves): Ingredient[] => d.ingredients.map((l) => scaleIngredient(readIngredient(l), servings / d.serves));

/** Whether some line has a number that could not be read, so that it stays as written for any servings. */
export const someUnread = (list: readonly Ingredient[]): boolean => list.some(hasUnread);

export function minutesText(minutes: number): string {
  const h = Math.floor(minutes / 60), m = minutes % 60;
  return [h ? `${h} hour${h === 1 ? "" : "s"}` : "", m ? `${m} minute${m === 1 ? "" : "s"}` : ""].filter(Boolean).join(" ");
}

/** A dish as plain text, in the shape that "Paste a whole recipe" reads back. */
export function dishText(d: Dish, servings = d.serves): string {
  const list = ingredientsFor(d, servings).map((i) => (i.head ? `\n${i.text}:` : `- ${i.text}`)).join("\n").replace(/^\n/, "");
  return [
    [d.name, `Serves ${servings}`, d.minutes ? `Time: ${minutesText(d.minutes)}` : "", d.source ?? ""].filter(Boolean).join("\n"),
    d.ingredients.length ? `Ingredients\n${list}` : "", d.steps.length ? `Method\n${d.steps.map((s, i) => `${i + 1}. ${s}`).join("\n")}` : "", d.notes ? `Notes\n${d.notes}` : "",
  ].filter(Boolean).join("\n\n");
}
