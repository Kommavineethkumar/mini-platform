// Cookbook's actions. The one place that writes: the view, the launcher and the Agent all come through here, so they follow the
// same rules. The rules themselves are in the pure modules beside this file; storage is in store.ts.
import { defineWorker, type WorkerCtx } from "@mini/sdk/worker";
import { type DatesInput, type DatesList, datesInRange, datesRefused, mayReadDates, parseDatesInput } from "@mini/sdk/dates";
import type { LauncherAnswer, WidgetData } from "@mini/types";
import { type KeptAbout, type KeptAboutInput, type KeptList, type KeptListInput, parseKeptSubject } from "@mini/sdk/kept";
import { plainMoney } from "@mini/sdk/money";
import { isCurrency } from "@mini/types/currencies";
import { homeCurrency } from "@mini/types/region";
import { type LinkedItem, linkedItems, mineKey, whoAsksLinked } from "@mini/sdk/linked";
import { isPageLinksActor, type PageLinks } from "@mini/sdk/page-links";
import { dishesScreen, type DishOut, dishOut, tonightWidget } from "./answers";
import { DINNERS, dinnerProblem, type DinnersValue } from "./dinners";
import { entryProblem, ROOM, type SharedValue } from "./shared";
import { shoppingWidget } from "./shoppingWidget";
import { type Copy, readCopies, readHere } from "@mini/sdk/teamCopy";
import { clockNow, remind } from "./remind";
import { TEAM_DISHES, teamDishProblem, type TeamValue } from "./teamDishes";
import { type TeamAnswer, teamAnswer, teamDates, teamLinks, teamSection, teamToBuy, teamTonight } from "./teamGlance";
import { tripProblem, TRIPS, type TripValue } from "./trips";
import { type Cooked, type CookedOut, cookedOut, histories, isVerdict, newestFirst, type Verdict, VERDICTS, verdictText } from "./cooked";
import { foodKey } from "./food";
import { cashOf, costOf, FROM_MAX, type KnownOf, type Says, totalText } from "./costs";
import { addDays, daysFrom, dayInWords, dayOf, isDay, WEEK } from "./days";

import { cutTo, type Dish, type DishFields, dishProblem, type DishRow, findDishes, flat, LIMITS, minutesText, oneLine, pickDish, SERVES, tagsOf, tidyFields, withFields } from "./dish";
import { type GroupId, GROUPS, groupName, isGroup } from "./food";
import { addPart, imports, PART_MAX, takeBackImport } from "./importRun";
import { dinnerDates, everyDay } from "./forSchedule";
import { dishPages, keptAbout, keptList } from "./kept";
import { inMeasures, isMeasures, type Measures } from "./measures";
import { type EaterValue, eaterProblem, EATERS, namedIn, namedText, readEaters, readFoods, WORDS_MAX, wordsIn } from "./notEaten";
import { readWhole } from "./paste";
import { type CookNow, cookNow, enough, isHome, maybeHome, PANTRY_MAX, stock, type Thing, type ThingOut, thingOut, thingsOut, useText } from "./pantry";
import { type DayOut, DAY_MAX, inOrder, lastDay, MEAL_NAME_MAX, type Meal, type MealOut, mealOut, weekOut } from "./plan";
import { counted, listed, neededText, typedText } from "./sentences";
import {
  BASICS_MAX, capital, changeLine, findLines, type GroupOut, groupsOf, isLeft, type ItemOut, itemOut, type Line, lineText, linesOf, listText, needsOf, type Put, put, takeOut, THING_MAX, typedNeeds,
} from "./shopping";
import { isPhoto, THUMB_MAX, URL_MAX } from "./photos";
import { SPENT, withoutThing } from "./shopTotals";
import { keyOf, putTotal, type SpendingState, stateOf as spendingState, takeTotalOut } from "./spending";
import { change, keepPhoto, noPhoto, read, refuse, type State, takeBack } from "./store";
import { tonightText } from "./tonight";
import { toBuy, type ToBuyOut } from "./toBuy";
import { BUSY_MINUTES, choose, type Filled, filledText, inTurn, isDinner, NAMES_MAX, PAST_DAYS } from "./weekFill";

/** One of this app's own actions that takes a change back, for the view's toast and the launcher's Undo. */
export interface Undo { action: string; input: Record<string, unknown>; title: string }
interface Said { message: string; undo?: Undo }

export interface DishInput { name?: string; serves?: number; minutes?: number | null; ingredients?: string[]; steps?: string[]; notes?: string | null; source?: string | null; photo?: string | null; tags?: string[] }
interface Which { id?: string; name?: string }
export type NeedState = "new" | "there" | "changed" | "nothing";
export interface NeededMeal { id: string; date: string; when: string; name: string; servings: number | null; state: NeedState; shoppedFor: number | null }
export interface ShopInput { text?: string; dish?: string; servings?: number; from?: string; days?: number; meals?: string[]; again?: boolean }
export interface WeekOut { from: string; to: string; today: string; days: DayOut[]; /** Foods the person said to leave out. */ avoid?: string[] }
export interface FillInput { from?: string; days?: number; busy?: { date: string; minutes?: number }[]; skip?: string[]; avoid?: string[]; dishes?: string[]; servings?: number; shopping?: boolean }
/** What went on the shopping list with the plan. `notAdded`: kept dinners that name a food to leave out. */
export interface FilledShopping { added: string[]; already: string[]; leftOut: string[]; atHome: string[]; notAdded: string[]; left: number }
export interface ListOut { groups: GroupOut[]; left: number; ticked: number; text: string; /** What it costs in all, in words. Only when something on it has a cost. */ total?: string }

