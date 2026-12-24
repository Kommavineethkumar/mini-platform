// The "Shopping list" widget: what is still to buy, ticked off where it stands, and a box for the thing that just ran out. Pure.
import type { WidgetData } from "@mini/types";
import type { GroupOut } from "./shopping";

const APP = "dev.mini.cookbook";
const TICK = "cookbook.shopping.tick.v1";
const ROWS = 20;

/** `team`: what is still to buy on the shared list, ticked off in Cookbook itself. In the order of the list itself, one part of the shop after the other. The glance is a count: it may stand in the menu bar. */
export function shoppingWidget(groups: readonly GroupOut[], team?: WidgetData["footer"]): WidgetData {
  const title = "Shopping list", open = { app: APP, view: "main", params: { tab: "shopping" } };
  const left = groups.flatMap((g) => g.items.filter((i) => !i.ticked));
  const add = { id: "cookbook.shopping.add.v1", label: "Add to the list", field: "text", placeholder: "Add 2 onions, milk", done: "On the shopping list" }, footer = team ? { footer: team } : {};
  if (!left.length) return { kind: "empty", title, glance: { text: "Nothing to buy", icon: "check" }, empty: { text: team ? "Nothing to buy for you." : "Nothing to buy." }, add, ...footer };
  return {
    kind: "list", title, value: left.length, subtitle: "to buy", glance: { text: `${left.length} to buy`, icon: "list" }, add, ...footer,
    items: left.slice(0, ROWS).map((i) => ({
      id: i.id, title: i.name, ...(i.amount ? { badge: i.amount } : {}), open,
      action: { id: TICK, label: "Bought", icon: "check", input: { id: i.id, ticked: true }, done: "Ticked off", undo: { id: TICK, input: { id: i.id, ticked: false } } },
    })),
  };
}
