// What the app answers with, and what other parts of Mini show of it: tonight's dinner on the Dashboard and "Find a dish" in the
// launcher. Data only: Mini draws it. Pure.
import type { LauncherAnswer, WidgetData } from "@mini/types";
import type { Amount, UnitId } from "./amount";
import { type Dish, type DishRow, findDishes, flat, ingredientsFor, minutesText, someUnread } from "./dish";
import type { MealOut } from "./plan";
import { counted } from "./sentences";

const APP = "dev.mini.cookbook";
/** A launcher answer holds at most 200 rows. */
const SCREEN_ROWS = 200;
/** How many of a dish's ingredients a line of the launcher names, and the longest word it finds a dish by. */
const NAMED = 12;
const KEYWORD_MAX = 120;

export interface IngredientOut { text: string; heading: boolean; amount: Amount | null; unit: UnitId | null; item: string; note: string | null }
export interface DishOut {
  id: string; name: string; serves: number; servings: number; minutes: number | null; ingredients: IngredientOut[]; steps: string[]; notes: string | null; source: string | null; tags: string[];
  /** Some line has a number that could not be read, so it is the same for any servings. */
  unscaled: boolean;
}

export function dishOut(d: Dish, servings = d.serves): DishOut {
  const list = ingredientsFor(d, servings);
  return {
    id: d.id, name: d.name, serves: d.serves, servings, minutes: d.minutes ?? null, steps: d.steps, notes: d.notes ?? null, source: d.source ?? null, tags: d.tags,
    ingredients: list.map((i) => ({ text: i.text, heading: !!i.head, amount: i.amount ?? null, unit: i.unit ?? null, item: i.item, note: i.note ?? null })),
    unscaled: servings !== d.serves && someUnread(list),
  };
}

export const aboutRow = (r: DishRow): string => [r.minutes ? minutesText(r.minutes) : "", `Serves ${r.serves}`, r.tags.join(", ")].filter(Boolean).join(" · ");

export const toBuyText = (left: number): string => (left ? `${counted(left, "thing")} to buy` : "Nothing to buy");

export function tonightWidget(meals: readonly MealOut[], left: number, day: string): WidgetData {
  const title = "Tonight", shopping = { app: APP, view: "main", params: { tab: "shopping" } }, footer = left ? { footer: { text: `${toBuyText(left)}`, open: shopping } } : {};
  if (!meals.length) return { kind: "empty", title, glance: { text: "Nothing planned", icon: "clock" }, empty: { text: "Nothing planned for tonight" }, ...footer,
    // The name of a dish plans that dish; anything else is a line of the person's own, like Leftovers.
    add: { id: "cookbook.week.plan.v1", label: "Plan dinner", field: "text", placeholder: "A dish, or leftovers", input: { date: day, match: true }, done: "Planned for tonight" },
  };
  return {
    kind: "list", title, unit: "planned", glance: { text: meals.length === 1 ? "Dinner is planned" : `${meals.length} planned`, icon: "clock" },
    items: meals.map((m) => ({
      id: m.id, title: m.name, ...(m.servings ? { subtitle: [`For ${m.servings}`, m.minutes ? minutesText(m.minutes) : ""].filter(Boolean).join(" · ") } : {}),
      icon: m.dish ? "book" : "note", open: { app: APP, view: "main", params: m.dish ? { dish: m.dish, ...(m.servings ? { servings: m.servings } : {}) } : { tab: "week" } },
    })),
    ...footer,
  };
}

/** The tags and ingredients that have one of the words typed: what the launcher's own search finds the dish by, beside its name. */
const foundBy = (r: DishRow, query: string): string[] => {
  const words = flat(query).split(/[\s,]+/).filter(Boolean);
  return [...r.tags, ...r.items].filter((k) => k.length <= KEYWORD_MAX && words.some((w) => flat(k).includes(w))).slice(0, NAMED);
};

/** `id`: only that dish, as the launcher asks just before it opens one it found. */
export function dishesScreen(rows: readonly DishRow[], query: string, today: string, id?: string): LauncherAnswer {
  return {
    screen: "list", search: "app", placeholder: "Search by name, ingredient or tag",
    items: (id ? rows.filter((r) => r.id === id) : findDishes(rows, query)).slice(0, SCREEN_ROWS).map((r) => ({
      id: r.id, title: r.name, subtitle: aboutRow(r), icon: "book", keywords: foundBy(r, query),
      ...(r.items.length ? { detail: { text: r.items.slice(0, NAMED).join(", ") + (r.items.length > NAMED ? ` and ${r.items.length - NAMED} more` : "") } } : {}),
      actions: [
        { do: "open", title: "Open dish", icon: "book", view: "main", params: { dish: r.id } },
        { do: "open", title: "Cook", icon: "play", view: "main", params: { dish: r.id, cook: true } },
        { do: "run", title: "Plan it for today", icon: "cal", action: "cookbook.week.plan.v1", input: { date: today, dish: r.id } },
        { do: "run", title: "Add to shopping", icon: "plus", action: "cookbook.shopping.add.v1", input: { dish: r.id } },
      ],
    })),
    empty: { title: rows.length ? "No dish has those words" : "No dishes yet", text: rows.length ? "Try another word." : "Open Cookbook and add the first one." },
  };
}
