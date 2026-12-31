// Sidebar direct manipulation (B2): drag a row before or after another row of the same app and kind, or onto a
// folder to group it; from the keyboard Alt+↑ / Alt+↓ moves a row one step at once, and Space lifts it to be carried
// with the arrows and dropped (Space or Enter) or put back (Escape), flow TAB-31. The move goes to the app as `sidebar.move`
// `{id, groupId?, order?}` (CONTRACT § 3.4), `order` being the row's position in the app's list after the move (the
// browser publishes `order` as that index). While a row is lifted `dragging` holds `sidebar:<key>` so app iframes stop
// taking pointer events (`.shell.is-dragging iframe`). Screen readers hear each move through `sbAnnounce`.
import { computed, signal } from "@preact/signals";
import type { BrowserTabDrag } from "@mini/types";
import { BROWSER_TAB_MIME, tabAdoptParams, tabDropRequest } from "../../state/tabDrop";
import { setTabDrag, tabDrag } from "../../state/tabDrag";
import { announce, politeText } from "../../state/announce";
import { columnSlots, columns, dockOf } from "../../state/layout";
import { viewForSlot } from "../../state/launcherArrange";
import { appById, closeView, dragging, finishTabDrag, focused, focusView, insertItem, layout, moveItem, newItemId, openView, popOut, setMode } from "../../state/store";
import { STAGE_MARKS, leaveMarks } from "../paneLeave";
import { AGENT_APP, BROWSER_APP } from "../../state/labs";
import { labPair } from "../../state/labSignals";
import { canPair, pairApps, pairTarget, pairViews, paneItemFor } from "../../state/pair";
import type { ViewItem } from "../../state/layout";
import { entries } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { toolbarStates } from "../../state/toolbar";
import { carriedBy, handOver, pageTakers, pointInView, takesCarried, TAKE_WORDS } from "../../state/pageTakers";
import { clearPicked, dropPicksOutside, pickedRows } from "../../state/makeStack";
import { keepable, keepOnHome } from "../../state/homeKeptStore";
import { sidebarCommand } from "./commands";
import { pickedWith } from "./pickedActs";
import { runRowAction } from "./placeUndo";
import { askAgentAbout, askSource } from "./tabActions";

export const SIDEBAR_DRAG = "sidebar:";
export type DropPos = "before" | "after" | "into";
export interface MoveArgs { groupId?: string | null; order?: number }

/** The row being dragged, and where it would land. */
export const sbDrag = signal<SbEntry | null>(null);
/** Every row the drag carries, in the sidebar's order: the picked tabs when the dragged row is one of them, else that row. */
export const sbDragAll = signal<readonly SbEntry[]>([]);
export const sbDrop = signal<{ key: string; pos: DropPos } | null>(null);
/** Polite status text for the sidebar's live region: the shell announcer's polite text (state/announce.ts), under its old name. */
export const sbAnnounce = politeText;

const groupOf = (e: SbEntry) => e.group?.id ?? null;

/**
 * Where `src` goes when dropped `pos` of `target`; null when the drop makes no sense (another app, another kind,
 * itself, or no change). `idx` gives positions in the visible list for apps that publish no `order`. The row takes the group
 * it is dropped among, unless `keepGroup` says this is only a change of place.
 */
export function planMove(src: SbEntry, target: SbEntry, pos: Exclude<DropPos, "into">, idx?: { src: number; target: number }, keepGroup = false): MoveArgs | null {
  if (src.appId !== target.appId || keyOf(src) === keyOf(target) || src.kind !== target.kind || src.redacted || target.redacted) return null;
  const s = src.order ?? idx?.src, t = target.order ?? idx?.target;
  if (s === undefined || t === undefined) return null;
  const order = Math.max(0, pos === "before" ? (s < t ? t - 1 : t) : (s < t ? t : t + 1));
  const out: MoveArgs = { order };
  if (!keepGroup && groupOf(src) !== groupOf(target)) out.groupId = groupOf(target);
  else if (order === s) return null;
  return out;
}

/**
 * The lists (`data-sibs`) that draw their rows with no group headings: Thread's Tabs view and its folds, the Browser layout's
 * "Earlier today", Day, a room, and a project. A drop there changes the place only. Where a group's rows sit under its heading, a drop
 * among them joins the group and a drop outside leaves it, as the person can see.
 */
const FLAT_LISTS = /^(?:thread:(?:tabs|earlier|hour)$|earlier$|later$|day$|rooms?:|project:)/;
const keepsGroup = (el: HTMLElement) => FLAT_LISTS.test(el.dataset.sibs ?? "");

/** The words for a move that also changed the group (", into Trip"), or none. */
export function groupWords(src: SbEntry, target: SbEntry, args: MoveArgs): string {
  if (args.groupId === undefined) return "";
  return args.groupId === null ? `, out of ${src.group?.title || "its group"}` : `, into ${target.group?.title || "its group"}`;
}

