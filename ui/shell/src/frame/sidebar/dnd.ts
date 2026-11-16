// Sidebar direct manipulation (B2): drag a row before or after another row of the same app and kind, or onto a
// folder to group it; Alt+↑ / Alt+↓ does the same from the keyboard. The move goes to the app as `sidebar.move`
// `{id, groupId?, order?}` (CONTRACT § 3.4), `order` being the row's position in the app's list after the move (the
// browser publishes `order` as that index). While a row is lifted `dragging` holds `sidebar:<key>` so app iframes stop
// taking pointer events (`.shell.is-dragging iframe`). Screen readers hear each move through `sbAnnounce`.
import { signal } from "@preact/signals";
import { BROWSER_TAB_MIME } from "../../state/tabDrop";
import { setTabDrag } from "../../state/tabDrag";
import { announce, politeText } from "../../state/announce";
import { columnSlots, columns } from "../../state/layout";
import { viewForSlot } from "../../state/launcherArrange";
import { appById, closeView, dragging, finishTabDrag, focusView, insertItem, layout, moveItem, openView, popOut, setMode } from "../../state/store";
import { entries } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { sidebarCommand } from "./commands";

export const SIDEBAR_DRAG = "sidebar:";
export type DropPos = "before" | "after" | "into";
export interface MoveArgs { groupId?: string | null; order?: number }

/** The row being dragged, and where it would land. */
export const sbDrag = signal<SbEntry | null>(null);
export const sbDrop = signal<{ key: string; pos: DropPos } | null>(null);
/** Polite status text for the sidebar's live region: the shell announcer's polite text (state/announce.ts), under its old name. */
export const sbAnnounce = politeText;

const groupOf = (e: SbEntry) => e.group?.id ?? null;

/**
 * Where `src` goes when dropped `pos` of `target`; null when the drop makes no sense (another app, another kind,
 * itself, or no change). `idx` gives positions in the visible list for apps that publish no `order`.
 */
export function planMove(src: SbEntry, target: SbEntry, pos: Exclude<DropPos, "into">, idx?: { src: number; target: number }): MoveArgs | null {
  if (src.appId !== target.appId || keyOf(src) === keyOf(target) || src.kind !== target.kind || src.redacted || target.redacted) return null;
  const s = src.order ?? idx?.src, t = target.order ?? idx?.target;
  if (s === undefined || t === undefined) return null;
  const order = Math.max(0, pos === "before" ? (s < t ? t - 1 : t) : (s < t ? t : t + 1));
  const out: MoveArgs = { order };
  if (groupOf(src) !== groupOf(target)) out.groupId = groupOf(target);
  else if (order === s) return null;
  return out;
}

/** Dropping `src` onto a folder (`groupId`) of `appId`; null when it is already there or belongs elsewhere. */
export function planGroupMove(src: SbEntry, appId: string, groupId: string): MoveArgs | null {
  if (src.appId !== appId || src.kind !== "tab" || src.redacted || src.private || groupOf(src) === groupId) return null;
  return { groupId };
}

/** Before or after, from the pointer's height on the row. */
export function dropPos(clientY: number, rect: { top: number; height: number }): Exclude<DropPos, "into"> {
  return clientY < rect.top + rect.height / 2 ? "before" : "after";
}

/** The keyboard move: one step up or down within `list` (the row's siblings, in screen order). */
export function stepMove(list: readonly SbEntry[], src: SbEntry, dir: -1 | 1): { target: SbEntry; pos: "before" | "after"; args: MoveArgs } | null {
  const i = list.findIndex((e) => keyOf(e) === keyOf(src));
  const target = list[i + dir];
  if (i < 0 || !target) return null;
  const pos = dir < 0 ? "before" : "after";
  const args = planMove(src, target, pos, { src: i, target: i + dir });
  return args ? { target, pos, args } : null;
}

// The announcer clears first, so the same words twice are still read out.
const say = (text: string) => announce(text);

async function send(src: SbEntry, args: MoveArgs, text: string) {
  // sidebarCommand toasts its own failures; the live region says what was asked for.
  say(text);
  await sidebarCommand(src, "move", args as Record<string, unknown>);
}

// ---------------------------------------------------------------- pointer (HTML5 drag and drop)

