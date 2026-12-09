// Sidebar direct manipulation (B2): drag a row before or after another row of the same app and kind, or onto a
// folder to group it; Alt+↑ / Alt+↓ does the same from the keyboard. The move goes to the app as `sidebar.move`
// `{id, groupId?, order?}` (CONTRACT § 3.4), `order` being the row's position in the app's list after the move (the
// browser publishes `order` as that index). While a row is lifted `dragging` holds `sidebar:<key>` so app iframes stop
// taking pointer events (`.shell.is-dragging iframe`). Screen readers hear each move through `sbAnnounce`.
import { signal } from "@preact/signals";
import type { BrowserTabDrag } from "@mini/types";
import { BROWSER_TAB_MIME, tabAdoptParams } from "../../state/tabDrop";
import { setTabDrag, tabDrag } from "../../state/tabDrag";
import { announce, politeText } from "../../state/announce";
import { columnSlots, columns } from "../../state/layout";
import { viewForSlot } from "../../state/launcherArrange";
import { appById, closeView, dragging, finishTabDrag, focused, focusView, insertItem, layout, moveItem, newItemId, openView, popOut, setMode } from "../../state/store";
import { AGENT_APP, BROWSER_APP } from "../../state/labs";
import { labPair } from "../../state/labSignals";
import { canPair, pairApps, pairTarget, pairViews, paneItemFor } from "../../state/pair";
import type { ViewItem } from "../../state/layout";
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
  pairTarget.value = null;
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
  const rect = el.getBoundingClientRect();
  // Pair lab: the middle third of another tab's row splits the two tabs; its edges still reorder.
  if (tabPairable(src, target) && midRow(ev.clientY, rect)) {
    ev.preventDefault();
    if (ev.dataTransfer) ev.dataTransfer.dropEffect = "move";
    if (sbDrop.value?.key !== keyOf(target) || sbDrop.value.pos !== "into") { sbDrop.value = { key: keyOf(target), pos: "into" }; say(`Split with ${target.title}`); }
    return;
  }
  const pos = dropPos(ev.clientY, rect);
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
  const rect = el.getBoundingClientRect();
  if (tabPairable(src, target) && midRow(ev.clientY, rect)) { pairTabs(src, target); return; }
  const pos = dropPos(ev.clientY, rect);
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
    // Still inside the sidebar: nothing to show yet, unless the Pair lab finds another app's icon under the pointer.
    if (ev.clientX <= sidebarRight() - 12) { if (externalPaneDrag.value) clearPaneDrag(); hoverPair(src.appId, ev.clientX, ev.clientY); return; }
    if (pairTarget.value) pairTarget.value = null;
    if (!externalPaneDrag.value) { dragging.value = `${APP_DRAG}${src.appId}`; say(`Picked up ${src.title}. Drop it on a slot of the workspace.`); }
    externalPaneDrag.value = { ...src, x: ev.clientX, y: ev.clientY };
    externalPaneHover.value = slotUnder(ev.clientX, ev.clientY);
  };
  const finish = (drop: boolean) => {
    window.removeEventListener("pointermove", move, true);
    window.removeEventListener("pointerup", up, true);
    window.removeEventListener("pointercancel", cancel, true);
    window.removeEventListener("keydown", key, true);
    const d = externalPaneDrag.value, k = externalPaneHover.value, pairWith = pairTarget.value;
    clearPaneDrag();
    pairTarget.value = null;
    if (!moved) return;
    // The click that follows a drag must not also open the app.
    const eat = (ev: Event) => { ev.stopPropagation(); ev.preventDefault(); };
    window.addEventListener("click", eat, { capture: true, once: true });
    setTimeout(() => window.removeEventListener("click", eat, true), 0);
    if (drop && d && k) placeExternal(d, k);
    else if (drop && pairWith && labPair.value) pairApps(src.appId, pairWith);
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

// ---------------------------------------------------------------- Pair (lab `labs.pair`, state/pair.ts)
//
// Inside the sidebar a dragged app icon held over another app's icon pairs the two; a tab row dropped on the middle of
// another tab row splits the two tabs into two Browser panes; a tab dropped on the Agent's icon opens the Agent beside
// the Browser pane showing it, with the page attached as context (never sent). With the lab off none of this answers.

/** The app button under the pointer (`data-app-id`, set by useAppButton). */
function appButtonUnder(x: number, y: number): string | null {
  for (const n of document.elementsFromPoint?.(x, y) ?? []) {
    const b = (n as Element).closest?.<HTMLElement>("[data-app-id]");
    if (b?.dataset.appId) return b.dataset.appId;
  }
  return null;
}

function hoverPair(self: string, x: number, y: number) {
  if (!labPair.value) return;
  const id = appButtonUnder(x, y);
  const next = id && id !== self && canPair(id) && canPair(self) ? id : null;
  if (next === pairTarget.value) return;
  pairTarget.value = next;
  if (next) say(`Split with ${appById.value.get(next)?.manifest.name ?? next}`);
}

const isBrowserTab = (e: SbEntry) => e.kind === "tab" && e.appId === BROWSER_APP && !e.redacted;
const tabPairable = (src: SbEntry, target: SbEntry) => labPair.value && isBrowserTab(src) && isBrowserTab(target) && keyOf(src) !== keyOf(target);
const midRow = (y: number, r: { top: number; height: number }) => r.height > 0 && y >= r.top + r.height / 3 && y <= r.top + (2 * r.height) / 3;
export const tabOf = (e: SbEntry): BrowserTabDrag => ({ appId: BROWSER_APP, tabId: e.id, url: e.url ?? "", title: e.title, sourceInstance: e.ownerInstance ?? "" });
const browserPane = (instance: string | undefined): ViewItem | undefined => layout.value.items.find((i) => i.id === instance && i.appId === BROWSER_APP);
/** A new Browser view that takes `tab` over from its instance (the Panes tab drop's params, state/tabDrop.ts). */
const adoptingBrowser = (tab: BrowserTabDrag): ViewItem => ({ id: newItemId(), appId: BROWSER_APP, viewId: "main", slot: "pane", params: tabAdoptParams(tab) });

/** Tab onto tab: `src` on the left, `target` on the right, each in a Browser pane. */
export function pairTabs(src: SbEntry, target: SbEntry): boolean {
  if (!canPair(BROWSER_APP)) return false;
  const right = browserPane(target.ownerInstance) ?? paneItemFor(BROWSER_APP);
  if (!right || !findIn(right.id)) { say(`${target.title} is not in a Browser pane here.`); return false; }
  const own = browserPane(src.ownerInstance);
  // Two tabs of one Browser view: the dragged one moves to a new view; tabs already in two views keep their views.
  const left = own && own.id !== right.id ? own : adoptingBrowser(tabOf(src));
  pairViews(left, right);
  void sidebarCommand(target, "activate");
  if (left === own) void sidebarCommand(src, "activate");
  say(`${src.title} and ${target.title} side by side.`);
  return true;
}
const findIn = (id: string) => layout.value.items.some((i) => i.id === id);

/** The tab the focused Browser pane shows, when it is not `e` (a tab row's menu offers to split `e` with it). */
export function frontTab(e: SbEntry): SbEntry | null {
  const f = focused.value;
  if (!f || f.appId !== BROWSER_APP || !isBrowserTab(e)) return null;
  const t = entries.value.find((x) => isBrowserTab(x) && x.ownerInstance === f.id && x.state?.active);
  return t && keyOf(t) !== keyOf(e) ? t : null;
}

/** A tab held over an app button: only the Agent's takes it. */
/** The sidebar row of a dragged tab (a row's own drag, else the row the Browser published for it). */
const rowOfTab = (tab: BrowserTabDrag): SbEntry | null => sbDrag.value ?? entries.value.find((e) => e.appId === tab.appId && e.kind === "tab" && e.id === tab.tabId) ?? null;

export function overAppButton(appId: string, ev: DragEvent) {
  const tab = tabDrag.value;
  // A private tab is never handed to the Agent (as Kin never links to or from one).
  if (!labPair.value || appId !== AGENT_APP || !tab || !canPair(AGENT_APP) || rowOfTab(tab)?.private) return;
  ev.preventDefault();
  if (ev.dataTransfer) ev.dataTransfer.dropEffect = "move";
  if (pairTarget.value !== appId) { pairTarget.value = appId; say(`Ask the Agent about ${tab.title}`); }
}

export function leaveAppButton(appId: string, ev: DragEvent) {
  const to = ev.relatedTarget as Node | null;
  if (to && (ev.currentTarget as HTMLElement).contains(to)) return;
  if (pairTarget.value === appId) pairTarget.value = null;
}

export function dropOnAppButton(appId: string, ev: DragEvent) {
  const tab = tabDrag.value;
  if (!labPair.value || appId !== AGENT_APP || !tab) return;
  const entry = rowOfTab(tab);
  if (entry?.private) return;
  ev.preventDefault();
  ev.stopPropagation();
  endDrag();
  pairTabWithAgent(tab, entry);
}

/**
 * Tab onto the Agent: the Agent beside the Browser pane showing `tab`, handed the page as a context chip in its launch
 * format (apps/agent/src/core/launch.ts). No prompt and no `send`: nothing runs until the person asks. A new Agent opens its
 * `panel` view, the compact chat made for beside a page, which is also the view Talk and point's marked words go to.
 */
export function pairTabWithAgent(tab: BrowserTabDrag, entry: SbEntry | null): boolean {
  const params = { page: { url: tab.url, title: tab.title }, source: "pair" };
  const agent = paneItemFor(AGENT_APP, params, "panel");
  if (!agent || !canPair(BROWSER_APP)) { say("The Agent cannot be opened beside this tab."); return false; }
  const own = browserPane(tab.sourceInstance);
  const left = own ?? adoptingBrowser(tab);
  pairViews(left, agent, { focus: agent.id, deliver: findIn(agent.id) ? agent.id : undefined });
  if (own && entry) void sidebarCommand(entry, "activate");
  say(`The Agent is beside ${tab.title}, with the page attached.`);
  return true;
}