/** Dropping `src` onto a folder (`groupId`) of `appId`; null when it is already there or belongs elsewhere. */
export function planGroupMove(src: SbEntry, appId: string, groupId: string): MoveArgs | null {
  if (src.appId !== appId || src.kind !== "tab" || src.redacted || src.private || groupOf(src) === groupId) return null;
  return { groupId };
}

/** One step of a drop: pin or unpin first when the rows go among the pinned tabs or come out of them, then the move. */
export interface DropStep { src: SbEntry; pin?: "pin" | "unpin"; args?: MoveArgs }

/** Can this row become a pinned tab: only when its app offers to pin it. */
const canPin = (e: SbEntry) => e.kind === "tab" && !e.redacted && !e.pinned && !!e.actions?.some((a) => a.id === "pin");
const isPin = (e: SbEntry) => e.kind === "tab" && !!e.pinned;

/**
 * Where rows go when dropped together `pos` of `target`: in order, so they land side by side. Each position counts the steps
 * before it. Rows that are already in place are left out; empty when the drop changes nothing, lands on one of the rows
 * themselves, or would pin a row its app does not pin. An app keeps its pinned tabs ahead of the others, so a tab just pinned
 * is the last of the pins and one just unpinned the first of the rest.
 */
export function planDrop(srcs: readonly SbEntry[], target: SbEntry, pos: Exclude<DropPos, "into">, list: readonly SbEntry[], keepGroup = false): DropStep[] {
  if (srcs.some((e) => keyOf(e) === keyOf(target) || (isPin(target) && !isPin(e) && !canPin(e)))) return [];
  const same = list.filter((e) => e.appId === target.appId && e.kind === target.kind);
  const at = new Map(same.map((e, i) => [keyOf(e), e.order ?? i]));
  const put = (e: SbEntry, to: number) => {
    const from = at.get(keyOf(e));
    if (from === undefined) return;
    for (const [k, v] of at) if (from < v && v <= to) at.set(k, v - 1); else if (to <= v && v < from) at.set(k, v + 1);
    at.set(keyOf(e), to);
  };
  const now = (e: SbEntry): SbEntry => ({ ...e, order: at.get(keyOf(e)) ?? e.order });
  let pins = same.filter(isPin).length;
  const out: DropStep[] = [];
  let beside = target, side = pos;
  for (const src of srcs) {
    if (src.appId !== target.appId || src.kind !== target.kind) continue;
    const pin = isPin(target) === isPin(src) ? undefined : isPin(target) ? "pin" : "unpin";
    if (pin === "pin") put(src, pins++);
    else if (pin === "unpin") put(src, --pins);
    // Beside the row before it, but always into the group of the row they were dropped on.
    const args = planMove(pin ? { ...now(src), group: undefined } : now(src), { ...now(beside), group: target.group }, side, undefined, keepGroup);
    if (args?.order !== undefined) put(src, args.order);
    if (pin || args) out.push({ src, ...(pin ? { pin } : {}), ...(args ? { args } : {}) });
    beside = src; side = "after";
  }
  return out;
}

/** Before or after, from the pointer's height on the row. */
export function dropPos(clientY: number, rect: { top: number; height: number }): Exclude<DropPos, "into"> {
  return clientY < rect.top + rect.height / 2 ? "before" : "after";
}

/** The keyboard move: one step up or down within `list` (the row's siblings, in screen order). It never changes the group. */
export function stepMove(list: readonly SbEntry[], src: SbEntry, dir: -1 | 1): { target: SbEntry; pos: "before" | "after"; args: MoveArgs } | null {
  const i = list.findIndex((e) => keyOf(e) === keyOf(src));
  const target = list[i + dir];
  if (i < 0 || !target) return null;
  const pos = dir < 0 ? "before" : "after";
  const args = planMove(src, target, pos, { src: i, target: i + dir }, true);
  return args ? { target, pos, args } : null;
}

// The announcer clears first, so the same words twice are still read out.
const say = (text: string) => announce(text);

/** The words for what a drag carries: the row's title, or "3 tabs". */
const carried = (rows: readonly SbEntry[]) => (rows.length > 1 ? `${rows.length} tabs` : rows[0]?.title ?? "");

/** The steps of one drop, one after another, said once. Pinning and unpinning go the way the row's own menu does. */
async function sendAll(steps: readonly DropStep[], text: string) {
  if (!steps.length) return;
  say(text);
  clearPicked();
  for (const { src, pin, args } of steps) {
    if (pin) await runRowAction(src, pin);
    if (args) await sidebarCommand(src, "move", args as Record<string, unknown>);
  }
}

async function send(src: SbEntry, args: MoveArgs, text: string) {
  // sidebarCommand toasts its own failures; the live region says what was asked for.
  say(text);
  await sidebarCommand(src, "move", args as Record<string, unknown>);
}

// ---------------------------------------------------------------- pointer (HTML5 drag and drop)

export function startDrag(e: SbEntry, ev: DragEvent) {
  if (e.redacted) { ev.preventDefault(); return; }
  cancelKeyLift(true);
  dropPicksOutside(e);
  const all = pickedWith(e, entries.peek(), pickedRows.peek()) ?? [e];
  sbDrag.value = e;
  sbDragAll.value = all;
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
  say(`Picked up ${carried(all)}. Drop ${all.length > 1 ? "them" : "it"} on another row, a folder or a slot of the workspace.`);
}

