// What the app answers with, and what other parts of Mini show of it: tonight's dinner on the Dashboard and "Find a dish" in the
// launcher. Data only: Mini draws it. Pure.
import type { LauncherAnswer, LauncherSection, WidgetData, WidgetItem } from "@mini/types";
import type { Amount, UnitId } from "./amount";
import { type Dish, type DishRow, findDishes, ingredientsFor, minutesText, someUnread } from "./dish";
import type { MealOut } from "./plan";
import { counted } from "./sentences";

const APP = "dev.mini.cookbook";
/** A launcher answer holds at most 200 rows. */
const SCREEN_ROWS = 200;
/** How many of a dish's ingredients a line of the launcher names. */
const NAMED = 12;

export interface IngredientOut { text: string; heading: boolean; amount: Amount | null; unit: UnitId | null; item: string; note: string | null }
export interface DishOut {
  id: string; name: string; serves: number; servings: number; minutes: number | null; ingredients: IngredientOut[]; steps: string[]; notes: string | null; source: string | null; tags: string[];
  /** Some line has a number that could not be read, so it is the same for any servings. */
  unscaled: boolean;
  /** The id of its photo, when it has one. */
  photo?: string;
}

export function dishOut(d: Dish, servings = d.serves): DishOut {
  const list = ingredientsFor(d, servings);
  return {
    id: d.id, name: d.name, serves: d.serves, servings, minutes: d.minutes ?? null, steps: d.steps, notes: d.notes ?? null, source: d.source ?? null, tags: d.tags,
    ingredients: list.map((i) => ({ text: i.text, heading: !!i.head, amount: i.amount ?? null, unit: i.unit ?? null, item: i.item, note: i.note ?? null })),
    unscaled: servings !== d.serves && someUnread(list), ...(d.photo ? { photo: d.photo } : {}),
  };
}

export const aboutRow = (r: DishRow): string => [r.minutes ? minutesText(r.minutes) : "", `Serves ${r.serves}`, r.tags.join(", ")].filter(Boolean).join(" · ");

export const toBuyText = (left: number): string => (left ? `${counted(left, "thing")} to buy` : "Nothing to buy");

/** `team`: the dinner of the team tonight, before the person's own. */
export function tonightWidget(meals: readonly MealOut[], left: number, day: string, team: readonly WidgetItem[] = []): WidgetData {
  const title = "Tonight", shopping = { app: APP, view: "main", params: { tab: "shopping" } }, footer = left ? { footer: { text: `${toBuyText(left)}`, open: shopping } } : {};
  const count = meals.length + team.length;
  if (!count) return { kind: "empty", title, glance: { text: "Nothing planned", icon: "clock" }, empty: { text: "Nothing planned for tonight" }, ...footer,
    // The name of a dish plans that dish; anything else is a line of the person's own, like Leftovers.
    add: { id: "cookbook.week.plan.v1", label: "Plan dinner", field: "text", placeholder: "A dish, or leftovers", input: { date: day, match: true }, done: "Planned for tonight" },
  };
  return {
    kind: "list", title, unit: "planned", glance: { text: count === 1 ? "Dinner is planned" : `${count} planned`, icon: "clock" },
    items: [...team, ...meals.map((m) => ({
      id: m.id, title: m.name, ...(m.servings ? { subtitle: [`For ${m.servings}`, m.minutes ? minutesText(m.minutes) : ""].filter(Boolean).join(" · ") } : {}),
      icon: m.dish ? "book" : "note", open: { app: APP, view: "main", params: m.dish ? { dish: m.dish, ...(m.servings ? { servings: m.servings } : {}) } : { tab: "week" } },
    }))],
    ...footer,
  };
}

/** `team`: the dishes of the team with those words, under the person's own. */
export function dishesScreen(rows: readonly DishRow[], query: string, today: string, team?: LauncherSection): LauncherAnswer {
  const head = { screen: "list", search: "app", placeholder: "Search by name, ingredient or tag" } as const;
  const items = findDishes(rows, query).slice(0, SCREEN_ROWS).map((r) => ({
    id: r.id, title: r.name, subtitle: aboutRow(r), icon: "book" as const,
    ...(r.items.length ? { detail: { text: r.items.slice(0, NAMED).join(", ") + (r.items.length > NAMED ? ` and ${r.items.length - NAMED} more` : "") } } : {}),
    actions: [
      { do: "open" as const, title: "Open dish", icon: "book" as const, view: "main", params: { dish: r.id } },
      { do: "open" as const, title: "Cook", icon: "play" as const, view: "main", params: { dish: r.id, cook: true } },
      { do: "run" as const, title: "Plan it for today", icon: "cal" as const, action: "cookbook.week.plan.v1", input: { date: today, dish: r.id } },
      { do: "run" as const, title: "Add to shopping", icon: "plus" as const, action: "cookbook.shopping.add.v1", input: { dish: r.id } },
    ],
  }));
  if (team?.items.length) return { ...head, sections: [...(items.length ? [{ title: "Your dishes", items }] : []), { ...team, items: team.items.slice(0, SCREEN_ROWS - items.length) }].filter((s) => s.items.length) };
  return { ...head, items, empty: { title: rows.length ? "No dish has those words" : "No dishes yet", text: rows.length ? "Try another word." : "Open Cookbook and add the first one." } };
}
