// What other parts of Mini show of the trips: the "Next trip" widget and the command bar. Data only: Mini draws it. Pure.
import type { LauncherAction, LauncherAnswer, LauncherItem, WidgetChoice, WidgetData } from "@mini/types";
import { isAhead, isTheirs, type Booking, type PackItem, type PlanItem, type Todo, type TripRow } from "./core";
import { addDays, dayTitle, daysBetween } from "./days";
import { progressText, type Progress } from "./packs";
import { byStart, isOver, whatOf, type Entry } from "./plan";
import { toDoLine } from "./todo";

const APP = "dev.mini.trips";
/** The bar and a shared screen take this many characters. */
const GLANCE_MAX = 24;
const WIDGET_ENTRIES = 5;
/** The card turns into the packing list this many days before the trip, with at most this many things on it. */
const PACK_DAYS = 3;
const WIDGET_PACK = 12;
const CODES_MAX = 5;

/** One trip with what a glance at it needs. */
export interface Glimpse { row: TripRow; next: Entry[]; packing: Progress; bookings: Booking[]; /** How many things the person still has to book. */ toBook?: number; /** What they still have to do before it, the first due first. */ toDo: Todo[]; toPack: (PackItem & { /** On the list of a shared trip, which only the open app changes. */ forAll?: true })[] }

/** "Today, 09:30", "Fri 14 May". */
export function whenOf(e: Pick<Entry, "day" | "time">, today: string): string {
  if (!e.day) return "";
  const day = e.day === today ? "Today" : e.day === addDays(today, 1) ? "Tomorrow" : dayTitle(e.day);
  return e.time ? `${day}, ${e.time}` : day;
}
const facts = (...parts: (string | undefined)[]): string => parts.filter(Boolean).join(" · ");

/** The trips a widget can be set to: the ones that are on or still to come, the next first. */
export const tripChoices = (rows: readonly TripRow[]): WidgetChoice[] => rows.filter(isAhead).slice(0, 100).map((r) => ({ value: r.id, label: r.name, ...(r.when ? { hint: r.when } : {}) }));

/** `chosen`: the person set the card to this trip, so what is left to pack stands on it however far away the trip is. */
export function nextWidget(g: Glimpse | null, today: string, chosen = false): WidgetData {
  const w = drawTrip(g, today, chosen);
  return chosen && g ? { ...w, chosen: { text: g.row.name } } : w;
}

function drawTrip(g: Glimpse | null, today: string, chosen: boolean): WidgetData {
  if (!g || !isAhead(g.row)) return { kind: "empty", title: "Next trip", empty: { text: "No trip coming up. Open Trips to plan one." }, glance: { text: "No trip coming up", icon: "map" } };
  const { row, next, packing } = g;
  const open = (tab: string) => ({ app: APP, view: "main", params: { trip: row.id, tab } });
  const items: NonNullable<WidgetData["items"]> = next.slice(0, WIDGET_ENTRIES).map((e) => ({
    id: `${e.id} ${e.day}`, title: e.text, subtitle: facts(whenOf(e, today), whatOf(e)), icon: e.kind === "booking" ? "bookmark" : "clock", open: open("plan"),
  }));
  const pack = { id: "packing", title: "Packing", subtitle: progressText(packing), icon: "check", open: open("packing") };
  const todo = toDoLine(g.toDo, today), todos = todo ? [{ id: "todo", title: todo.title, subtitle: facts(...todo.about), icon: "check", open: open("plan") }] : [];
  // What is due by now comes before all else; the count of what is still to do comes after what is next and the packing.
  const [due, toDo] = todo?.urgent ? [todos, []] : [[], todos];
  const add = row.status === "ahead" || row.status === "open" ? { add: { id: "trips.packing.add.v1", label: "Add to the packing list", field: "item", placeholder: "Add something to pack", input: { trip: row.id }, done: "On the packing list" } } : {};
  const glance = { text: row.when.length > GLANCE_MAX ? "Next trip" : row.when, icon: "map" };
  const toPack = g.toPack.slice(0, WIDGET_PACK).map((p) => ({
    id: `pack-${p.id}`, title: p.amount > 1 ? `${p.amount} ${p.name}` : p.name, open: open("packing"),
    ...(p.forAll ? {} : { action: { id: "trips.packing.tick.v1", label: "Packed", icon: "check", input: { trip: row.id, items: [p.id], packed: true }, done: "Packed", undo: { id: "trips.packing.tick.v1", input: { trip: row.id, items: [p.id], packed: false } } } }),
  }));
  // In the last days before it starts the card is the packing list: what comes first, then what still has to go in the bag.
  if (row.status === "ahead" && row.from && daysBetween(today, row.from) <= PACK_DAYS && g.toPack.length) {
    return {
      kind: "progress", title: row.name, progress: { value: packing.packed, max: packing.total, label: facts("packed", row.when.toLowerCase()) }, glance, ...add,
      items: [...due, ...items.slice(0, 1), ...toDo, ...toPack],
    };
  }
  // On a small tile only the first rows show: the packing comes second, after what is next.
  if (chosen && toPack.length) items.splice(1, items.length, pack, ...toDo, ...toPack);
  else items.splice(1, 0, ...(packing.total && (packing.packed < packing.total || !items.length) ? [pack] : []), ...toDo);
  items.unshift(...due);
  if (!items.length) items.push({ id: "none", title: "Nothing planned yet", subtitle: "Open the trip to add to it", icon: "cal", open: open("plan") });
  const days = row.status === "ahead" && row.from ? daysBetween(today, row.from) : 0;
  // Before it starts, the figure over the list is the days to go. Then there is none: "Day 4 of 8" says it, and the rows are no count of anything.
  return { kind: "list", title: row.name, ...(days > 1 ? { value: days, unit: "days", subtitle: `days until ${row.name}` } : { value: "", subtitle: facts(row.when, row.dates) }), glance, items, ...add };
}