export function endDrag(ev?: DragEvent) {
  finishTabDrag(ev ? { x: ev.clientX, y: ev.clientY, unhandled: ev.dataTransfer?.dropEffect === "none" } : undefined);
  clearSidebarDrag();
}

/** The slots over the workspace and the words beside the pointer go with the drag, with a fade (paneLeave.ts). */
const leaveSlots = () => { if (externalPaneDrag.value) leaveMarks(document.querySelector(".panes"), STAGE_MARKS); };

function clearSidebarDrag() {
  watchRowDrag(false);
  leaveSlots();
  pairTarget.value = null;
  externalPaneDrag.value = null;
  externalPaneHover.value = null;
  sbDrag.value = null;
  sbDragAll.value = [];
  sbDrop.value = null;
  if (dragging.value?.startsWith(SIDEBAR_DRAG)) dragging.value = null;
}

/** What dropping the drag `pos` of `target` (drawn as `el`) would send. */
const movesOnto = (target: SbEntry, pos: Exclude<DropPos, "into">, el: HTMLElement) => planDrop(sbDragAll.value, target, pos, entries.value, keepsGroup(el));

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
  if (!movesOnto(target, pos, el).length) { if (sbDrop.value?.key === keyOf(target)) sbDrop.value = null; return; }
  ev.preventDefault();
  if (ev.dataTransfer) ev.dataTransfer.dropEffect = "move";
  if (sbDrop.value?.key !== keyOf(target) || sbDrop.value.pos !== pos) sbDrop.value = { key: keyOf(target), pos };
}

export function overFolder(appId: string, groupId: string, ev: DragEvent) {
  if (!sbDragAll.value.some((e) => planGroupMove(e, appId, groupId))) return;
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
  const src = sbDrag.value, rows = sbDragAll.value;
  const pos = dropPos(ev.clientY, el.getBoundingClientRect());
  const moves = src ? movesOnto(target, pos, el) : [];
  endDrag();
  if (!src) return;
  ev.preventDefault();
  if (tabPairable(src, target) && midRow(ev.clientY, el.getBoundingClientRect())) { pairTabs(src, target); return; }
  const first = moves[0];
  const out = moves.some((m) => m.pin === "unpin") ? ", out of the pinned tabs" : "";
  if (first) void sendAll(moves, `Moved ${carried(rows)} ${pos === "before" ? "above" : "below"} ${target.title}${out}${groupWords(first.src, target, first.args ?? {})}.`);
}

export function dropOnFolder(appId: string, groupId: string, title: string, ev: DragEvent) {
  const rows = sbDragAll.value;
  endDrag();
  if (!rows.length) return;
  ev.preventDefault();
  const moves = rows.flatMap((src) => { const args = planGroupMove(src, appId, groupId); return args ? [{ src, args, ...(isPin(src) ? { pin: "unpin" as const } : {}) }] : []; });
  void sendAll(moves, `Moved ${carried(moves.map((m) => m.src))} into ${title}.`);
}

// ---------------------------------------------------------------- pinned tabs
//
// A pinned tab is a tile in the strip above the list (Arc.tsx `PinButton`). It drags as a row does: along the strip to change
// its place, onto a row or a folder to unpin it there, onto a pane. A row dropped on a tile is pinned beside it, and dropped
// anywhere else on the strip it is pinned last; with nothing pinned yet a place for it shows while it is dragged (PinFirst.tsx). From the keyboard Alt with an arrow moves a tile one step.

/** The strip itself as a drop target (`sbDrop.key`). */
export const PIN_STRIP = "pins";

/** Before or after, from the pointer's place across the tile. */
const sideOf = (clientX: number, r: { left: number; width: number }): "before" | "after" => (clientX < r.left + r.width / 2 ? "before" : "after");

export function overPin(target: SbEntry, ev: DragEvent, el: HTMLElement) {
  const pos = sideOf(ev.clientX, el.getBoundingClientRect());
  if (!isPin(target) || !planDrop(sbDragAll.value, target, pos, entries.value).length) { if (sbDrop.value?.key === keyOf(target)) sbDrop.value = null; return; }
  ev.preventDefault();
  ev.stopPropagation(); // the tile takes it, not the strip under it
  if (ev.dataTransfer) ev.dataTransfer.dropEffect = "move";
  if (sbDrop.value?.key !== keyOf(target) || sbDrop.value.pos !== pos) sbDrop.value = { key: keyOf(target), pos };
}

export function dropOnPin(target: SbEntry, ev: DragEvent, el: HTMLElement) {
  const rows = sbDragAll.value;
  const pos = sideOf(ev.clientX, el.getBoundingClientRect());
  const steps = isPin(target) ? planDrop(rows, target, pos, entries.value) : [];
  if (!steps.length) return;
  ev.preventDefault();
  ev.stopPropagation();
  endDrag();
  void sendAll(steps, `${steps.some((s) => s.pin) ? "Pinned" : "Moved"} ${carried(rows)} ${pos} ${target.title}.`);
}