export function startDrag(e: SbEntry, ev: DragEvent) {
  if (e.redacted) { ev.preventDefault(); return; }
  sbDrag.value = e;
  dragging.value = `${SIDEBAR_DRAG}${keyOf(e)}`;
  if (e.kind === "tab" && e.appId === "dev.mini.browser") {
    const tab = { appId: e.appId, tabId: e.id, url: e.url ?? "", title: e.title, sourceInstance: e.ownerInstance ?? "" };
    setTabDrag(tab, clearSidebarDrag);
    try { ev.dataTransfer?.setData(BROWSER_TAB_MIME, JSON.stringify(tab)); } catch { /* native drag data may be unavailable */ }
  }
  try {
    ev.dataTransfer?.setData("text/plain", e.url ?? e.title);
    if (e.url) ev.dataTransfer?.setData("text/uri-list", e.url);
    if (ev.dataTransfer) ev.dataTransfer.effectAllowed = "move";
  } catch { /* some engines refuse data during tests */ }
  watchRowDrag(true);
  say(`Picked up ${e.title}. Drop it on another row, a folder or a slot of the workspace.`);
}

export function endDrag(ev?: DragEvent) {
  finishTabDrag(ev ? { x: ev.clientX, y: ev.clientY, unhandled: ev.dataTransfer?.dropEffect === "none" } : undefined);
  clearSidebarDrag();
}

function clearSidebarDrag() {
  watchRowDrag(false);
  externalPaneDrag.value = null;
  externalPaneHover.value = null;
  sbDrag.value = null;
  sbDrop.value = null;
  if (dragging.value?.startsWith(SIDEBAR_DRAG)) dragging.value = null;
}

/** dragover on a row: show the hairline when the drop is allowed. */
export function overRow(target: SbEntry, ev: DragEvent, el: HTMLElement) {
  const src = sbDrag.value;
  if (!src) return;
  const pos = dropPos(ev.clientY, el.getBoundingClientRect());
  if (!planMove(src, target, pos, indexPair(src, target))) { if (sbDrop.value?.key === keyOf(target)) sbDrop.value = null; return; }
  ev.preventDefault();
  if (ev.dataTransfer) ev.dataTransfer.dropEffect = "move";
  if (sbDrop.value?.key !== keyOf(target) || sbDrop.value.pos !== pos) sbDrop.value = { key: keyOf(target), pos };
}

export function overFolder(appId: string, groupId: string, ev: DragEvent) {
  const src = sbDrag.value;
  if (!src || !planGroupMove(src, appId, groupId)) return;
  ev.preventDefault();
  if (ev.dataTransfer) ev.dataTransfer.dropEffect = "move";
  const key = `folder:${appId}:${groupId}`;
  if (sbDrop.value?.key !== key) sbDrop.value = { key, pos: "into" };
}

export function leave(key: string, ev: DragEvent) {
  const to = ev.relatedTarget as Node | null;
  if (to && (ev.currentTarget as HTMLElement).contains(to)) return;
  if (sbDrop.value?.key === key) sbDrop.value = null;
}

export function dropOnRow(target: SbEntry, ev: DragEvent, el: HTMLElement) {
  const src = sbDrag.value;
  endDrag();
  if (!src) return;
  ev.preventDefault();
  const pos = dropPos(ev.clientY, el.getBoundingClientRect());
  const args = planMove(src, target, pos, indexPair(src, target));
  if (args) void send(src, args, `Moved ${src.title} ${pos === "before" ? "above" : "below"} ${target.title}.`);
}

export function dropOnFolder(appId: string, groupId: string, title: string, ev: DragEvent) {
  const src = sbDrag.value;
  endDrag();
  if (!src) return;
  ev.preventDefault();
  const args = planGroupMove(src, appId, groupId);
  if (args) void send(src, args, `Moved ${src.title} into ${title}.`);
}

/** Positions in the published list, for apps whose rows carry no `order`. */
function indexPair(src: SbEntry, target: SbEntry) {
  const same = entries.value.filter((e) => e.appId === src.appId && e.kind === src.kind);
  return { src: same.findIndex((e) => keyOf(e) === keyOf(src)), target: same.findIndex((e) => keyOf(e) === keyOf(target)) };
}

// ---------------------------------------------------------------- keyboard

/** Alt+↑ / Alt+↓ on a row's button: move it past its neighbour in the same list (`data-sibs`). */
export function keyMove(e: SbEntry, ev: KeyboardEvent): boolean {
  if (!ev.altKey || ev.metaKey || ev.ctrlKey || (ev.key !== "ArrowUp" && ev.key !== "ArrowDown")) return false;
  ev.preventDefault();
  const row = (ev.currentTarget as HTMLElement).closest<HTMLElement>("[data-entry]");
  const scope = row?.closest("nav, .sb-scroll, [data-sb-list]") ?? row?.parentElement;
  const sibs = row?.dataset.sibs;
  const byKey = new Map(entries.value.map((x) => [keyOf(x), x]));
  const list = [...(scope?.querySelectorAll<HTMLElement>(`[data-entry][data-sibs="${CSS.escape(sibs ?? "")}"]`) ?? [])]
    .map((el) => byKey.get(el.dataset.entry ?? "")).filter((x): x is SbEntry => !!x);
  const step = stepMove(list.length ? list : [e], e, ev.key === "ArrowUp" ? -1 : 1);
  if (!step) { say(ev.key === "ArrowUp" ? `${e.title} is already first.` : `${e.title} is already last.`); return true; }
  void send(e, step.args, `Moved ${e.title} ${step.pos === "before" ? "above" : "below"} ${step.target.title}.`);
  return true;
}

