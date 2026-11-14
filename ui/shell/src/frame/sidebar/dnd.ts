// Sidebar direct manipulation (B2): drag a row before or after another row of the same app and kind, or onto a
// folder to group it; Alt+↑ / Alt+↓ does the same from the keyboard. The move goes to the app as `sidebar.move`
// `{id, groupId?, order?}` (CONTRACT § 3.4), `order` being the row's position in the app's list after the move (the
// browser publishes `order` as that index). While a row is lifted `dragging` holds `sidebar:<key>` so app iframes stop
// taking pointer events (`.shell.is-dragging iframe`). Screen readers hear each move through `sbAnnounce`.
import { signal } from "@preact/signals";
import { BROWSER_TAB_MIME } from "../../state/tabDrop";
import { setTabDrag } from "../../state/tabDrag";
import { dragging, finishTabDrag } from "../../state/store";
import { entries } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { sidebarCommand } from "./commands";

export const SIDEBAR_DRAG = "sidebar:";
export type DropPos = "before" | "after" | "into";
export interface MoveArgs { groupId?: string | null; order?: number }

/** The row being dragged, and where it would land. */
export const sbDrag = signal<SbEntry | null>(null);
export const sbDrop = signal<{ key: string; pos: DropPos } | null>(null);
/** Polite status text for the sidebar's live region. */
export const sbAnnounce = signal("");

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

const say = (text: string) => {
  // Clear first so the same words twice are still read out.
  sbAnnounce.value = "";
  queueMicrotask(() => { sbAnnounce.value = text; });
};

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
  say(`Picked up ${e.title}. Drop it on another row or a folder.`);
}

export function endDrag(ev?: DragEvent) {
  finishTabDrag(ev ? { x: ev.clientX, y: ev.clientY, unhandled: ev.dataTransfer?.dropEffect === "none" } : undefined);
  clearSidebarDrag();
}

function clearSidebarDrag() {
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