/** Is a tab being dragged that could be pinned? With nothing pinned there is no strip to drop it on, so the sidebar shows a place for it. */
export const pinnableDrag = computed(() => sbDragAll.value.some(canPin));

export function overPinStrip(ev: DragEvent) {
  if (!sbDragAll.value.some(canPin)) return;
  ev.preventDefault();
  if (ev.dataTransfer) ev.dataTransfer.dropEffect = "move";
  if (sbDrop.value?.key !== PIN_STRIP) sbDrop.value = { key: PIN_STRIP, pos: "into" };
}

export function dropOnPinStrip(ev: DragEvent) {
  const rows = sbDragAll.value.filter(canPin);
  if (!rows.length) return;
  ev.preventDefault();
  endDrag();
  void sendAll(rows.map((src) => ({ src, pin: "pin" as const })), `Pinned ${carried(rows)}.`);
}

/** Alt with an arrow on a pinned tab's tile: one step along the strip. Returns true when it took the key. */
export function pinKeyMove(e: SbEntry, ev: KeyboardEvent): boolean {
  const dir = ev.key === "ArrowLeft" || ev.key === "ArrowUp" ? -1 : ev.key === "ArrowRight" || ev.key === "ArrowDown" ? 1 : 0;
  if (!dir || !ev.altKey || ev.metaKey || ev.ctrlKey || ev.shiftKey || !isPin(e)) return false;
  ev.preventDefault();
  const pins = entries.value.filter((x) => x.appId === e.appId && isPin(x)).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const target = pins[pins.findIndex((x) => keyOf(x) === keyOf(e)) + dir];
  const pos = dir < 0 ? "before" : "after";
  const steps = target ? planDrop([e], target, pos, entries.value) : [];
  if (!target || !steps.length) { say(dir < 0 ? `${e.title} is already first.` : `${e.title} is already last.`); return true; }
  keepFocusOn(keyOf(e));
  void sendAll(steps, `Moved ${e.title} ${pos} ${target.title}.`);
  return true;
}

// ---------------------------------------------------------------- keyboard
//
// Two ways (flow TAB-31). Alt+↑ / Alt+↓ is the quick move: one step past the neighbour, sent at once. Space lifts the row
// instead: ↑ / ↓ (Home / End) move a placeholder (the drop hairline) within the row's list, each step said politely;
// Space or Enter drops it and only then sends one `sidebar.move`; Escape puts it back and sends nothing. Nothing reaches the
// app while the row is lifted, and focus stays on the row throughout (and is given back if the app's reorder drops it).

/** The row's siblings (same `data-sibs` list), in screen order. */
function siblingsOf(e: SbEntry, el: HTMLElement | null): SbEntry[] {
  const row = el?.closest<HTMLElement>("[data-entry]");
  const scope = row?.closest("nav, .sb-scroll, [data-sb-list]") ?? row?.parentElement;
  const sibs = row?.dataset.sibs;
  const byKey = new Map(entries.value.map((x) => [keyOf(x), x]));
  const list = [...(scope?.querySelectorAll<HTMLElement>(`[data-entry][data-sibs="${CSS.escape(sibs ?? "")}"]`) ?? [])]
    .map((x) => byKey.get(x.dataset.entry ?? "")).filter((x): x is SbEntry => !!x);
  return list.length ? list : [e];
}

/** Alt+↑ / Alt+↓ on a row's button: move it past its neighbour in the same list (`data-sibs`). */
export function keyMove(e: SbEntry, ev: KeyboardEvent): boolean {
  if (!ev.altKey || ev.metaKey || ev.ctrlKey || (ev.key !== "ArrowUp" && ev.key !== "ArrowDown")) return false;
  ev.preventDefault();
  const step = stepMove(siblingsOf(e, ev.currentTarget as HTMLElement), e, ev.key === "ArrowUp" ? -1 : 1);
  if (!step) { say(ev.key === "ArrowUp" ? `${e.title} is already first.` : `${e.title} is already last.`); return true; }
  keepFocusOn(keyOf(e));
  void send(e, step.args, `Moved ${e.title} ${step.pos === "before" ? "above" : "below"} ${step.target.title}.`);
  return true;
}

/** A row lifted from the keyboard: its list when it was lifted (keys, screen order), where it started and where it would land. */
export interface KeyLift { key: string; title: string; list: readonly string[]; from: number; at: number }
export const sbKeyLift = signal<KeyLift | null>(null);

/** Rows a lifted `src` can be placed among: those of its list that a drag could also reorder it with (same app and kind). */
export function liftList(list: readonly SbEntry[], src: SbEntry): SbEntry[] {
  return list.filter((x) => keyOf(x) === keyOf(src) || (x.appId === src.appId && x.kind === src.kind && !x.redacted));
}

/** Lift `src` out of `list`; null when it cannot move (hidden, or nothing beside it to move past). */
export function liftRow(list: readonly SbEntry[], src: SbEntry): KeyLift | null {
  if (src.redacted) return null;
  const keys = liftList(list, src).map(keyOf);
  const from = keys.indexOf(keyOf(src));
  if (from < 0 || keys.length < 2) return null;
  return { key: keyOf(src), title: src.title, list: keys, from, at: from };
}

