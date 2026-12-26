// Fixed top-bar actions (docs/design/app-kinds.md § 7.5, AK17): the rules of a press, without the screen. Pure; state/topbarActions.ts
// wires them to the host and the layout. The strip's contents (visible / More / hidden, order, defaults) come from `topbarStripModel`
// in `@mini/types/topbar`, which the Builder's preview uses too.
import type { ActionDef, TopbarAction } from "@mini/types";

/** How many actions show in the strip at this window width: two in a wide window, one in a medium one. The rest wait behind
 *  "More actions", and a narrow window keeps only the menu (docs/dev/SIMPLE_FIRST.md: a calm bar with one clear next step). */
export function stripCapacity(winWidth: number, max = 2): number {
  return winWidth >= 1100 ? max : winWidth >= 800 ? Math.min(1, max) : 0;
}

/**
 * One action left over takes the place of "More actions" and its "1 more", which are wider than the action's own button: it shows.
 * Two or more wait behind More as before.
 */
export function showLast<M extends { visible: TopbarAction[]; more: TopbarAction[] }>(model: M): M {
  return model.more.length === 1 ? { ...model, visible: [...model.visible, ...model.more], more: [] } : model;
}

/**
 * The actions a "More actions" menu lists. The default top bar draws `visible` as buttons, so its menu lists only the overflow
 * (`more`); a theme frame draws no strip, so with `every` its menu lists `visible` then `more`. Hidden actions are in neither.
 */
export function menuActions(model: { visible: TopbarAction[]; more: TopbarAction[] }, every: boolean): TopbarAction[] {
  return every ? model.visible.concat(model.more) : model.more;
}

export type PressPlan =
  /** Run the action now through the dispatcher, as the person. */
  | { how: "run"; input: Record<string, unknown>; confirm?: { title: string; body: string; button: string; danger: boolean } }
  /** The action needs more than the strip can give: open the app's view with the form (the view gets `topbarAction` in its params). */
  | { how: "open"; viewId: string; missing: string[] }
  | { how: "none"; why: string };

const required = (def: ActionDef | undefined): string[] => {
  const r = (def?.input as { required?: unknown } | undefined)?.required;
  return Array.isArray(r) ? r.filter((x): x is string => typeof x === "string") : [];
};

/**
 * What pressing `a` does. Every press goes through the dispatcher as the person, so rules, side-effect classes and requests apply as for
 * any other press. A `destructive` or `external` action always asks first (with the declared `confirm` text if there is one), and so
 * does any action that declares `confirm`. An action whose required input the strip cannot give opens the app's main view instead.
 */
export function planPress(a: TopbarAction, def: ActionDef | undefined, app: { name: string; mainView?: string }): PressPlan {
  if (!def) return { how: "none", why: `${app.name} no longer has the action “${a.title}”.` };
  const input = a.input ?? {};
  const missing = required(def).filter((k) => !(k in input));
  if (missing.length) {
    return app.mainView ? { how: "open", viewId: def.view ?? app.mainView, missing } : { how: "none", why: `${app.name} has no view to ask for ${missing.join(", ")}.` };
  }
  const risky = def.sideEffect === "destructive" || def.sideEffect === "external";
  if (!risky && !a.confirm) return { how: "run", input };
  const body = a.confirm ?? (def.sideEffect === "destructive" ? `${app.name} will ${def.title.charAt(0).toLowerCase()}${def.title.slice(1)}. This cannot be undone.` : `${app.name} will ${def.title.charAt(0).toLowerCase()}${def.title.slice(1)} outside Mini.`);
  return { how: "run", input, confirm: { title: a.title, body, button: a.title, danger: def.sideEffect === "destructive" } };
}
