// Pair (lab `labs.pair`): two views opened side by side by a drag in the sidebar (an app icon onto another app's icon, a
// tab onto another tab, a tab onto the Agent), and a tap on the one in front that gives it the whole window. The pair is
// remembered by its two item ids while the layout is that split, or that one pane with the other kept as a hidden column
// (the state Restore default layout uses), so a palette command or the same drag brings the split back. Any other change
// (a close, another split, an open that replaces the pane) forgets it. Nothing here closes a view: views that leave the
// screen stay open as hidden columns, and every change goes through `replaceLayout`, so Undo layout change steps back.
import { effect, signal } from "@preact/signals";
import { columnSlots, findItem, type ShellLayout, type ViewItem } from "./layout";
import { appById, deliverParams, focused, focusView, layout, newItemId, replaceLayout, withPane } from "./store";
import { announce } from "./announce";

/** The remembered pair: left and right item ids, in the order the split showed them. */
export interface Pair { left: string; right: string }
export const pair = signal<Pair | null>(null);
/** The app id a drag would pair with (its sidebar button lights up). */
export const pairTarget = signal<string | null>(null);

const strip = (i: ViewItem, size = true): ViewItem => {
  const { col: _c, size: s, ...rest } = i;
  return size && i.slot === "pane" && s !== undefined ? { ...rest, slot: "pane", size: s } : { ...rest, slot: "pane" };
};

/** `l` as the pair's split: `left` and `right` as the two columns, every other column kept open as a hidden one. */
export function pairLayout(l: ShellLayout, left: ViewItem, right: ViewItem): ShellLayout {
  const others = l.items.filter((i) => i.id !== left.id && i.id !== right.id);
  // A view that comes from the dock or the sidebar panel drops its height; panes keep their width weights.
  return { ...l, mode: 2, items: [strip(left), strip(right), ...others.filter((i) => i.slot === "pane").map((i) => strip(i)), ...others.filter((i) => i.slot !== "pane")] };
}

/** `l` with `front` as the one visible pane and `other` right behind it (a hidden column, still running). */
export function soloLayout(l: ShellLayout, front: ViewItem, other: ViewItem): ShellLayout {
  const others = l.items.filter((i) => i.id !== front.id && i.id !== other.id);
  return { ...l, mode: 1, items: [strip(front), strip(other), ...others.filter((i) => i.slot === "pane").map((i) => strip(i)), ...others.filter((i) => i.slot !== "pane")] };
}

/** "split" while `l` shows the pair side by side, "solo" while one of them fills the window with the other behind it. */
export function pairShape(l: ShellLayout, p: Pair): "split" | "solo" | null {
  const cols = columnSlots(l, l.mode);
  if (l.mode === 2 && cols[0]?.id === p.left && cols[1]?.id === p.right) return "split";
  if (l.mode !== 1 || !cols[0]) return null;
  const other = cols[0].id === p.left ? p.right : cols[0].id === p.right ? p.left : null;
  return other && findItem(l, other)?.slot === "pane" ? "solo" : null;
}

// Forget the pair as soon as the layout is no longer one of its two shapes. Reads only `pair` and `layout`.
effect(() => {
  const p = pair.value;
  if (p && !pairShape(layout.value, p)) pair.value = null;
});

const nameOf = (i: ViewItem) => appById.value.get(i.appId)?.manifest.name ?? i.appId;
const paneView = (appId: string) => appById.value.get(appId)?.manifest.views.find((v) => withPane(v.slots ?? ["pane"]).includes("pane"));
/** An enabled app that can show a view in a column. */
export const canPair = (appId: string): boolean => !!appById.value.get(appId)?.enabled && !!paneView(appId);

/**
 * The view of `appId` a pair should use: the focused one, else a column on screen, a hidden column, the dock, the
 * sidebar panel (in that order, so an open view is moved rather than duplicated), else a new view of the app.
 */