/** The placeholder moved to `at` (clamped to the list); the same object when it cannot go further. */
export function liftTo(l: KeyLift, at: number): KeyLift {
  const n = Math.min(Math.max(at, 0), l.list.length - 1);
  return n === l.at ? l : { ...l, at: n };
}

/** Where the placeholder shows: the hairline before or after the row now at `at`; null while it is where it started. */
export function liftDrop(l: KeyLift): { key: string; pos: "before" | "after" } | null {
  const key = l.list[l.at];
  if (l.at === l.from || key === undefined) return null;
  return { key, pos: l.at < l.from ? "before" : "after" };
}

/** What dropping sends (the row's new place; its group stays), or null when nothing changes. */
export function liftArgs(l: KeyLift, byKey: ReadonlyMap<string, SbEntry>): { src: SbEntry; target: SbEntry; pos: "before" | "after"; args: MoveArgs } | null {
  const d = liftDrop(l);
  const src = byKey.get(l.key), target = d ? byKey.get(d.key) : undefined;
  if (!d || !src || !target) return null;
  const args = planMove(src, target, d.pos, { src: l.from, target: l.at }, true);
  return args ? { src, target, pos: d.pos, args } : null;
}

const at = (l: KeyLift, i = l.at) => `position ${i + 1} of ${l.list.length}`;

/** Put the lifted row back where it started; nothing is sent. */
export function cancelKeyLift(quiet = false) {
  const l = sbKeyLift.peek();
  if (!l) return;
  sbKeyLift.value = null;
  if (!quiet) say(`Move cancelled. ${l.title} is back at ${at(l, l.from)}.`);
}

function dropKeyLift() {
  const l = sbKeyLift.peek();
  if (!l) return;
  sbKeyLift.value = null;
  const plan = liftArgs(l, new Map(entries.value.map((x) => [keyOf(x), x])));
  if (!plan) { say(`Dropped ${l.title}. It stays at ${at(l, l.from)}.`); return; }
  keepFocusOn(l.key);
  void send(plan.src, plan.args, `Dropped ${l.title} at ${at(l)}, ${plan.pos === "before" ? "above" : "below"} ${plan.target.title}.`);
}

/**
 * The lifted move on a row's button. Space lifts (and, lifted, drops), Enter drops, ↑ / ↓ / Home / End move the placeholder
 * (Alt with an arrow too, while lifted), Escape cancels. Returns true when it took the key.
 */
export function keyLift(e: SbEntry, ev: KeyboardEvent): boolean {
  if (ev.metaKey || ev.ctrlKey || ev.isComposing) return false;
  const key = keyOf(e);
  const l = sbKeyLift.peek();
  const mine = l?.key === key ? l : null;
  if (!mine) {
    if (ev.key !== " " || ev.altKey || ev.shiftKey) return false;
    ev.preventDefault();
    if (ev.repeat) return true;
    if (l) cancelKeyLift(true);
    const lift = liftRow(siblingsOf(e, ev.currentTarget as HTMLElement), e);
    if (!lift) { say(e.redacted ? `${e.title} is hidden and cannot be moved.` : `${e.title} has nothing beside it to move past.`); return true; }
    sbKeyLift.value = lift;
    say(`Picked up ${e.title}, ${at(lift)}. Use the up and down arrows to move it, Space or Enter to drop it, Escape to cancel.`);
    return true;
  }
  if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); cancelKeyLift(); return true; }
  if (ev.key === " " || ev.key === "Enter") { ev.preventDefault(); if (!ev.repeat) dropKeyLift(); return true; }
  const to = ev.key === "ArrowUp" ? mine.at - 1 : ev.key === "ArrowDown" ? mine.at + 1 : ev.key === "Home" ? 0 : ev.key === "End" ? mine.list.length - 1 : null;
  if (to === null) return false;
  ev.preventDefault();
  const next = liftTo(mine, to);
  if (next === mine) { say(to < mine.at || ev.key === "Home" ? `${e.title} is already first.` : `${e.title} is already last.`); return true; }
  sbKeyLift.value = next;
  say(next.at === next.from ? `${e.title}, back at ${at(next)}.` : `${e.title}, moved to ${at(next)}.`);
  return true;
}

/** Space's keyup would click the button (open the row): not when Space lifted or dropped it. */
export function keyLiftUp(ev: KeyboardEvent) {
  if (ev.key === " " && !ev.altKey && !ev.metaKey && !ev.ctrlKey && !ev.shiftKey) ev.preventDefault();
}

/** Leaving the lifted row (Tab, a click elsewhere) puts it back. */
export function keyLiftBlur(e: SbEntry) {
  if (sbKeyLift.peek()?.key === keyOf(e)) cancelKeyLift();
}

/**
 * After a keyboard move the app republishes its list and the row's node may be moved in the document, which drops its
 * focus. For a short while the row takes it back, unless focus went somewhere else on purpose.
 */