function item(g: Glimpse, today: string, codes: boolean): LauncherItem {
  const { row, packing } = g, next = g.next[0], todo = toDoLine(g.toDo, today), toDo = ["To do before you go", todo && facts(todo.urgent ? todo.title : undefined, ...todo.about)] as const;
  const open: LauncherAction = { do: "open", title: "Open trip", icon: "right", view: "main", params: { trip: row.id } };
  const copies = g.bookings.filter((b) => b.code && !isOver(b, today)).sort(byStart).slice(0, CODES_MAX)
    .map((b): LauncherAction => ({ do: "copy", title: `Copy the code for ${b.title}`.slice(0, 80), icon: "copy", text: b.code ?? "", section: "Booking codes" }));
  const rows = [
    ...(todo?.urgent ? [toDo] : []),
    ["When", row.dates ?? row.when], ["Places", row.places], ["Shared", row.shared && `With ${row.shared.with}, by ${row.shared.mine ? "you" : row.shared.by}`], ["Next", next && facts(next.text, whenOf(next, today))],
    ["Packing", packing.total ? progressText(packing) : undefined], ...(todo?.urgent ? [] : [toDo]),
  ] as const;
  return {
    id: row.id, title: row.name, subtitle: facts(row.dates ? row.when : undefined, row.dates ?? row.when, row.places), icon: "map",
    detail: { facts: rows.flatMap(([label, value]) => (value ? [{ label, value }] : [])) },
    actions: [open, ...(codes ? copies : []), { do: "open", title: "Open the packing list", icon: "check", view: "main", params: { trip: row.id, tab: "packing" } }],
  };
}

/** The trips to open, the one that is on or next first. Codes are only for the person who presses, never for an agent that asks. */
export function openScreen(all: readonly Glimpse[], today: string, codes: boolean): LauncherAnswer {
  const part = (title: string, of: (r: TripRow) => boolean) => ({ title, items: all.filter((g) => of(g.row)).map((g) => item(g, today, codes)) });
  return {
    screen: "list", placeholder: "Which trip?", sections: [part("Coming up", isAhead), part("Shared with you", (r) => isTheirs(r) && r.status !== "past"), part("Past", (r) => r.status === "past")].filter((s) => s.items.length),
    empty: { title: "No trips yet", text: "Open Trips to plan the first one." },
  };
}

const FOUND = 200;
const plainWords = (s: string): string => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
/**
 * What the command bar finds: every trip, and what is in it by its own name (a hotel, a flight, a plan). Return opens the trip where
 * that stands. With more than the bar takes, only what has the words goes. A booking is also found by its code, for the person alone.
 */
export function findScreen(trips: readonly { glimpse: Glimpse; plan: readonly PlanItem[] }[], query: string, today: string, codes: boolean): LauncherAnswer {
  const within = (r: TripRow, id: string, title: string, about: string, icon: string, tab: string, words: (string | undefined)[], more: LauncherAction[] = []): LauncherItem => ({
    id: `${r.id}/${id}`, title, subtitle: facts(r.name, about), icon, keywords: words.flatMap((w) => (w ? [w.replace(/\s+/g, " ").trim().slice(0, 100)] : [])),
    actions: [{ do: "open", title: tab === "bookings" ? "Open the booking" : "Open the plan", icon: "right", view: "main", params: { trip: r.id, tab } }, ...more],
  });
  const bookings = trips.flatMap(({ glimpse: { row, bookings: all } }) => all.map((b) => within(row, b.id, b.title, whenOf({ day: b.from, time: b.fromTime }, today) || "No day yet", "bookmark", "bookings", [b.place, codes ? b.code : undefined],
    codes && b.code ? [{ do: "copy", title: "Copy the code", icon: "copy", text: b.code }] : [])));
  const plans = trips.flatMap(({ glimpse: { row }, plan }) => plan.map((p) => within(row, p.id, p.text, whenOf(p, today) || "Idea", "clock", "plan", [])));
  let items = [...trips.map((t) => item(t.glimpse, today, codes)), ...bookings, ...plans];
  if (items.length > FOUND) {
    const typed = plainWords(query).split(/\s+/).filter(Boolean);
    items = items.filter((i) => { const has = plainWords([i.title, i.subtitle, ...(i.keywords ?? [])].join(" ")); return typed.every((w) => has.includes(w)); });
  }
  return { screen: "list", placeholder: "Find a trip or a booking", items: items.slice(0, FOUND), empty: { title: "No trips yet", text: "Open Trips to plan the first one." } };
}
