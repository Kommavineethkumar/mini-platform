// A stop of the trail as an arrangement (state/trail.ts). Pure: layouts in, layouts out.
import { CORE, newId, type Mode, type ShellLayout, type ViewItem } from "./layout";
import type { Stop, StopPane } from "./trailModel";

export interface StopEnv {
  /** The panes this window has room for. */
  maxCols: number;
  available: (p: StopPane) => boolean;
  /** A view of the app that waits out of sight and can take the place. */
  hidden: (p: StopPane) => string | undefined;
}
export interface StopLayout { layout: ShellLayout; closed: ViewItem[]; focus: string | null; placed: { pane: StopPane; id: string }[] }

/**
 * `l` with the panes of `s`: its views in their order and widths. A view that is open is moved and never opened twice, the dock and the
 * side panel stay, and every other pane goes out of sight. In a window with room for fewer, the pane that had the keyboard is kept.
 */
export function layoutForStop(l: ShellLayout, s: Stop, env: StopEnv): StopLayout {
  let wanted = s.panes.map((pane, k) => ({ pane, share: s.shares[k] ?? 1, front: k === s.front })).filter((x) => env.available(x.pane));
  if (wanted.length > env.maxCols) {
    const front = wanted.findIndex((x) => x.front), from = Math.max(0, Math.min(front, wanted.length - env.maxCols));
    wanted = wanted.slice(from, from + env.maxCols);
  }
  const used = new Set<string>();
  const even = wanted.every((x) => Math.abs(x.share - (wanted[0]?.share ?? 0)) < 0.005);
  const placed: StopLayout["placed"] = [];
  let focus: string | null = null;
  const panes = wanted.map((x): ViewItem => {
    const same = l.items.filter((i) => i.slot === "pane" && i.appId === x.pane.appId && i.viewId === x.pane.viewId && !used.has(i.id));
    const open = same.find((i) => i.id === x.pane.item) ?? same[0];
    const waits = open ? undefined : env.hidden(x.pane);
    const id = open?.id ?? (waits && !used.has(waits) ? waits : newId());
    used.add(id);
    placed.push({ pane: x.pane, id });
    if (x.front) focus = id;
    // A page of Mini's own is told which part of it to show; an app is asked for its item once it is there (state/trail.ts).
    const params = x.pane.appId === CORE ? { sub: x.pane.sub ?? "" } : open?.params;
    return { id, appId: x.pane.appId, viewId: x.pane.viewId, slot: "pane", ...(even ? {} : { size: Math.round(x.share * wanted.length * 1000) / 1000 }), ...(params === undefined ? {} : { params }) };
  });
  if (!panes.length) return { layout: l, closed: [], focus: null, placed: [] };
  const rest = l.items.filter((i) => i.slot !== "pane");
  return {
    layout: { ...l, mode: panes.length as Mode, items: [...panes, ...rest] },
    closed: l.items.filter((i) => i.slot === "pane" && !used.has(i.id)),
    focus: focus ?? panes[0]?.id ?? null, placed,
  };
}