export type Actions = {
  "cookbook.dishes.search.v1": { input: { query?: string; tag?: string; limit?: number }; output: { dishes: Omit<DishRow, "page">[]; count: number; more: number; total: number; tags: { name: string; count: number }[] } };
  "cookbook.dish.get.v1": { input: Which & { servings?: number; measures?: Measures }; output: { dish: DishOut } };
  "cookbook.dish.add.v1": { input: DishInput & { text?: string }; output: Said & { dish: DishOut } };
  "cookbook.dish.update.v1": { input: DishInput & { id: string }; output: Said & { dish: DishOut } };
  "cookbook.photo.keep.v1": { input: { photo: string; thumb: string }; output: { photo: string } };
  "cookbook.dish.delete.v1": { input: Which; output: Said & { id: string } };
  "cookbook.dishes.export.v1": { input: { ids: string[] }; output: { dishes: Omit<Dish, "v" | "at">[] } };
  "cookbook.import.v1": { input: { import?: string; name?: string; dishes: DishInput[] }; output: { import?: string; added: number; alreadyHere: number; undo?: Undo } };
  "cookbook.import.last.v1": { input: Record<string, never>; output: { last: { id: string; name: string; at: number; dishes: number } | null } };
  "cookbook.import.undo.v1": { input: { import: string }; output: { removed: number; message: string } };
  "cookbook.team.v1": { input: Record<string, never>; output: TeamAnswer };
  "cookbook.week.get.v1": { input: { from?: string; days?: number }; output: WeekOut };
  "cookbook.week.plan.v1": { input: { date?: string; dish?: string; text?: string; servings?: number; match?: boolean }; output: Omit<Said, "undo"> & { meal: MealOut; /** Asked for again by an assistant: it is there, and nothing was added. */ already?: true; undo?: Undo | null } };
  "cookbook.week.fill.v1": { input: FillInput; output: Said & Filled & { shopping?: FilledShopping } };
  "cookbook.avoid.get.v1": { input: Record<string, never>; output: { items: string[] } };
  "cookbook.avoid.change.v1": { input: { add?: string[]; remove?: string[] }; output: Said & { items: string[]; planned: string[] } };
  "cookbook.week.change.v1": { input: { meal: string; date: string; to?: string; servings?: number }; output: Said & { meal: MealOut } };
  "cookbook.week.remove.v1": { input: { meal: string; date: string }; output: Said & { meal: MealOut } };
  "cookbook.week.needs.v1": { input: { from?: string; days?: number }; output: { meals: NeededMeal[]; leftOut: string[]; atHome: string[] } };
  "cookbook.shopping.list.v1": { input: Record<string, never>; output: ListOut };
  "cookbook.shopping.needed.v1": { input: { from?: string; days?: number }; output: ToBuyOut };
  "cookbook.shopping.add.v1": { input: ShopInput; output: Said & { added: ItemOut[]; already: string[]; leftOut: string[]; atHome: string[]; left: number } };
  "cookbook.shopping.tick.v1": { input: Which & { ticked?: boolean }; output: { message: string; /** Null: it was so already. */ undo: Undo | null; item: ItemOut; left: number } };
  "cookbook.shopping.change.v1": { input: { id: string; name?: string; amount?: string; group?: string; from?: string; cost?: number | null; currency?: string }; output: Said & { item: ItemOut } };
  "cookbook.shopping.remove.v1": { input: { ids?: string[]; ticked?: boolean; everything?: boolean }; output: Said & { removed: number; left: number } };
  "cookbook.spending.state.v1": { input: Record<string, never>; output: SpendingState };
  "cookbook.spending.set.v1": { input: { key: string; amount?: number; currency?: string; items?: string[]; there?: boolean }; output: Said };
  "cookbook.basics.get.v1": { input: Record<string, never>; output: { items: string[] } };
  "cookbook.basics.set.v1": { input: { items: string[] }; output: Said & { items: string[] } };
  "cookbook.pantry.get.v1": { input: Record<string, never>; output: { things: ThingOut[]; always: string[]; maybe: string[] } };
  "cookbook.pantry.add.v1": { input: { text?: string; ticked?: boolean }; output: Said & { added: string[]; already: string[]; count: number } };
  "cookbook.pantry.change.v1": { input: Which & { low?: boolean; use?: string | null; rename?: string; always?: boolean }; output: Said & { thing: ThingOut } };
  "cookbook.pantry.remove.v1": { input: { ids?: string[]; name?: string; shopping?: boolean }; output: Said & { removed: string[]; count: number } };
  "cookbook.cook.now.v1": { input: { missing?: number; limit?: number }; output: { dishes: CookNow[]; ready: number; atHome: number } };
  "cookbook.cooked.list.v1": { input: { dish?: string; limit?: number }; output: { cooked: CookedOut[]; count: number } };
  "cookbook.cooked.add.v1": { input: { dish: string; date?: string; servings?: number; verdict?: Verdict }; output: Said & { cooked: CookedOut } };
  "cookbook.cooked.change.v1": { input: { id: string; verdict: Verdict | null }; output: Said & { cooked: CookedOut } };
  "cookbook.cooked.remove.v1": { input: { id: string }; output: Said & { id: string } };
  "cookbook.undo.v1": { input: { id: string; again?: boolean }; output: { message: string; undo: Undo } };
  "cookbook.kept.list.v1": { input: KeptListInput; output: KeptList };
  "cookbook.kept.about.v1": { input: KeptAboutInput; output: KeptAbout };
  "cookbook.dates.list.v1": { input: DatesInput; output: DatesList };
  "cookbook.linked.items.v1": { input: { keys?: string[]; query?: string; limit?: number }; output: { items: LinkedItem[] } };
  "cookbook.page.links.v1": { input: Record<string, never>; output: PageLinks };
  "cookbook.launcher.dishes.v1": { input: { query?: string }; output: LauncherAnswer };
  "cookbook.remind.v1": { input: Record<string, never>; output: { sent: boolean } };
  "cookbook.widget.tonight.v1": { input: Record<string, never>; output: WidgetData };
  "cookbook.widget.shopping.v1": { input: Record<string, never>; output: WidgetData };
};

const SEARCH_LIMIT = 50;
const DAYS_MAX = 31;
const TYPED_MAX = 4000;
const WHOLE_MAX = 60_000;
/** Dishes in one read: the host takes up to 500 keys. */
const READ_DISHES = 400;
/** Things offered to be ticked as at home, and how many may be missing of a dish that can nearly be cooked. */
const MAYBE = 12, MISSING = 2;
const DAY_HELP = "must be a real day written like 2026-12-24.";

const today = (): string => dayOf(new Date());
const newId = (kind: string): string => `${kind}_${crypto.randomUUID().replaceAll("-", "").slice(0, 14)}`;
const undoOf = (id: string | null, title: string): { undo?: Undo } => (id ? { undo: { action: "cookbook.undo.v1", input: { id }, title: cutTo(title, 80) } } : {});
// What the team in front shares, from the copy on this device.
const teamDishes = (ctx: WorkerCtx, day: string) => readHere<TeamValue>(ctx, TEAM_DISHES, teamDishProblem, day);
const teamDinners = (ctx: WorkerCtx, day: string) => readHere<DinnersValue>(ctx, DINNERS, dinnerProblem, day);
const teamTrips = (ctx: WorkerCtx, day: string) => readHere<TripValue>(ctx, TRIPS, tripProblem, day);
const teamShopping = (ctx: WorkerCtx, day: string) => readHere<SharedValue>(ctx, ROOM, entryProblem, day);
/** The same for the launcher and the widgets, where nothing said of the team may keep the person from what is their own. */
const besides = <T>(copy: Promise<Copy<T> | "none" | null>): Promise<Copy<T> | null> => copy.then((c) => (c === "none" ? null : c), () => null);
const left = (s: State): number => linesOf(s.shopping).filter(isLeft).length;

// ------------------------------------------------------------------ checking what came in

function textOf(v: unknown, field: string, max: number): string {
  if (typeof v !== "string") throw refuse(`${field} must be text.`);
  if (v.length > max) throw refuse(`${field} can be up to ${max} characters.`);
  return v;
}
function dayFrom(v: unknown, field: string): string {
  if (v === undefined) return today();
  if (!isDay(v)) throw refuse(`${field} ${DAY_HELP}`);
  return v;
}
function servingsOf(v: unknown): number | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > LIMITS.serves) throw refuse(`servings must be a whole number from 1 to ${LIMITS.serves}.`);
  return v;
}
function daysOf(v: unknown): number {
  if (v === undefined) return WEEK;
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > DAYS_MAX) throw refuse(`days must be a whole number from 1 to ${DAYS_MAX}.`);
  return v;
}

/** A dish by its id, or by a name that means only one. */
function dishIn(s: State, which: string | undefined, hint = ""): DishRow {
  const asked = typeof which === "string" ? which.trim() : "";
  if (!asked) throw refuse("Say which dish: its id or its name.");
  const found = s.rows.get(asked) ?? pickDish([...s.rows.values()], asked);
  if ("problem" in found) throw refuse(found.problem + (found.several ? "" : hint), found.several ? "conflict" : "not_found");
  return found;
}

function fieldsOf(input: DishInput): DishFields {
  const f: DishFields = {};
  const lines = (v: unknown, field: string): string[] => { if (!Array.isArray(v) || !v.every((x) => typeof x === "string")) throw refuse(`${field} must be a list of lines of text.`); return v; };
  if (input.name !== undefined) f.name = textOf(input.name, "name", 1000);
  if (input.serves !== undefined) f.serves = input.serves;
  if (input.minutes !== undefined) f.minutes = input.minutes;
  if (input.ingredients !== undefined) f.ingredients = lines(input.ingredients, "ingredients");
  if (input.steps !== undefined) f.steps = lines(input.steps, "steps");
  if (input.notes !== undefined) f.notes = input.notes === null ? null : textOf(input.notes, "notes", WHOLE_MAX);
  if (input.source !== undefined) f.source = input.source === null ? null : textOf(input.source, "source", WHOLE_MAX);
  if (input.photo !== undefined) f.photo = input.photo === null ? null : textOf(input.photo, "photo", 100);
  if (input.tags !== undefined) f.tags = lines(input.tags, "tags");
  const tidy = tidyFields(f), problem = dishProblem(tidy);
  if (problem) throw refuse(problem.text);
  return tidy;
}
/** A dish can only name a photo that is kept here. */
async function photosThere(ctx: WorkerCtx, fields: readonly DishFields[]): Promise<void> {
  if ((await noPhoto(ctx, fields.flatMap((f) => f.photo ?? []))).length) throw refuse("photo: there is no photo with that id. Photos are added in Cookbook itself.", "not_found");
}
function freeName(s: State, name: string, but?: string): void {
  if ([...s.rows.values()].some((r) => r.id !== but && flat(r.name) === flat(name))) throw refuse(`You already have a dish called “${name}”. Use another name.`, "conflict");
}

async function dishOnly(ctx: WorkerCtx, input: Which | undefined): Promise<Dish> {
  const row = dishIn(await read(ctx), input?.id ?? input?.name), dish = (await read(ctx, { dishes: [row.id] })).dishes[row.id];
  if (!dish) throw refuse(`${row.name} could not be read.`, "not_found");
  return dish;
}