// ---------------------------------------------------------------- out of the sidebar, onto the panes
//
// An app icon or a row can be dragged out of the sidebar and dropped on an arrangement slot of the workspace
// (frame/Panes.tsx draws the slots while `externalPaneDrag` is set). App icons use a pointer drag; rows keep their
// HTML5 drag (reordering inside the sidebar) and turn into a pane drag once the pointer leaves the sidebar.

export interface ExternalPaneDrag { appId: string; viewId?: string; params?: unknown; title: string; x: number; y: number; entry?: SbEntry }
/** What is being dragged over the workspace, and where the pointer is. */
export const externalPaneDrag = signal<ExternalPaneDrag | null>(null);
/** The slot key under the pointer: `stage`, `slot:<i>`, `insert:<i>`, `swap:<i>`, `dock` or `tear`. */
export const externalPaneHover = signal<string | null>(null);
/** The pane a drop just placed (it plays the attach animation once). */
export const lastAttached = signal<string | null>(null);
/** A pointer must travel this far before a press on an app icon becomes a drag. */
export const PANE_DRAG_THRESHOLD = 7;
const PANE_KEY = /^(?:(?:slot|insert|swap):\d{1,2}|stage|dock|tear)$/;
const APP_DRAG = `${SIDEBAR_DRAG}app:`;

const sidebarRight = () => document.querySelector(".sidebar:not(.sheet)")?.getBoundingClientRect().right ?? 0;
const outsideWindow = (x: number, y: number) => x <= 0 || y <= 0 || x >= window.innerWidth - 1 || y >= window.innerHeight - 1;
function slotUnder(x: number, y: number): string | null {
  const hit = document.elementsFromPoint?.(x, y).find((n) => PANE_KEY.test((n as HTMLElement).dataset?.drop ?? "")) as HTMLElement | undefined;
  return hit?.dataset.drop ?? (outsideWindow(x, y) ? "tear" : null);
}

/** What a slot key means, in words (the ghost's hint and the announcement). */
export function paneDropHint(key: string | null, cols: readonly string[] = []): string {
  if (!key) return "Drag onto the workspace";
  const [kind, n] = key.split(":");
  const i = Number(n);
  if (kind === "stage") return "Open in Stage";
  if (kind === "slot") return `Place in Slot ${i + 1}`;
  if (kind === "insert") return i === 0 ? "Drop into Left Split" : i >= cols.length ? "Drop into Right Split" : "Drop Between";
  if (kind === "swap") return `Replace ${cols[i] ?? `Column ${i + 1}`}`;
  if (kind === "dock") return "Bottom Dock";
  return "Open in New Window";
}

/** Put the dragged app or row into the slot `key`. Returns the new pane's id when one was placed in this window. */
export function placeExternal(d: ExternalPaneDrag, key: string): string | null {
  if (!PANE_KEY.test(key)) return null;
  const app = appById.value.get(d.appId);
  if (!app?.enabled) return null;
  const [kind, n] = key.split(":");
  const index = Number(n);
  const base = { appId: d.appId, viewId: d.viewId, params: d.params };
  if (kind === "tear") {
    const viewId = d.viewId ?? app.manifest.views[0]?.id;
    if (viewId) popOut({ appId: d.appId, viewId, params: d.params }, { keep: true });
    return null;
  }
  let id: string | null;
  if (kind === "dock") id = openView({ ...base, viewId: d.viewId ?? viewForSlot(app, "dock"), slot: "dock" });
  else {
    const l = layout.value;
    const cols = columns(l);
    const slots = columnSlots(l, l.mode);
    const newInstance = cols.some((c) => c.appId === d.appId);
    const room = cols.length < l.mode;
    if (kind === "swap") {
      const victim = slots[index];
      if (!victim) return null;
      if (!room) { focusView(victim.id); id = openView({ ...base, slot: "pane", placement: "replace", newInstance }); }
      else {
        // With an empty slot left, an open would fill that slot: close the replaced column, keep the split, place in `index`.
        const mode = l.mode;
        id = openView({ ...base, slot: "pane", placement: "replace", newInstance });
        if (id && id !== victim.id) { closeView(victim.id); if (layout.value.mode !== mode) setMode(mode); moveItem(id, { slot: "pane", index }); }
      }
    } else if (kind === "slot") {
      id = openView({ ...base, slot: "pane", placement: room ? "replace" : "beside", column: index, newInstance });
      if (id && columnSlots(layout.value, layout.value.mode)[index]?.id !== id) moveItem(id, { slot: "pane", index });
    } else {
      id = openView({ ...base, slot: "pane", placement: room ? "replace" : "beside", newInstance });
      if (id && kind !== "stage") insertItem(id, index);
    }
    // A row shows itself in the pane it was dropped into, when that pane is the app's only one.
    if (id && d.entry && !newInstance) void sidebarCommand(d.entry, "activate");
  }
  if (id) {
    const placed = id;
    lastAttached.value = placed;
    // Reduced motion plays no animation, so nothing would clear the mark.
    setTimeout(() => { if (lastAttached.value === placed) lastAttached.value = null; }, 700);
    say(`${d.title}: ${paneDropHint(key, columnSlots(layout.value, layout.value.mode).map((c, k) => c ? appById.value.get(c.appId)?.manifest.name ?? c.appId : `Column ${k + 1}`)).toLowerCase()}.`);
  }
  return id;
}

