// The apps a person made themselves (Builder), as Recipes offers them: their actions with plain titles. What their tables keep is read by
// sdk/js/src/madeRecords.ts, which every app of Mini's goes by.
import { an, type MadeAction, type MadeTable, madeTables } from "@mini/sdk/madeRecords";

export { an, appLine, besideList, lower, type MadeAction, type MadeField, type MadeTable, type MadeType, madeTables, upper } from "@mini/sdk/madeRecords";

/** Actions of a made app that Mini calls by itself (its widget, its reminders, its rows in the launcher): no step a person would pick. */
const INNER = /\.(?:widget|reminders|launcher\.\w+|records\.undo)\.v1$/;

/**
 * What the step picker calls a made app's actions, under the app's own name: "Add a customer". `null`: one it does not offer.
 * Undefined for any other app's, which keeps its own title.
 */
export function madeTitle(action: Pick<MadeAction, "id" | "appId">, tables: readonly MadeTable[]): string | null | undefined {
  const own = tables.filter((t) => t.appId === action.appId);
  if (!own.length) return undefined;
  const t = own.find((x) => action.id.startsWith(x.list.replace(/list\.v1$/, "")));
  if (!t) return INNER.test(action.id) ? null : undefined;
  switch (action.id.slice(t.list.length - "list.v1".length)) {
    case "list.v1": return `Find ${t.many}`;
    case "add.v1": return `Add ${an(t.one)}`;
    case "update.v1": return `Change ${an(t.one)}`;
    case "remove.v1": return `Remove ${an(t.one)}`;
    case "import.v1": return `Add many ${t.many} at once`;
    case "change-shared.v1": return `Add or change a shared ${t.one}`;
    case "change-many-shared.v1": return `Add or change many shared ${t.many}`;
    case "remove-shared.v1": return `Remove a shared ${t.one}`;
    default: return undefined;
  }
}
/** The actions as the host lists them, the ones of made apps under those titles. The ones left out of the picker keep their own. */
export function nameMade<A extends MadeAction & { title: string }>(actions: readonly A[]): A[] {
  const tables = madeTables(actions);
  return actions.map((a) => { const title = tables.length ? madeTitle(a, tables) : undefined; return title ? { ...a, title } : a; });
}