function mealIn(s: State, id: unknown, date: string): Meal {
  const m = typeof id === "string" ? s.meals[id] : undefined;
  if (!m || m.date !== date) throw refuse("That is not on this day any more.", "not_found");
  return m;
}
const mealsBetween = (s: State, from: string, days: number): Meal[] => { const end = addDays(from, days - 1); return inOrder(Object.values(s.meals).filter((m) => m.date >= from && m.date <= end)); };
/** The dishes that the planned meals of some days need. Read first, so that the change can ask for them. */
async function dishesPlanned(ctx: WorkerCtx, days: readonly string[]): Promise<string[]> {
  const s = await read(ctx, { days }), wanted = new Set(days);
  return [...new Set(Object.values(s.meals).flatMap((m) => (m.dish && wanted.has(m.date) && s.rows.has(m.dish) ? [m.dish] : [])))];
}

// ------------------------------------------------------------------ foods to leave out

/** Foods as they were said. A way of eating ("vegan") is refused with what to ask: what it leaves out is for the person to say. */
function foodsOf(v: unknown, field: string): string[] {
  if (v === undefined) return [];
  if (!Array.isArray(v) || !v.every((x) => typeof x === "string")) throw refuse(`${field} must be a list of foods, like ["peanuts"].`);
  try { return readFoods(v); } catch (e) { throw refuse(`${(e as Error).message} Ask the person which foods.`); }
}
const together = (...all: (readonly string[])[]): string[] => { const seen = new Set<string>(); return all.flat().filter((w) => { const k = flat(w); if (seen.has(k)) return false; seen.add(k); return true; }); };
/** What this person wrote down for themselves where the team in front plans together. */
async function saidToTeam(ctx: WorkerCtx, day: string): Promise<string[]> {
  const copy = await besides(readHere<EaterValue>(ctx, EATERS, eaterProblem, day));
  return copy ? readEaters(copy.entries).find((e) => e.id === copy.me)?.words ?? [] : [];
}
/** Many dishes, read in parts. */
async function dishesOf(ctx: WorkerCtx, ids: readonly string[]): Promise<Map<string, Dish>> {
  const out = new Map<string, Dish>();
  for (let i = 0; i < ids.length; i += READ_DISHES) for (const d of Object.values((await read(ctx, { dishes: ids.slice(i, i + READ_DISHES) })).dishes)) out.set(d.id, d);
  return out;
}
/** Which of `avoid` a planned meal names. One without a dish has only its name. */
const namedInMeal = (avoid: readonly string[], m: Meal, dish: Dish | undefined): string[] => (avoid.length ? namedIn(avoid, dish ?? { name: m.name }) : []);

/** The days given for `field`, each one of those that are planned. */
function daysAmong(v: unknown, field: string, all: readonly string[]): string[] {
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw refuse(`${field} must be a list.`);
  for (const d of v) { if (!isDay(d)) throw refuse(`Each day in ${field} ${DAY_HELP}`); if (!all.includes(d)) throw refuse(`${d} in ${field} is not one of the days to plan, ${all[0]} to ${all.at(-1)}.`); }
  return v as string[];
}

// ------------------------------------------------------------------ dinners onto the list

const stateOfMeal = (s: State, m: Meal): NeedState => {
  const was = s.shopping.meals[m.id];
  if (!m.dish || !s.dishes[m.dish]?.ingredients.length) return "nothing";
  return !was ? "new" : was.serves === m.serves ? "there" : "changed";
};
const lineId = (): string => newId("i");

/** Every row with its page. A row kept before version 0.2.0 does not know it, so its dish is read. */
async function rowsWithPages(ctx: WorkerCtx): Promise<DishRow[]> {
  const rows = [...(await read(ctx)).rows.values()], old = rows.filter((r) => r.page === undefined).map((r) => r.id), pages = new Map<string, string>();
  for (let i = 0; i < old.length; i += READ_DISHES) for (const d of Object.values((await read(ctx, { dishes: old.slice(i, i + READ_DISHES) })).dishes)) pages.set(d.id, d.source ?? "");
  return rows.map((r) => ({ ...r, page: r.page ?? pages.get(r.id) }));
}

/** What is at home and does not run low: it need not be bought. */
const thereIn = (s: State): ((name: string) => boolean) => { const have = enough(s.pantry); return (name) => isHome(name, have); };

/** Puts what these meals need on the list. One that is there already is left alone, or with `again` replaced by what it needs now. */
function shopFor(s: State, meals: readonly Meal[], again: boolean): { put: Put; done: string[]; there: string[]; leftOut: string[]; atHome: string[] } {
  const day = today(), done: string[] = [], there: string[] = [], leftOut: string[] = [], atHome: string[] = [], needs = meals.flatMap((m) => {
    const dish = m.dish ? s.dishes[m.dish] : undefined, state = stateOfMeal(s, m);
    if (!dish || state === "nothing") return [];
    if (state !== "new" && !again) { there.push(`${dish.name} (${dayInWords(m.date, day)})`); return []; }
    takeOut(s.shopping, `meal:${m.id}`);
    const serves = m.serves ?? dish.serves, n = needsOf(dish, serves, { src: `meal:${m.id}`, day: m.date }, s.shopping.groups, s.basics, thereIn(s));
    s.shopping.meals[m.id] = { date: m.date, serves };
    done.push(dish.name);
    leftOut.push(...n.leftOut);
    atHome.push(...n.atHome);
    return n.needs;
  });
  return { put: put(s.shopping, needs, lineId, Date.now()), done, there, leftOut: [...new Set(leftOut)], atHome: [...new Set(atHome)] };
}

function shopAnswer(s: State, p: Put, already: string[], leftOut: string[], message: string, atHome: string[] = []): Omit<Actions["cookbook.shopping.add.v1"]["output"], "undo"> {
  return { added: p.lines.map((l) => itemOut(l, today(), s.shopping.known)), already, leftOut, atHome, left: left(s), message };
}

/** The currency of a cost that came without one: what this thing or the last one with a cost was paid in, or else the one of this region. */
const codeFor = (known: KnownOf, name: string): string => known[foodKey(name)]?.paid?.code ?? Object.values(known).reverse().find((k) => k.paid)?.paid?.code ?? homeCurrency();
/** What a thing costs, as it was given. */
function costIn(v: unknown, code: string): Says["cost"] {
  if (v === undefined || v === null) return v;
  if (typeof v !== "number") throw refuse("cost must be a number, or null for none.");
  const c = costOf(v, code);
  if ("help" in c) throw refuse(c.help);
  return c;
}

/** Days in one read of what was cooked. */
const COOKED_READ = 1500;
function verdictOf(v: unknown): Verdict | null {
  if (v === null) return null;
  if (!isVerdict(v)) throw refuse(`verdict must be one of these: ${VERDICTS.map((x) => x.id).join(", ")}.`);
  return v;
}

/** One thing at home, by its id or its name. */
function thingIn(s: State, which: Which): Thing {
  const byId = which.id === undefined ? undefined : s.pantry.find((t) => t.id === which.id), name = which.name === undefined ? "" : oneLine(textOf(which.name, "name", 200));
  const found = byId ?? (name ? s.pantry.find((t) => flat(t.name) === flat(name)) ?? s.pantry.find((t) => isHome(name, [t])) : undefined);
  if (!found) throw refuse(name ? `“${name}” is not among what is at home.` : "That is not at home any more.", "not_found");
  return found;
}