let refocus: { key: string; until: number } | null = null;
export const KEEP_FOCUS_MS = 1500;
export function keepFocusOn(key: string) { refocus = { key, until: Date.now() + KEEP_FOCUS_MS }; }
/** Called as a row renders: give `btn` focus back when it was this row's and fell to the page. */
export function restoreRowFocus(key: string, btn: HTMLElement | null) {
  if (!refocus || refocus.key !== key || !btn) return;
  if (Date.now() > refocus.until) { refocus = null; return; }
  const a = document.activeElement;
  if (a === btn) return;
  if (a && a !== document.body) { refocus = null; return; }
  btn.focus({ preventScroll: true });
}

// ---------------------------------------------------------------- out of the sidebar, onto the panes
//
// An app icon or a row can be dragged out of the sidebar and dropped on an arrangement slot of the workspace
// (frame/Panes.tsx draws the slots while `externalPaneDrag` is set). App icons use a pointer drag; rows keep their
// HTML5 drag (reordering inside the sidebar) and turn into a pane drag once the pointer leaves the sidebar.

export interface ExternalPaneDrag { appId: string; viewId?: string; params?: unknown; title: string; x: number; y: number; entry?: SbEntry }
/** What is being dragged over the workspace, and where the pointer is. */
export const externalPaneDrag = signal<ExternalPaneDrag | null>(null);
/** The slot key under the pointer: `stage`, `slot:<i>`, `insert:<i>`, `swap:<i>`, `dock` or `tear`; or `take:<i>` (`take:dock`), the pane whose app takes what is dragged. */
export const externalPaneHover = signal<string | null>(null);
/** The pane a drop just placed (it plays the attach animation once). */
export const lastAttached = signal<string | null>(null);
/** A pointer must travel this far before a press on an app icon becomes a drag. */
export const PANE_DRAG_THRESHOLD = 7;
const PANE_KEY = /^(?:(?:slot|insert|swap):\d{1,2}|stage|dock|tear)$/;
/** Not a slot: the pane stays as it is and its app takes the page or the row (state/pageTakers.ts). Only a row's drag has one. */
const TAKE_KEY = /^take:(?:\d{1,2}|dock)$/;
const takeItem = (key: string | null): ViewItem | null => {
  if (!key || !TAKE_KEY.test(key)) return null;
  const l = layout.value, n = key.slice("take:".length);
  return (n === "dock" ? dockOf(l) : columnSlots(l, l.mode)[Number(n)]) ?? null;
};
/** "Kept on Home" on the home page (frame/HomeKept.tsx): it lies under the slots, and there is only one while a row that may be kept is dragged. */
export const KEEP_KEY = "keep-home";
const APP_DRAG = `${SIDEBAR_DRAG}app:`;

const sidebarRight = () => document.querySelector(".sidebar:not(.sheet)")?.getBoundingClientRect().right ?? 0;
const outsideWindow = (x: number, y: number) => x <= 0 || y <= 0 || x >= window.innerWidth - 1 || y >= window.innerHeight - 1;
function slotUnder(x: number, y: number): string | null {
  const all = document.elementsFromPoint?.(x, y);
  if (sbDrag.peek() && all?.some((n) => (n as HTMLElement).dataset?.drop === KEEP_KEY)) return KEEP_KEY;
  const hit = all?.find((n) => { const k = (n as HTMLElement).dataset?.drop ?? ""; return PANE_KEY.test(k) || TAKE_KEY.test(k); }) as HTMLElement | undefined;
  return hit?.dataset.drop ?? (outsideWindow(x, y) ? "tear" : null);
}

/** What a slot key means, in words (the ghost's hint and the announcement). */
export function paneDropHint(key: string | null, cols: readonly string[] = []): string {
  if (!key) return "Drag onto the workspace";
  if (key === KEEP_KEY) return "Keep on Home";
  if (TAKE_KEY.test(key)) { const into = pageTakers.value.get(takeItem(key)?.id ?? ""); return into ? TAKE_WORDS[into] : "Drag onto the workspace"; }
  const [kind, n] = key.split(":");
  const i = Number(n);
  if (kind === "stage" || kind === "slot") return "Open here";
  if (kind === "insert") return i === 0 ? "Open on the left" : i >= cols.length ? "Open on the right" : "Open in between";
  if (kind === "swap") return `Replace ${cols[i] ?? `column ${i + 1}`}`;
  if (kind === "dock") return "Open at the bottom";
  return "Open in new window";
}