function clearPaneDrag() {
  externalPaneDrag.value = null;
  externalPaneHover.value = null;
  if (dragging.value?.startsWith(APP_DRAG)) dragging.value = null;
}

/**
 * A press on an app icon: once the pointer has moved `PANE_DRAG_THRESHOLD` px and left the sidebar it is a pane drag;
 * releasing on a slot places the app there. A plain click is left alone (the button's own `onClick` opens the app).
 */
export function beginPaneDrag(e: PointerEvent, src: { appId: string; viewId?: string; params?: unknown; title: string }) {
  if (e.button !== 0) return;
  const sx = e.clientX, sy = e.clientY;
  let moved = false;
  const move = (ev: PointerEvent) => {
    if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < PANE_DRAG_THRESHOLD) return;
    moved = true;
    // Still inside the sidebar: nothing to show yet.
    if (ev.clientX <= sidebarRight() - 12) { if (externalPaneDrag.value) clearPaneDrag(); return; }
    if (!externalPaneDrag.value) { dragging.value = `${APP_DRAG}${src.appId}`; say(`Picked up ${src.title}. Drop it on a slot of the workspace.`); }
    externalPaneDrag.value = { ...src, x: ev.clientX, y: ev.clientY };
    externalPaneHover.value = slotUnder(ev.clientX, ev.clientY);
  };
  const finish = (drop: boolean) => {
    window.removeEventListener("pointermove", move, true);
    window.removeEventListener("pointerup", up, true);
    window.removeEventListener("pointercancel", cancel, true);
    window.removeEventListener("keydown", key, true);
    const d = externalPaneDrag.value, k = externalPaneHover.value;
    clearPaneDrag();
    if (!moved) return;
    // The click that follows a drag must not also open the app.
    const eat = (ev: Event) => { ev.stopPropagation(); ev.preventDefault(); };
    window.addEventListener("click", eat, { capture: true, once: true });
    setTimeout(() => window.removeEventListener("click", eat, true), 0);
    if (drop && d && k) placeExternal(d, k);
  };
  const up = () => finish(true);
  const cancel = () => finish(false);
  const key = (ev: KeyboardEvent) => { if (ev.key === "Escape") { ev.stopPropagation(); finish(false); } };
  window.addEventListener("pointermove", move, true);
  window.addEventListener("pointerup", up, true);
  window.addEventListener("pointercancel", cancel, true);
  window.addEventListener("keydown", key, true);
}

// A row's HTML5 drag, once it is over the workspace.
function rowOver(ev: DragEvent) {
  const src = sbDrag.value;
  if (!src) return;
  if (ev.clientX <= sidebarRight() - 8) { if (externalPaneDrag.value) { externalPaneDrag.value = null; externalPaneHover.value = null; } return; }
  ev.preventDefault();
  if (ev.dataTransfer) ev.dataTransfer.dropEffect = "move";
  externalPaneDrag.value = { appId: src.appId, title: src.title, x: ev.clientX, y: ev.clientY, entry: src };
  externalPaneHover.value = slotUnder(ev.clientX, ev.clientY);
}
function rowDrop(ev: DragEvent) {
  const d = externalPaneDrag.value, k = externalPaneHover.value;
  if (!d) return;
  ev.preventDefault();
  endDrag();
  if (k) placeExternal(d, k);
}
function watchRowDrag(on: boolean) {
  const f = on ? "addEventListener" : "removeEventListener";
  document[f]("dragover", rowOver as EventListener);
  document[f]("drop", rowDrop as EventListener);
}