export default defineWorker<Actions>({
  // ---------------------------------------------------------------- dishes

  async "cookbook.dishes.search.v1"(input, ctx) {
    const { rows } = await read(ctx), all = [...rows.values()];
    const query = input?.query === undefined ? "" : textOf(input.query, "query", 200), tag = input?.tag === undefined ? undefined : textOf(input.tag, "tag", 200);
    const limit = typeof input?.limit === "number" && input.limit >= 1 ? Math.min(LIMITS.dishes, Math.floor(input.limit)) : SEARCH_LIMIT;
    const found = findDishes(all, query, tag);
    return { dishes: found.slice(0, limit).map(({ page: _, ...row }) => row), count: found.length, more: Math.max(0, found.length - limit), total: all.length, tags: tagsOf(all) };
  },

  async "cookbook.dish.get.v1"(input, ctx) {
    const servings = servingsOf(input?.servings);
    if (input?.measures !== undefined && !isMeasures(input.measures)) throw refuse("measures must be metric or us.");
    return { dish: inMeasures(dishOut(await dishOnly(ctx, input), servings), input?.measures ?? null) };
  },

  async "cookbook.dish.add.v1"(input, ctx) {
    const { text, ...given } = input ?? {};
    const pasted = text === undefined ? {} : readWhole(textOf(text, "text", WHOLE_MAX));
    const f = fieldsOf({ ...pasted, ...given });
    if (!f.name) throw refuse("Give the dish a name.");
    await photosThere(ctx, [f]);
    const dish = withFields({ v: 1, id: newId("d"), name: f.name, serves: SERVES, ingredients: [], steps: [], tags: [], at: Date.now() }, f);
    const { undo } = await change(ctx, { dishes: [dish.id] }, (s) => { freeName(s, dish.name); s.dishes[dish.id] = dish; });
    const needs = dishOut(dish).ingredients.filter((i) => !i.heading).length;
    const about = listed([needs ? counted(needs, "ingredient") : "", dish.steps.length ? counted(dish.steps.length, "step") : ""].filter(Boolean));
    return { dish: dishOut(dish), message: `Added ${dish.name}${about ? ` with ${about}` : ""}.`, ...undoOf(undo, `Take back ${dish.name}`) };
  },

  async "cookbook.dish.update.v1"(input, ctx) {
    const { id, ...given } = input ?? {}, f = fieldsOf(given);
    await photosThere(ctx, [f]);
    const { out, undo } = await change(ctx, { dishes: [textOf(id, "id", 100)] }, (s) => {
      const was = s.dishes[id];
      if (!was) throw refuse("That dish is not here any more.", "not_found");
      if (f.name) freeName(s, f.name, id);
      const next = withFields(was, f);
      s.dishes[id] = next;
      return next;
    });
    return { dish: dishOut(out), message: undo ? `Saved ${out.name}.` : `${out.name} is as it was.`, ...undoOf(undo, `Put ${out.name} back as it was`) };
  },

  async "cookbook.photo.keep.v1"(input, ctx) {
    const { photo, thumb } = input ?? {};
    if (!isPhoto(photo, URL_MAX)) throw refuse("photo must be a JPEG picture under 350 KB.");
    if (!isPhoto(thumb, THUMB_MAX)) throw refuse("thumb must be a JPEG picture under 8 KB.");
    return { photo: await keepPhoto(ctx, photo, thumb) };
  },

  async "cookbook.dish.delete.v1"(input, ctx) {
    const { id, name } = await dishOnly(ctx, input);
    const { undo } = await change(ctx, { dishes: [id] }, (s) => { delete s.dishes[id]; });
    return { id, message: `Deleted ${name}.`, ...undoOf(undo, `Bring back ${name}`) };
  },

  // ---------------------------------------------------------------- files

  async "cookbook.dishes.export.v1"(input, ctx) {
    if (!Array.isArray(input?.ids) || !input.ids.length || input.ids.length > PART_MAX || !input.ids.every((x) => typeof x === "string")) throw refuse(`Name 1 to ${PART_MAX} dishes by their ids.`);
    const { dishes } = await read(ctx, { dishes: input.ids });
    return { dishes: input.ids.flatMap((id) => { const d = dishes[id]; if (!d) return []; const { v: _v, at: _at, ...rest } = d; return [rest]; }) };
  },

  async "cookbook.import.v1"(input, ctx) {
    if (!Array.isArray(input?.dishes) || !input.dishes.length || input.dishes.length > PART_MAX) throw refuse(`Import 1 to ${PART_MAX} dishes at a time.`);
    const dishes = input.dishes.map((given): Dish => {
      const f = fieldsOf(given ?? {});
      if (!f.name) throw refuse("Give every dish a name.");
      return withFields({ v: 1, id: newId("d"), name: f.name, serves: SERVES, ingredients: [], steps: [], tags: [], at: Date.now() }, f);
    });
    await photosThere(ctx, dishes);
    const name = (input.name === undefined ? "" : cutTo(oneLine(textOf(input.name, "name", 1000)), 120)) || "a file";
    const { id, added, known } = await addPart(ctx, { ...(input.import === undefined ? {} : { import: textOf(input.import, "import", 100) }), name, dishes });
    return { added, alreadyHere: known, ...(id ? { import: id, undo: { action: "cookbook.import.undo.v1", input: { import: id }, title: cutTo(`Take back the dishes from ${name}`, 80) } } : {}) };
  },

  async "cookbook.import.last.v1"(_input, ctx) {
    const [last] = await imports(ctx);
    return { last: last ? { id: last.id, name: last.name, at: last.at, dishes: last.dishes.length } : null };
  },

  async "cookbook.import.undo.v1"(input, ctx) { return takeBackImport(ctx, textOf(input?.import, "import", 100)); },

  // ---------------------------------------------------------------- the week

  async "cookbook.week.get.v1"(input, ctx) {
    const from = dayFrom(input?.from, "from"), count = daysOf(input?.days), range = daysFrom(from, count);
    const s = await read(ctx, { days: range, dishes: await dishesPlanned(ctx, range), shopping: true });
    const days = weekOut(from, Object.values(s.meals), s.rows, s.shopping.meals, today(), count);
    if (!s.avoid.length) return { from, to: lastDay(from, count), today: today(), days };
    const has = (m: MealOut): string => { const d = m.dish ? s.dishes[m.dish] : undefined; return namedText(s.avoid)({ name: m.name, items: d ? wordsIn(d) : [] }); };
    return { from, to: lastDay(from, count), today: today(), avoid: s.avoid, days: days.map((d) => ({ ...d, meals: d.meals.map((m) => { const notFor = d.date >= today() ? has(m) : ""; return notFor ? { ...m, notFor } : m; }) })) };
  },

  async "cookbook.week.fill.v1"(input, ctx) {
    const day = today(), from = dayFrom(input?.from, "from"), all = daysFrom(from, daysOf(input?.days)).filter((d) => d >= day), servings = servingsOf(input?.servings);
    if (!all.length) throw refuse("Those days are over. Plan from today on.");
    if (input?.busy !== undefined && !(Array.isArray(input.busy) && input.busy.every((b) => typeof b === "object" && b !== null && (b.minutes === undefined || (Number.isInteger(b.minutes) && b.minutes >= 1))))) throw refuse('busy must be a list like [{ "date": "2026-12-24", "minutes": 20 }], with whole minutes.');
    daysAmong(input?.busy?.map((b) => b.date), "busy", all);
    const busy = new Map((input?.busy ?? []).map((b) => [b.date, b.minutes ?? BUSY_MINUTES])), skip = new Set(daysAmong(input?.skip, "skip", all)), said = foodsOf(input?.avoid, "avoid");
    const s = await read(ctx, { days: [...daysFrom(addDays(day, -PAST_DAYS), PAST_DAYS), ...all], cooked: true });
    if (!s.rows.size) throw refuse("There are no dishes in the cookbook yet. Add a few first.", "not_found");
    if (input?.dishes !== undefined && !(Array.isArray(input.dishes) && input.dishes.length)) throw refuse("dishes must be a list of ids or names.");

    const avoid = together(s.avoid, await saidToTeam(ctx, day), said), meals = Object.values(s.meals), last = new Map<string, string>();
    for (const m of meals) if (m.dish && m.date > (last.get(m.dish) ?? "")) last.set(m.dish, m.date);
    // A dish they made without planning it had its turn too, and one they do not want again is not picked for them.
    const made = histories(Object.values(s.cooked));
    for (const [id, h] of made) if (h.last > (last.get(id) ?? "")) last.set(id, h.last);
    const wanted = input?.dishes ? [...new Map(input.dishes.map((d) => { const row = dishIn(s, d); return [row.id, row]; })).values()] : inTurn([...s.rows.values()].filter((r) => isDinner(r) && made.get(r.id)?.verdict !== "no"), last);
    const open = wanted.filter((r) => (last.get(r.id) ?? "") < day), whole = avoid.length ? await dishesOf(ctx, open.map((r) => r.id)) : new Map<string, Dish>();
    const names = new Map(open.map((r) => { const d = whole.get(r.id); return [r.id, d && avoid.length ? namedIn(avoid, d) : []]; }));
    const unknown = (r: DishRow): boolean => avoid.length > 0 && !whole.get(r.id)?.ingredients.length;
    const has = new Set(meals.map((m) => m.date)), choice = choose(all.filter((d) => !skip.has(d) && !has.has(d)), busy, open.filter((r) => !names.get(r.id)?.length && !unknown(r)), day);

    const dishes = [...new Set([...choice.picks.map((p) => p.dish), ...await dishesPlanned(ctx, all)])];
    const { out, undo } = await change(ctx, { days: all, dishes, shopping: true }, (now): Filled & { shopping?: FilledShopping; message: string } => {
      const kept = mealsBetween(now, all[0] as string, all.length), taken = new Set(kept.map((m) => m.date)), not = (m: Meal): string[] => namedInMeal(together(now.avoid, avoid), m, m.dish ? now.dishes[m.dish] : undefined);
      const planned = choice.picks.flatMap((p): Meal[] => {
        const d = now.dishes[p.dish];
        // Changed from another place since it was chosen: the day or the dish is left alone.
        if (!d || taken.has(p.date)) return [];
        const m: Meal = { id: newId("m"), date: p.date, at: Date.now(), name: d.name, dish: d.id, serves: servings ?? d.serves };
        return not(m).length ? [] : [m];
      });
      for (const m of planned) now.meals[m.id] = m;
      const filled: Filled = {
        planned: planned.map((m) => { const { id, date, name, dish, servings: people, minutes } = mealOut(m, now.rows, {}); return { id, date, when: dayInWords(date, day), name, dish, servings: people, minutes }; }),
        kept: kept.map((m) => { const { date, name, minutes } = mealOut(m, now.rows, {}), most = busy.get(date); return { date, when: dayInWords(date, day), name, minutes, names: not(m), tooLong: most !== undefined && minutes !== null && minutes > most }; }),
        empty: choice.empty, avoid, leftOut: open.flatMap((r) => { const n = names.get(r.id) ?? []; return n.length ? [{ name: r.name, names: n }] : []; }).slice(0, NAMES_MAX), unchecked: open.filter(unknown).map((r) => r.name).slice(0, NAMES_MAX),
      };
      if (input?.shopping !== true) return { ...filled, message: filledText(filled, "") };
      const clean = (m: Meal): boolean => !not(m).length, r = shopFor(now, [...kept, ...planned].filter(clean), false), notAdded = kept.filter((m) => m.dish && !clean(m)).map((m) => `${now.dishes[m.dish ?? ""]?.name ?? m.name} (${dayInWords(m.date, day)})`);
      const text = [neededText(r.put, r.done, r.there, r.leftOut, r.atHome) || "There is nothing to buy for these days.", notAdded.length ? `Not on the list: what ${listed(notAdded)} needs.` : ""].filter(Boolean).join(" ");
      return { ...filled, shopping: { added: r.put.lines.map(lineText), already: r.there, leftOut: r.leftOut, atHome: r.atHome, notAdded, left: left(now) }, message: filledText(filled, text) };
    });
    return { ...out, ...undoOf(undo, out.shopping ? "Take these dinners and what they need back" : "Take these dinners off the plan") };
  },

  async "cookbook.avoid.get.v1"(_input, ctx) { return { items: (await read(ctx)).avoid }; },

  async "cookbook.avoid.change.v1"(input, ctx) {
    const add = foodsOf(input?.add, "add"), gone = foodsOf(input?.remove, "remove"), day = today(), days = daysFrom(day, DAYS_MAX);
    if (!add.length && !gone.length) throw refuse("Say which foods to add or to remove.");
    const { out, undo } = await change(ctx, { days, dishes: await dishesPlanned(ctx, days) }, (s) => {
      const missing = gone.find((w) => !s.avoid.some((x) => flat(x) === flat(w)));
      if (missing) throw refuse(`“${missing}” is not one of the foods to leave out. They are: ${listed(s.avoid) || "none"}.`, "not_found");
      const items = together(s.avoid.filter((x) => !gone.some((w) => flat(w) === flat(x))), add);
      if (items.length > WORDS_MAX) throw refuse(`You can write down up to ${WORDS_MAX}. A group like meat or nuts counts as one.`);
      s.avoid = items;
      const planned = mealsBetween(s, day, DAYS_MAX).filter((m) => namedInMeal(add, m, m.dish ? s.dishes[m.dish] : undefined).length).map((m) => `${mealOut(m, s.rows, {}).name} (${dayInWords(m.date, day)})`);
      return { items, planned, message: [items.length ? `Mini leaves out dishes with ${listed(items)}.` : "No food is left out now.", planned.length ? `Already planned with it: ${listed(planned)}.` : ""].filter(Boolean).join(" ") };
    });
    return { ...out, ...undoOf(undo, "Put the foods to leave out back as they were") };
  },

  async "cookbook.week.plan.v1"(input, ctx) {
    const date = dayFrom(input?.date, "date"), servings = servingsOf(input?.servings), line = input?.text === undefined ? "" : oneLine(textOf(input.text, "text", MEAL_NAME_MAX));
    if (!input?.dish && !line) throw refuse("Say what to plan: a dish, or text like “Leftovers”.");
    const assists = !!ctx.task || ctx.actor.kind === "agent" || ctx.actor.kind === "external";
    let there = false;
    const { out, undo } = await change(ctx, { days: [date] }, (s) => {
      const same = input.match === true ? [...s.rows.values()].filter((r) => r.name.toLowerCase() === line.toLowerCase()) : [];
      const row = input.dish ? dishIn(s, input.dish, " To plan it without a dish, give it as text.") : same.length === 1 ? same[0] ?? null : null;
      const had = assists ? Object.values(s.meals).find((m) => m.date === date && m.name === (row?.name ?? line) && m.dish === row?.id && (!row || m.serves === (servings ?? row.serves))) : undefined;
      if (had) { there = true; return mealOut(had, s.rows, s.shopping.meals); }
      if (Object.values(s.meals).filter((m) => m.date === date).length >= DAY_MAX) throw refuse(`A day holds up to ${DAY_MAX} entries.`, "conflict");
      const m: Meal = { id: newId("m"), date, at: Date.now(), name: row?.name ?? line, ...(row ? { dish: row.id, serves: servings ?? row.serves } : {}) };
      s.meals[m.id] = m;
      return mealOut(m, s.rows, {});
    });
    if (there) return { meal: out, message: `${out.name} is planned already, ${dayInWords(date, today())}.`, already: true, undo: null };
    const now = await read(ctx, { dishes: out.dish ? [out.dish] : [] }), names = namedIn(now.avoid, (out.dish && now.dishes[out.dish]) || { name: out.name });
    const warn = names.length ? ` It has ${listed(names)}, which you leave out.` : "";
    return { meal: out, message: `Planned ${out.name}${out.servings ? ` for ${out.servings}` : ""}, ${dayInWords(date, today())}.${warn}`, ...undoOf(undo, `Take ${out.name} off the plan`) };
  },

  async "cookbook.week.change.v1"(input, ctx) {
    const date = dayFrom(input?.date, "date"), to = input?.to === undefined ? date : dayFrom(input.to, "to"), servings = servingsOf(input?.servings);
    const { out, undo } = await change(ctx, { days: [date, to], shopping: true }, (s) => {
      const m = mealIn(s, input?.meal, date);
      if (servings && !m.dish) throw refuse("Only a dish has servings.");
      // A moved meal goes to the end of its new day.
      const next: Meal = { ...m, date: to, ...(to === date ? {} : { at: Date.now() }), ...(servings ? { serves: servings } : {}) };
      s.meals[m.id] = next;
      return mealOut(next, s.rows, s.shopping.meals);
    });
    const now = out.servings && servings ? servings : null;
    const message = to !== date ? `Moved ${out.name} to ${dayInWords(to, today())}${now ? `, for ${now}` : ""}.` : now ? `${out.name} is now for ${now}.` : `${out.name} stays as it is.`;
    return { meal: out, message, ...undoOf(undo, `Put ${out.name} back as it was`) };
  },

  async "cookbook.week.remove.v1"(input, ctx) {
    const date = dayFrom(input?.date, "date");
    const { out, undo } = await change(ctx, { days: [date], shopping: true }, (s) => {
      const m = mealIn(s, input?.meal, date);
      delete s.meals[m.id];
      return mealOut(m, s.rows, s.shopping.meals);
    });
    return { meal: out, message: `Took ${out.name} off ${dayInWords(date, today())}.`, ...undoOf(undo, `Put ${out.name} back on the plan`) };
  },

  async "cookbook.week.needs.v1"(input, ctx) {
    const from = dayFrom(input?.from, "from"), days = daysFrom(from, daysOf(input?.days));
    const s = await read(ctx, { days, dishes: await dishesPlanned(ctx, days), shopping: true });
    const meals = mealsBetween(s, from, days.length).filter((m) => m.dish).map((m): NeededMeal => {
      const out = mealOut(m, s.rows, s.shopping.meals);
      return { id: m.id, date: m.date, when: dayInWords(m.date, today()), name: out.name, servings: out.servings, state: stateOfMeal(s, m), shoppedFor: out.shoppedFor };
    });
    const { leftOut, atHome } = shopFor(s, mealsBetween(s, from, days.length), false);
    return { meals, leftOut, atHome };
  },

  // ---------------------------------------------------------------- shopping

  async "cookbook.shopping.list.v1"(_input, ctx) {
    const s = await read(ctx, { shopping: true }), groups = groupsOf(s.shopping, today()), open = left(s), total = totalText(groups.flatMap((g) => g.items), (minor, code) => plainMoney(minor, cashOf(code)));
    return { ...(total ? { total } : {}), groups, left: open, ticked: linesOf(s.shopping).length - open, text: listText(groups) };
  },

  async "cookbook.shopping.needed.v1"(input, ctx) {
    const from = dayFrom(input?.from, "from"), count = daysOf(input?.days), days = daysFrom(from, count);
    const s = await read(ctx, { days, dishes: await dishesPlanned(ctx, days), shopping: true }), meals = mealsBetween(s, from, count);
    // What was read is only a copy: it is put on that one, to add up, and nothing is written.
    const { leftOut } = shopFor(s, meals, false);
    return { from, to: addDays(from, count - 1), dinners: meals.filter((m) => m.dish).map((m) => `${mealOut(m, s.rows, s.shopping.meals).name} (${dayInWords(m.date, today())})`), ...toBuy(groupsOf(s.shopping, today())), leftOut };
  },

  async "cookbook.shopping.add.v1"(input, ctx) {
    const servings = servingsOf(input?.servings), again = input?.again === true;
    if (input?.text !== undefined) {
      const text = textOf(input.text, "text", TYPED_MAX);
      const { out, undo } = await change(ctx, { shopping: true }, (s) => {
        const needs = typedNeeds(text, s.shopping.groups);
        if (!needs.length) throw refuse("Say what to buy, like “2 onions” or “milk”.");
        const p = put(s.shopping, needs, lineId, Date.now());
        return shopAnswer(s, p, p.already.map((l) => l.name), [], typedText(p));
      });
      return { ...out, ...undoOf(undo, `Take ${listed(out.added.map((i) => i.name))} off the shopping list`) };
    }
    if (input?.dish !== undefined) {
      const { id } = dishIn(await read(ctx), input.dish);
      const { out, undo } = await change(ctx, { dishes: [id], shopping: true }, (s) => {
        const dish = s.dishes[id], src = `dish:${id}`;
        if (!dish) throw refuse("That dish is not here any more.", "not_found");
        const there = linesOf(s.shopping).some((l) => isLeft(l) && l.parts.some((p) => p.src === src));
        if (there && !again) return shopAnswer(s, { lines: [], fresh: 0, already: [] }, [dish.name], [], `${dish.name} is already on your list.`);
        const n = needsOf(dish, servings ?? dish.serves, { src }, s.shopping.groups, s.basics, thereIn(s)), p = put(s.shopping, n.needs, lineId, Date.now());
        return shopAnswer(s, p, [], [...new Set(n.leftOut)], neededText(p, [dish.name], [], n.leftOut, [...new Set(n.atHome)]), [...new Set(n.atHome)]);
      });
      return { ...out, ...undoOf(undo, "Take it off the shopping list") };
    }
    const from = dayFrom(input?.from, "from"), count = daysOf(input?.days), days = daysFrom(from, count), only = Array.isArray(input?.meals) ? new Set(input.meals) : null;
    const { out, undo } = await change(ctx, { days, dishes: await dishesPlanned(ctx, days), shopping: true }, (s) => {
      const meals = mealsBetween(s, from, count).filter((m) => !only || only.has(m.id));
      if (!meals.some((m) => m.dish)) throw refuse(`No dish is planned from ${dayInWords(from, today())} on. Plan one first, or say what to buy.`, "not_found");
      const r = shopFor(s, meals, again);
      return shopAnswer(s, r.put, r.there, r.leftOut, neededText(r.put, r.done, r.there, r.leftOut, r.atHome) || "There is nothing to buy for these days.", r.atHome);
    });
    return { ...out, ...undoOf(undo, "Take it off the shopping list") };
  },

  async "cookbook.shopping.tick.v1"(input, ctx) {
    const ticked = input?.ticked !== false;
    let already = false;
    const { out } = await change(ctx, { shopping: true, ...(ticked ? {} : { beside: [SPENT] }) }, (s) => {
      let l: Line | undefined = input?.id === undefined ? undefined : s.shopping.lines[input.id];
      if (!l && input?.id === undefined) {
        const name = textOf(input?.name, "name", 200), all = findLines(s.shopping, name), waiting = all.filter((x) => isLeft(x) === ticked), hits = waiting.length ? waiting : all;
        if (hits.length > 1) throw refuse(`Several things fit “${oneLine(name)}”: ${listed(hits.slice(0, 6).map((x) => x.name))}. Say which one.`, "conflict");
        l = hits[0];
        if (!l) throw refuse(`“${oneLine(name)}” is not on the shopping list.`, "not_found");
      }
      if (!l) throw refuse("That is not on the shopping list any more.", "not_found");
      const { ticked: was, ...rest } = l, next: Line = ticked ? { ...rest, ticked: was ?? Date.now() } : rest;
      already = isLeft(l) !== ticked;
      s.shopping.lines[l.id] = next;
      if (!ticked) s.beside[SPENT] = withoutThing(s.beside[SPENT], l.id);
      return { item: itemOut(next, today(), s.shopping.known), left: left(s) };
    }, false);
    return { ...out, message: ticked ? `Ticked ${out.item.name}. ${out.left ? `${counted(out.left, "thing")} left.` : "That was the last one."}` : `${out.item.name} is back on the list.`,
      undo: already ? null : { action: "cookbook.shopping.tick.v1", input: { id: out.item.id, ticked: !ticked }, title: `${ticked ? "Untick" : "Tick"} ${out.item.name}` } };
  },

  async "cookbook.shopping.change.v1"(input, ctx) {
    const name = input?.name === undefined ? undefined : capital(oneLine(textOf(input.name, "name", THING_MAX))), amount = input?.amount === undefined ? undefined : oneLine(textOf(input.amount, "amount", 60));
    if (name === "") throw refuse("Give it a name.");
    const wanted = input?.group, group: GroupId | undefined = wanted === undefined ? undefined : isGroup(wanted) ? wanted : GROUPS.find((g) => g.name.toLowerCase() === String(wanted).toLowerCase())?.id;
    if (wanted !== undefined && !group) throw refuse(`There is no group “${String(wanted)}”. Use one of these: ${GROUPS.map((g) => g.name).join(", ")}.`);
    const from = input?.from === undefined ? undefined : oneLine(textOf(input.from, "from", FROM_MAX));
    if (input?.currency !== undefined && !isCurrency(input.currency)) throw refuse("currency must be a code like EUR.");
    const { out, undo } = await change(ctx, { shopping: true }, (s) => {
      const l = s.shopping.lines[String(input?.id)];
      if (!l) throw refuse("That is not on the shopping list any more.", "not_found");
      const next = changeLine(s.shopping, l, { name, amount, group, from, cost: costIn(input.cost, input.currency ?? codeFor(s.shopping.known, l.name)) });
      return { line: next, item: itemOut(next, today(), s.shopping.known), moved: next.group !== l.group };
    });
    return { item: out.item, message: `${lineText(out.line)}${out.moved ? ` is now under ${groupName(out.line.group)}` : " is saved"}.`, ...undoOf(undo, `Put ${out.line.name} back as it was`) };
  },

  async "cookbook.shopping.remove.v1"(input, ctx) {
    const ids = Array.isArray(input?.ids) ? new Set(input.ids) : null;
    if (!ids && !input?.ticked && !input?.everything) throw refuse("Say what to take off: ids, ticked or everything.");
    const { out, undo } = await change(ctx, { shopping: true }, (s) => {
      const gone = linesOf(s.shopping).filter((l) => input.everything || ids?.has(l.id) || (input.ticked && !isLeft(l)));
      if (!gone.length) throw refuse(ids ? "That is not on the shopping list any more." : input.ticked ? "Nothing is ticked." : "The shopping list is empty.", "not_found");
      for (const l of gone) delete s.shopping.lines[l.id];
      // An emptied list starts again: the dinners can be added as if for the first time.
      if (input.everything) s.shopping.meals = {};
      return { gone: gone.map((l) => l.name), left: left(s) };
    });
    const [first] = out.gone, message = input.everything ? "Emptied the shopping list." : out.gone.length === 1 ? `Took ${first} off the list.` : `Took ${out.gone.length} ${input.ticked ? "ticked " : ""}things off the list.`;
    return { removed: out.gone.length, left: out.left, message, ...undoOf(undo, `Put ${out.gone.length === 1 ? first : `${out.gone.length} things`} back on the list`) };
  },

  async "cookbook.spending.state.v1"(_input, ctx) { return spendingState(ctx); },

  async "cookbook.spending.set.v1"(input, ctx) {
    const key = keyOf(input?.key);
    if (input.there === false) return { message: await takeTotalOut(ctx, key) };
    const { said, message } = await putTotal(ctx, key, input, today());
    return { message, undo: { action: "cookbook.spending.set.v1", input: { key, there: false }, title: `Take ${said} out of Spending` } };
  },

  async "cookbook.basics.get.v1"(_input, ctx) { return { items: (await read(ctx)).basics }; },

  async "cookbook.basics.set.v1"(input, ctx) {
    if (!Array.isArray(input?.items) || !input.items.every((x) => typeof x === "string")) throw refuse("items must be a list of names, like Salt.");
    const seen = new Set<string>(), items = input.items.map((x) => capital(oneLine(x))).filter((x) => { const k = flat(x); if (!x || seen.has(k)) return false; seen.add(k); return true; });
    if (items.length > BASICS_MAX) throw refuse(`The list can have up to ${BASICS_MAX} things.`);
    if (items.some((x) => x.length > THING_MAX)) throw refuse(`A name can be up to ${THING_MAX} characters.`);
    const { undo } = await change(ctx, {}, (s) => { s.basics = items; });
    return { items, message: items.length ? `Always at home: ${listed(items.slice(0, 12))}.` : "Nothing is left out of shopping now.", ...undoOf(undo, "Put the list of basics back") };
  },

  // ---------------------------------------------------------------- at home

  async "cookbook.pantry.get.v1"(_input, ctx) {
    const s = await read(ctx, { shopping: true });
    return { things: thingsOut(s.pantry, s.shopping.groups), always: s.basics, maybe: maybeHome(s.rows.values(), s.basics, s.pantry, MAYBE) };
  },

  async "cookbook.pantry.add.v1"(input, ctx) {
    const text = input?.text === undefined ? "" : textOf(input.text, "text", TYPED_MAX), bought = input?.ticked === true;
    if (!text.trim() && !bought) throw refuse("Say what is at home, like “rice, eggs and onions”.");
    const { out, undo } = await change(ctx, { shopping: true }, (s) => {
      const names = typedNeeds(text, s.shopping.groups).map((n) => n.name);
      if (text.trim() && !names.length) throw refuse("Say what is at home, like “rice, eggs and onions”.");
      if (bought) {
        const got = linesOf(s.shopping).filter((l) => !isLeft(l));
        if (!got.length) throw refuse("Nothing is ticked on the shopping list.", "not_found");
        // Soap and bin bags are no food: they leave the list, and nobody cooks with them.
        for (const l of got) { if (l.group !== "home") names.push(l.name); delete s.shopping.lines[l.id]; }
      }
      const kept = names.filter((n) => !s.basics.some((b) => flat(b) === flat(n))), r = stock(s.pantry, kept, () => newId("p"), Date.now());
      if (r.things.length > PANTRY_MAX) throw refuse(`There is room for ${PANTRY_MAX} things at home. Take off what is used up first.`, "conflict");
      s.pantry = r.things;
      return { added: r.fresh, already: [...r.again, ...names.filter((n) => !kept.includes(n))], count: r.things.length };
    });
    const { added, already } = out, there = already.length ? `${added.length ? "There already: " : ""}${listed(already.slice(0, 6))}${added.length ? "." : ` ${already.length === 1 ? "is" : "are"} there already.`}` : "";
    const message = bought ? (added.length + already.length ? `Put ${counted(added.length + already.length, "thing")} away at home.` : "Took what is ticked off the list.") : [added.length ? `At home now: ${listed(added.slice(0, 6))}${added.length > 6 ? ` and ${added.length - 6} more` : ""}.` : "", there].filter(Boolean).join(" ");
    return { ...out, message, ...undoOf(undo, bought ? "Put them back on the shopping list" : "Take them off again") };
  },

  async "cookbook.pantry.change.v1"(input, ctx) {
    const { low, use } = input ?? {}, name = input?.rename === undefined ? undefined : capital(oneLine(textOf(input.rename, "rename", THING_MAX)));
    if (name === "") throw refuse("Give it a name.");
    if (use !== undefined && use !== null && !isDay(use)) throw refuse(`use ${DAY_HELP}`);
    if (low === undefined && use === undefined && name === undefined && input?.always !== true) throw refuse("Say what changes: low, use, rename or always.");
    const { out, undo } = await change(ctx, { shopping: true }, (s) => {
      const t = thingIn(s, input ?? {}), next: Thing = { id: t.id, name: name ?? t.name, at: t.at, ...((low ?? t.low) ? { low: true as const } : {}), ...((use === undefined ? t.use : use) ? { use: (use ?? t.use) as string } : {}) };
      if (name !== undefined && s.pantry.some((x) => x.id !== t.id && flat(x.name) === flat(name))) throw refuse(`${name} is there already.`, "conflict");
      if (input?.always === true) {
        if (s.basics.length >= BASICS_MAX) throw refuse(`The list can have up to ${BASICS_MAX} things.`);
        s.pantry = s.pantry.filter((x) => x.id !== t.id);
        if (!s.basics.some((b) => flat(b) === flat(next.name))) s.basics = [...s.basics, next.name];
      } else s.pantry = s.pantry.map((x) => (x.id === t.id ? next : x));
      return thingOut(next, s.shopping.groups);
    });
    const message = input?.always === true ? `You always have ${out.name.toLowerCase()} now.` : low === true ? `${out.name} runs low. It goes on the list when a dish needs it.` : low === false ? `There is enough ${out.name.toLowerCase()}.` : use ? `${out.name}: ${useText(use, today()).toLowerCase()}.` : `${out.name} is saved.`;
    return { thing: out, message, ...undoOf(undo, `Put ${out.name} back as it was`) };
  },

  async "cookbook.pantry.remove.v1"(input, ctx) {
    const ids = Array.isArray(input?.ids) ? new Set(input.ids) : null, buy = input?.shopping === true;
    if (!ids && input?.name === undefined) throw refuse("Say what is used up: ids or a name.");
    const { out, undo } = await change(ctx, { shopping: true }, (s) => {
      const gone = ids ? s.pantry.filter((t) => ids.has(t.id)) : [thingIn(s, { name: input?.name })];
      if (!gone.length) throw refuse("That is not at home any more.", "not_found");
      const off = new Set(gone.map((t) => t.id));
      s.pantry = s.pantry.filter((t) => !off.has(t.id));
      if (buy) put(s.shopping, typedNeeds(gone.map((t) => t.name).join("\n"), s.shopping.groups), lineId, Date.now());
      return { removed: gone.map((t) => t.name), count: s.pantry.length };
    });
    const names = out.removed.length > 3 ? counted(out.removed.length, "thing") : listed(out.removed), many = out.removed.length > 1;
    return { ...out, message: buy ? `${names} ${many ? "are" : "is"} used up, and on the shopping list.` : `${names} ${many ? "are" : "is"} used up.`, ...undoOf(undo, `Put ${names} back`) };
  },

  async "cookbook.cook.now.v1"(input, ctx) {
    const s = await read(ctx, { cooked: true }), most = input?.missing ?? MISSING, limit = input?.limit ?? SEARCH_LIMIT;
    if (!Number.isInteger(most) || most < 0 || most > 20) throw refuse("missing must be a whole number from 0 to 20.");
    if (!Number.isInteger(limit) || limit < 1 || limit > LIMITS.dishes) throw refuse(`limit must be a whole number from 1 to ${LIMITS.dishes}.`);
    // With nothing written down, a dish of only basics is no answer to the question.
    const all = s.pantry.length ? cookNow(s.rows.values(), s.basics, s.pantry, today(), s.avoid, histories(Object.values(s.cooked))) : [];
    return { dishes: all.filter((d) => d.missing.length <= most).slice(0, limit), ready: all.filter((d) => !d.missing.length).length, atHome: s.pantry.length };
  },

  // ---------------------------------------------------------------- the days it was cooked

  async "cookbook.cooked.list.v1"(input, ctx) {
    const s = await read(ctx, { cooked: true }), limit = input?.limit ?? SEARCH_LIMIT, only = input?.dish === undefined ? null : dishIn(s, input.dish).id;
    if (!Number.isInteger(limit) || limit < 1 || limit > COOKED_READ) throw refuse(`limit must be a whole number from 1 to ${COOKED_READ}.`);
    const all = newestFirst(Object.values(s.cooked)).filter((c) => !only || c.dish === only);
    return { cooked: all.slice(0, limit).map((c) => cookedOut(c, today(), s.rows.get(c.dish)?.name)), count: all.length };
  },

  async "cookbook.cooked.add.v1"(input, ctx) {
    const day = today(), date = dayFrom(input?.date, "date"), servings = servingsOf(input?.servings), verdict = input?.verdict === undefined ? undefined : verdictOf(input.verdict) ?? undefined;
    if (date > day) throw refuse("That day is still to come. Plan the dish for it.");
    const { out, undo } = await change(ctx, { cooked: true }, (s) => {
      const row = dishIn(s, input?.dish), was = Object.values(s.cooked).find((c) => c.dish === row.id && c.date === date);
      // The same dish twice on one day is one time: what is said now is added to it.
      const next: Cooked = { ...(was ?? { id: newId("c"), dish: row.id, date, at: Date.now() }), name: row.name, ...(servings ? { serves: servings } : {}), ...(verdict ? { verdict } : {}) };
      s.cooked[next.id] = next;
      return cookedOut(next, day);
    });
    return { cooked: out, message: `${out.name}: cooked ${/^(?:today|yesterday)$/.test(out.when) ? out.when : `on ${out.when}`}${out.verdict ? `. ${verdictText(out.verdict)}` : ""}.`, ...undoOf(undo, `Take ${out.name} off the days you cooked`) };
  },

  async "cookbook.cooked.change.v1"(input, ctx) {
    const verdict = verdictOf(input?.verdict);
    const { out, undo } = await change(ctx, { cooked: true }, (s) => {
      const was = s.cooked[String(input?.id)];
      if (!was) throw refuse("That day is not there any more.", "not_found");
      const { verdict: _was, ...rest } = was, next: Cooked = { ...rest, ...(verdict ? { verdict } : {}) };
      s.cooked[was.id] = next;
      return cookedOut(next, today(), s.rows.get(was.dish)?.name);
    });
    return { cooked: out, message: !verdict ? `Nothing is said about ${out.name} now.` : verdict === "no" ? `${out.name}: not again. Mini does not plan it for you.` : `${out.name}: ${verdictText(verdict).toLowerCase()}.`, ...undoOf(undo, "Put back what was said") };
  },

  async "cookbook.cooked.remove.v1"(input, ctx) {
    const { out, undo } = await change(ctx, { cooked: true }, (s) => {
      const was = s.cooked[String(input?.id)];
      if (!was) throw refuse("That day is not there any more.", "not_found");
      delete s.cooked[was.id];
      return cookedOut(was, today(), s.rows.get(was.dish)?.name);
    });
    return { id: out.id, message: `Took ${out.name} off ${out.when}.`, ...undoOf(undo, `Put ${out.name} back`) };
  },

  async "cookbook.undo.v1"(input, ctx) {
    const id = textOf(input?.id, "id", 100), again = input?.again === true;
    await takeBack(ctx, id, again);
    return { message: again ? "Changed again." : "Undone.", undo: { action: "cookbook.undo.v1", input: { id, ...(again ? {} : { again: true }) }, title: again ? "Take the change back" : "Make the change again" } };
  },

  // ---------------------------------------------------------------- the rest of Mini

  async "cookbook.kept.list.v1"(input, ctx) { return keptList([...(await read(ctx)).rows.values()], input ?? {}); },

  async "cookbook.kept.about.v1"(input, ctx) {
    const subject = parseKeptSubject(input?.subject);
    return keptAbout(subject?.kind === "page" ? await rowsWithPages(ctx) : [], subject, input?.limit);
  },

  async "cookbook.dates.list.v1"(input, ctx) {
    if (!mayReadDates(ctx.actor, ctx.task)) throw datesRefused();
    const range = parseDatesInput(input);
    const [s, team] = await Promise.all([read(ctx, { days: everyDay(range) }), besides(teamDinners(ctx, today()))]);
    return { icon: "bookmark", dates: datesInRange([...dinnerDates(inOrder(Object.values(s.meals)).map((m) => mealOut(m, s.rows, {}))), ...(team ? teamDates(team) : [])], range) };
  },

  // An assistant gets the same as the person: "Find dishes" and "What the team shares" give it every dish too.
  async "cookbook.linked.items.v1"(input, ctx) {
    whoAsksLinked(ctx.actor, ctx.task);
    const day = today(), [{ rows }, team] = await Promise.all([read(ctx), besides(teamDishes(ctx, day))]);
    const own = [...rows.values()].map((r) => ({ key: mineKey(r.id), title: r.name, kind: "Dish", ...(r.minutes ? { detail: minutesText(r.minutes) } : {}) }));
    return linkedItems(input, [...own, ...(team ? teamLinks(team, day) : [])]);
  },

  async "cookbook.team.v1"(_input, ctx) {
    const day = today(), [dishes, dinners, shopping, trips] = await Promise.all([teamDishes(ctx, day), teamDinners(ctx, day), teamShopping(ctx, day), besides(teamTrips(ctx, day))]);
    return teamAnswer(dishes === "none" || dinners === "none" || shopping === "none" ? "none" : dishes && dinners && shopping ? { dishes, dinners, shopping, trips } : null, day, clockNow(new Date()));
  },

  async "cookbook.launcher.dishes.v1"(input, ctx) {
    const day = today(), query = typeof input?.query === "string" ? input.query.slice(0, 200) : "";
    const [{ rows }, dishes, dinners] = await Promise.all([read(ctx), besides(teamDishes(ctx, day)), besides(teamDinners(ctx, day))]);
    return dishesScreen([...rows.values()], query, day, dishes ? teamSection(dishes, dinners, query, day) : undefined);
  },

  async "cookbook.remind.v1"(_input, ctx) {
    return remind(ctx, async (day) => {
      // What the shared week says must not keep the person from hearing about their own.
      const [s, teams] = await Promise.all([read(ctx, { days: [day] }), readCopies<DinnersValue>(ctx, DINNERS, dinnerProblem, day).catch(() => [])]);
      return tonightText(inOrder(Object.values(s.meals).filter((m) => m.date === day)).map((m) => mealOut(m, s.rows, s.shopping.meals)), teams, day);
    });
  },
  async "cookbook.page.links.v1"(_input, ctx) {
    if (!isPageLinksActor(ctx.actor, ctx.task)) return { items: [] };
    return dishPages(await rowsWithPages(ctx));
  },


  async "cookbook.widget.tonight.v1"(_input, ctx) {
    const day = today(), [s, team] = await Promise.all([read(ctx, { days: [day], shopping: true }), besides(teamDinners(ctx, day))]);
    return tonightWidget(inOrder(Object.values(s.meals).filter((m) => m.date === day)).map((m) => mealOut(m, s.rows, s.shopping.meals)), left(s), day, team ? teamTonight(team, day) : []);
  },
  async "cookbook.widget.shopping.v1"(_input, ctx) {
    const day = today(), [s, team, trips] = await Promise.all([read(ctx, { shopping: true }), besides(teamShopping(ctx, day)), besides(teamTrips(ctx, day))]);
    return shoppingWidget(groupsOf(s.shopping, day), team ? teamToBuy(team, trips, day, clockNow(new Date())) : undefined);
  },
});