/** Put the dragged app or row into the slot `key`. Returns the new pane's id when one was placed in this window. */
export function placeExternal(d: ExternalPaneDrag, key: string): string | null {
  if (!PANE_KEY.test(key)) return null;
  const app = appById.value.get(d.appId);
  if (!app?.enabled) return null;
  const [kind, n] = key.split(":");
  const index = Number(n);
  // A Browser tab goes along into the view that opens for it, as from the Browser's own row of tabs (state/tabDrop.ts).
  const tab = d.entry && isBrowserTab(d.entry) ? tabOf(d.entry) : null;
  const base = { appId: d.appId, viewId: d.viewId, params: d.params };
  if (kind === "tear") {
    const viewId = d.viewId ?? app.manifest.views[0]?.id;
    if (viewId) popOut({ appId: d.appId, viewId, ...(tab ? { params: tabAdoptParams(tab), newInstance: true } : { params: d.params }) }, { keep: true });
    return null;
  }
  let id: string | null;
  if (kind === "dock") id = openView({ ...base, ...(tab ? { params: tabAdoptParams(tab) } : {}), viewId: d.viewId ?? viewForSlot(app, "dock"), slot: "dock" });
  else {
    const l = layout.value;
    const cols = columns(l);
    const slots = columnSlots(l, l.mode);
    const newInstance = cols.some((c) => c.appId === d.appId);
    if (tab && newInstance) base.params = tabAdoptParams(tab);
    const room = cols.length < l.mode;
    if (kind === "swap") {
      const victim = slots[index];
      if (!victim) return null;
      // On a pane that shows web pages already the tab comes to it, and the pane stays.
      if (tab && d.entry && victim.appId === tab.appId && victim.viewId === "main") {
        const move = tabDropRequest(l, tab, { instance: victim.id });
        if (move) openView(move); else { focusView(victim.id); void sidebarCommand(d.entry, "activate"); }
        return null;
      }
      if (!room) { focusView(victim.id); id = openView({ ...base, slot: "pane", placement: "replace", newInstance }); }
      else {
        // With an empty slot left, an open would fill that slot: close the replaced column, keep the split, place in `index`.
        const mode = l.mode;
        id = openView({ ...base, slot: "pane", placement: "replace", newInstance });
        if (id && id !== victim.id) { closeView(victim.id); if (layout.value.mode !== mode) setMode(mode, true); moveItem(id, { slot: "pane", index }); }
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
  leaveSlots();
  externalPaneDrag.value = null;
  externalPaneHover.value = null;
  if (dragging.value?.startsWith(APP_DRAG)) dragging.value = null;
}

let paneDragActive = false;

/** A finger must rest this long before it carries a tile: a quicker one swipes the sidebar or scrolls it. */
export const TILE_REST_MS = 220;
/** Whether the press `down`, moving since `ev`, is meant for the tile under it. */
export const carriesTile = (down: PointerEvent, ev: PointerEvent): boolean => down.pointerType !== "touch" || ev.timeStamp - down.timeStamp >= TILE_REST_MS;
/**
 * Arranging the tiles while an app is carried inside the sidebar (frame/sidebar/spacesDrag.ts sets it): over other tiles, folders and spaces.
 * `over` is false while the drag means something else there (a pair, or a slot of the workspace); `end` drops it where it was over.
 */
export const tileCarry: { over?: (src: { appId: string; title: string }, ev: PointerEvent, here: boolean) => void; end?: (release: PointerEvent | undefined) => void } = {};

/**
 * A press on an app icon: once the pointer has moved `PANE_DRAG_THRESHOLD` px and left the sidebar it is a pane drag;
 * releasing on a slot places the app there. A plain click is left alone (the button's own `onClick` opens the app).
 */
export function beginPaneDrag(e: PointerEvent, src: { appId: string; viewId?: string; params?: unknown; title: string }) {
  if (e.button !== 0 || paneDragActive) return;
  paneDragActive = true;
  const sx = e.clientX, sy = e.clientY, pointerId = e.pointerId;
  let moved = false, tiles = false;
  const move = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return;
    if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < PANE_DRAG_THRESHOLD) return;
    if (!moved) tiles = carriesTile(e, ev);
    moved = true;
    // Still inside the sidebar: nothing to show yet, unless the Pair lab finds another app's icon under the pointer.
    if (ev.clientX <= sidebarRight() - 12) { if (externalPaneDrag.value) clearPaneDrag(); hoverPair(src.appId, ev.clientX, ev.clientY); tileCarry.over?.(src, ev, tiles && !pairTarget.value); return; }
    tileCarry.over?.(src, ev, false);
    if (pairTarget.value) pairTarget.value = null;
    if (!externalPaneDrag.value) { dragging.value = `${APP_DRAG}${src.appId}`; say(`Picked up ${src.title}. Drop it on a slot of the workspace.`); }
    externalPaneDrag.value = { ...src, x: ev.clientX, y: ev.clientY };
    externalPaneHover.value = slotUnder(ev.clientX, ev.clientY);
  };
  const finish = (release?: PointerEvent) => {
    paneDragActive = false;
    window.removeEventListener("pointermove", move, true);
    window.removeEventListener("pointerup", up, true);
    window.removeEventListener("pointercancel", cancel, true);
    window.removeEventListener("keydown", key, true);
    window.removeEventListener("blur", blur);
    const d = externalPaneDrag.value, k = externalPaneHover.value, pairWith = pairTarget.value;
    // The workspace may have moved under a stationary pointer. Hit-test before clearing the drop zones.
    const drop = release && d && k && slotUnder(release.clientX, release.clientY) === k;
    clearPaneDrag();
    pairTarget.value = null;
    if (!moved) return;
    tileCarry.end?.(drop || pairWith ? undefined : release);
    // The click that follows a drag must not also open the app.
    const eat = (ev: Event) => { ev.stopPropagation(); ev.preventDefault(); };
    window.addEventListener("click", eat, { capture: true, once: true });
    setTimeout(() => window.removeEventListener("click", eat, true), 0);
    if (drop) placeExternal(d, k);
    // The last hover may no longer be under the pointer at the actual drop.
    else if (release && pairWith && labPair.value && release.clientX <= sidebarRight() - 12
      && appButtonUnder(release.clientX, release.clientY) === pairWith) pairApps(src.appId, pairWith);
  };
  const up = (ev: PointerEvent) => { if (ev.pointerId === pointerId) finish(ev); };
  const cancel = (ev: PointerEvent) => { if (ev.pointerId === pointerId) finish(); };
  const blur = () => finish();
  const key = (ev: KeyboardEvent) => { if (ev.key === "Escape") { ev.stopPropagation(); finish(); } };
  window.addEventListener("pointermove", move, true);
  window.addEventListener("pointerup", up, true);
  window.addEventListener("pointercancel", cancel, true);
  window.addEventListener("keydown", key, true);
  window.addEventListener("blur", blur);
}

// A row's HTML5 drag, once it is over the workspace.
function rowOver(ev: DragEvent) {
  const src = sbDrag.value;
  if (!src) return;
  if (ev.clientX <= sidebarRight() - 8) { if (externalPaneDrag.value) { leaveSlots(); externalPaneDrag.value = null; externalPaneHover.value = null; } return; }
  ev.preventDefault();
  if (ev.dataTransfer) ev.dataTransfer.dropEffect = "move";
  externalPaneDrag.value = { appId: src.appId, title: src.title, x: ev.clientX, y: ev.clientY, entry: src };
  externalPaneHover.value = slotUnder(ev.clientX, ev.clientY);
}
function rowDrop(ev: DragEvent) {
  const d = externalPaneDrag.value, k = externalPaneHover.value;
  if (!d) return;
  // The last dragover may describe a different slot. Check before endDrag removes the zones.
  const drop = k && ev.clientX > sidebarRight() - 8 && slotUnder(ev.clientX, ev.clientY) === k;
  // Read before endDrag forgets what was dragged.
  const keep = drop && k === KEEP_KEY ? keepable(sbDragAll.peek()) : [];
  const into = drop ? takeItem(k) : null, carried = carriedBy(tabDrag.peek(), sbDragAll.peek());
  ev.preventDefault();
  endDrag();
  if (keep.length) keepOnHome(keep);
  else if (into) { if (takesCarried(into.id, carried)) void handOver(into, carried, { source: d.entry?.ownerInstance, at: pointInView(into.id, ev.clientX, ev.clientY) }); }
  else if (drop) placeExternal(d, k);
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

/** The live menu row and the different tab shown by the focused Browser pane, for the "Split with" menu item. */
export function pairMenuTabs(e: SbEntry): { source: SbEntry; target: SbEntry } | null {
  const f = focused.value;
  if (!f || f.appId !== BROWSER_APP || !isBrowserTab(e) || e.private) return null;
  const rows = entries.value;
  const source = rows.find((x) => keyOf(x) === keyOf(e) && x.ownerInstance === e.ownerInstance);
  if (!source || !isBrowserTab(source) || source.private) return null;
  // Another Browser pane can publish the whole sidebar last. Prefer this pane's own tab over the shared active bit.
  const bar = toolbarStates.value[f.id];
  if (bar?.private || bar?.tabId === null) return null;
  const tabId = bar?.tabId;
  const target = rows.find((x) => isBrowserTab(x) && !x.private && x.ownerInstance === f.id && (tabId === undefined ? x.state?.active : x.id === tabId));
  return target && keyOf(target) !== keyOf(source) ? { source, target } : null;
}

/** The sidebar row of a dragged tab (a row's own drag, else the row the Browser published for it). */
const rowOfTab = (tab: BrowserTabDrag): SbEntry | null => sbDrag.value ?? entries.value.find((e) => e.appId === tab.appId && e.kind === "tab" && e.id === tab.tabId) ?? null;

// A row held over an app button: only the Agent's takes it.
/** A chat or a Terminal session dragged from the sidebar that may be handed to the Agent (tabActions.ts); tabs have their own drag. */
const rowForAgent = (appId: string): SbEntry | null => {
  const src = labPair.value && appId === AGENT_APP && !tabDrag.value ? sbDrag.value : null;
  return src && askSource(src);
};

export function overAppButton(appId: string, ev: DragEvent) {
  const row = rowForAgent(appId);
  if (row) {
    ev.preventDefault();
    if (ev.dataTransfer) ev.dataTransfer.dropEffect = "move";
    if (pairTarget.value !== appId) { pairTarget.value = appId; say(`Ask the Agent about ${row.title}`); }
    return;
  }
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
  const row = rowForAgent(appId);
  if (row) {
    ev.preventDefault();
    ev.stopPropagation();
    endDrag();
    void askAgentAbout(row);
    return;
  }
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