export function paneItemFor(appId: string, params?: unknown): ViewItem | null {
  if (!canPair(appId)) return null;
  const l = layout.value;
  const f = focused.value;
  const mine = l.items.filter((i) => i.appId === appId && (i.slot === "pane" || withPane(appById.value.get(appId)?.manifest.views.find((v) => v.id === i.viewId)?.slots ?? ["pane"]).includes("pane")));
  const shown = new Set(columnSlots(l, l.mode).map((c) => c?.id));
  const rank = (i: ViewItem) => (i.id === f?.id ? 0 : i.slot === "pane" ? (shown.has(i.id) ? 1 : 2) : i.slot === "dock" ? 3 : 4);
  const found = [...mine].sort((a, b) => rank(a) - rank(b))[0];
  if (found) return params === undefined ? found : { ...found, params };
  const view = paneView(appId);
  return view ? { id: newItemId(), appId, viewId: view.id, slot: "pane", ...(params !== undefined ? { params } : {}) } : null;
}

/** Show `left` and `right` side by side and remember them as the pair. `deliver` hands an open view its new params. */
export function pairViews(left: ViewItem, right: ViewItem, o: { focus?: string; deliver?: string } = {}): void {
  replaceLayout(pairLayout(layout.value, left, right), [], o.focus ?? left.id);
  pair.value = { left: left.id, right: right.id };
  const d = o.deliver ? findItem(layout.value, o.deliver) : undefined;
  if (d && d.params !== undefined) deliverParams(d.id, d.params);
}

/** Icon onto icon: `leftApp` (the dragged one) on the left, `rightApp` on the right. False when either cannot be a column. */
export function pairApps(leftApp: string, rightApp: string): boolean {
  const left = paneItemFor(leftApp), right = paneItemFor(rightApp);
  if (!left || !right || left.id === right.id) { announce("These two apps cannot be shown side by side."); return false; }
  pairViews(left, right);
  announce(`${nameOf(left)} and ${nameOf(right)} side by side.`);
  return true;
}

/** The remembered pair's views and how they are shown, while the layout still has one of its shapes. */
function live(): { shape: "split" | "solo"; left: ViewItem; right: ViewItem; front: ViewItem; other: ViewItem } | null {
  const p = pair.value, l = layout.value;
  const shape = p && pairShape(l, p);
  const left = p && findItem(l, p.left), right = p && findItem(l, p.right);
  if (!shape || !left || !right) return null;
  const front = shape === "split" ? (focused.value?.id === right.id ? right : left) : columnSlots(l, 1)[0]?.id === right.id ? right : left;
  return { shape, left, right, front, other: front === left ? right : left };
}
export const canRestorePair = (): boolean => live()?.shape === "solo";

/** Back to the pair's split from one pane. False when there is no pair to restore. */
export function restorePair(): boolean {
  const p = live();
  if (p?.shape !== "solo") return false;
  const { left, right, front } = p;
  pairViews(left, right, { focus: front.id });
  announce(`${nameOf(left)} and ${nameOf(right)} side by side again.`);
  return true;
}

/**
 * A tap on an app's icon while a pair is remembered. In the split, the focused pair member's own icon gives it the whole
 * window; in one pane, the other member's icon brings that one to the front. True when handled; false leaves the tap to
 * `openApp` (today's focus or open).
 */
export function tapPair(appId: string): boolean {
  const p = live();
  if (!p) return false;
  const { front, other } = p;
  const l = layout.value;
  if (p.shape === "split") {
    // `front` is the focused member here; focus elsewhere (or another app's icon) is today's tap.
    if (focused.value?.id !== front.id || front.appId !== appId) return false;
    replaceLayout(soloLayout(l, front, other), [], front.id);
    announce(`${nameOf(front)} fills the window. Restore Pair split brings ${nameOf(other)} back.`);
    return true;
  }
  // The app in front: just focus it (its other views may be hidden columns that a plain open would focus instead).
  if (front.appId === appId) { focusView(front.id); return true; }
  if (other.appId !== appId) return false;
  replaceLayout(soloLayout(l, other, front), [], other.id);
  announce(`${nameOf(other)} fills the window.`);
  return true;
}

/** Test hook. */
export function resetPairForTest(): void { pair.value = null; pairTarget.value = null; }
