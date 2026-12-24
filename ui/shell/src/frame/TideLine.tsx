// The tide line (Tide lab, start-command.md §7 item 10; the "tide" concept in docs/design/mini-vision/command.html):
// toasts that timed out while the person was elsewhere collect in a quiet 2 px line at the window's bottom edge, with a
// count that is a button. The line rises a little as more collect (never under reduced motion: the height just
// changes). Pressing the count opens a small tray: kept notices first, then the rest newest first, the same notice
// said again shown once with how many times. Each keeps its action (Undo) while the action's own window lasts
// (state/store.ts `tideActionLeft`); once it has passed the button goes and the row says so. Triage: Keep holds a notice
// through Clear, Done takes it away (Right arrow is Done, Left arrow is Keep, on a row). Session only: the store keeps
// them in memory (state/store.ts `tide`). Approval requests never collect (they are never timed).
//
// Where it came from: a notice an app raised remembers the app, and over the bridge the pane (state/store.ts
// `NoticeSource`). Its row offers Open, which only focuses that pane (`tidePane`); when the pane is closed or in another
// workspace the row says so instead. A shell notice has no Open. When the pane is closed, or the app is not open in this
// workspace, the row offers Open beside instead (`tideBeside`, the hub's "or splits beside the focused pane"): one press
// opens the app at its start in a new pane beside the focused one, only when there is room for one more column, so it
// never closes a pane. The notice then belongs to that new pane, so a later Open goes there. No notice ever runs an app action from here except its
// own Undo: any other app action keeps only its label, and Open takes the person to the app to do it there.
// Urgency: notices that need the person (an error, or an action still to do) sort above plain information
// (`tideUrgency`), and the count takes the tone of the most urgent one. Within the same urgency, notices from the app in
// the focused pane sit first (the hub's "items from the focused app sit first").
//
// Triage like sorting mail (command.html#tide): a row can be swiped, with a finger or pen, a mouse drag, or a two-finger
// trackpad swipe (`tideSwipe`): right is Done, left is Keep, the same as the arrows and the buttons. The row follows the
// gesture and only acts once it has gone past TIDE_SWIPE_PX; anything less springs back. After a trackpad swipe acts,
// the rest of that swipe (its momentum) is ignored, so one swipe never takes two rows. A notice marked Done, however,
// can be brought back from the tray until the tray closes or another is marked Done ("Bring back"). A swipe only sorts
// the tray: it never runs a notice's action and never opens anything.
//
// Requests in the tide (frame/tideAsks.tsx): with Tide on, every request still waiting for the person sits first in the
// tray, in its own group that is never swiped, marked Done or Kept, cleared or timed, and the line rises to its full height
// while one waits. It is answered only on a press (Review, or Deny and Approve by the island card's rule).
//
// Where the count sits: in the footer of the sidebar beside the page, between Settings and the account button, always. The footer
// makes the room (`tideRoom`), so it is in one place the person knows and never lies over the bottom of an app. The tray opens above it.
// Without that sidebar (hidden, folded to icons, a theme's own) it is on the window's bottom edge.
//
// Native pages (drawn above the shell) and the line: the 2 px line itself never holds occlusion (a hold for as long as
// anything is missed would keep the pages as pictures off macOS). On the bottom edge the count slides to the nearest spot no
// native page covers. A floating sidebar is no such spot, because its bottom edge is its footer: when nothing else is free, the
// count sits in that footer. The icon rail's footer is too narrow for it, so there the count stays centred, as with nowhere
// clear to go. The open tray holds occlusion whenever it, or a count with nowhere clear to go, overlaps
// a native page, and stays invisible until the pages have made way. At rest, a covered count holds only where the
// desktop lifts the shell over live pages and the reason is liftable (the seam's rules, state/seamsOcclusion.ts).
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { JSX } from "preact";
import { effect } from "@preact/signals";
import { Button, Icon, useLeaving } from "@mini/kit";
import { sidebarMode, sidebarSheet, sidebarWidth, activeWorkspaceId, appById, clearTide, dropTideItems, endTideActions, focusView, focusedId, keepTideItems, layout, livePending, maxPanes, openView, restoreTideItems, runTideAction, tide, tideActionLeft, withPane, type NoticeSource, type TideItem } from "../state/store";
import { labTide } from "../state/labSignals";
import { TideAsks, tideAsks, tideCountLabel, tideCountText } from "./tideAsks";
import { columns, findItem, type ShellLayout } from "../state/layout";
import { openOnStage } from "../state/stageMode";
import { focusFrontView } from "./focusReturn";
import { LIFTABLE_REASONS, desktopHeld, lifted, liftsAtRest, occlude, occluded, snapshots, unliftableHeld, whenOcclusionReady } from "../state/occlusion";
import { overlapsAny, seamHoldWanted, type Box } from "../state/seamsOcclusion";
import { tideRoom } from "../state/tideRoom";
import { visibleInterval } from "../state/visibleInterval";
import "./tideLine.css";
import { noticeSourceMark } from "./tideSource";

/** How high the line rises: one step per missed notice, up to this many (2 px, then 1 px more each). */
export const TIDE_LEVELS = 5;
export const tideLevel = (n: number) => Math.max(0, Math.min(n, TIDE_LEVELS));
/** The line's height level: a request waiting for an answer raises it all the way (urgency is height); otherwise one step
 *  per missed notice. */
export const tideHeight = (missed: number, waiting: number) => (waiting > 0 ? TIDE_LEVELS : tideLevel(missed));
/** The reason the line's hold gives `occlude`. */
export const TIDE_HOLD_REASON = "tide";

/** "just now", "3 min ago", "2 h ago". */
export function agoText(ms: number): string {
  const m = Math.floor(Math.max(0, ms) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  return `${Math.floor(m / 60)} h ago`;
}

/** What is left of an action's window, in words: "8 s", "4 min". */
export function leftText(ms: number): string {
  const s = Math.ceil(Math.max(0, ms) / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.ceil(s / 60);
  return m < 60 ? `${m} min` : `${Math.ceil(m / 60)} h`;
}

/** Whether a missed notice's action can still run at `now` (and for how long), or why not. Null: it never had one. */
export function tideAction(t: Pick<TideItem, "action" | "onAction" | "window" | "actionEndedAt" | "missedAt" | "appAction">, now: number): { live: true; left: number } | { live: false; why: string } | null {
  if (!t.action) return null;
  if (t.appAction) return { live: false, why: `${t.action} is done in the app, not from here.` };
  const left = tideActionLeft(t, now);
  if (left > 0) return { live: true, left };
  const w = t.window;
  const ended = w && "until" in w ? w.until : t.actionEndedAt ?? t.missedAt;
  return { live: false, why: `${t.action} is no longer possible: its time ran out ${agoText(now - ended)}.` };
}

/** How much a missed notice needs the person: 2 an error, 1 an action still to do (its Undo while it lasts, or an
 *  app's own action, done in the app), 0 plain information (an action whose time ran out counts as information). */
export type TideUrgency = 0 | 1 | 2;
export function tideUrgency(t: Pick<TideItem, "icon" | "onAction" | "window" | "appAction">, now: number): TideUrgency {
  if (t.icon === "warn") return 2;
  return t.appAction || tideActionLeft(t, now) > 0 ? 1 : 0;
}
/** The count's tone: the most urgent missed notice's. */
export function tideTone(items: readonly TideItem[], now: number): { tone: "warn" | "act" | null; needing: number } {
  let top = 0, needing = 0;
  for (const t of items) { const u = tideUrgency(t, now); if (u) needing++; if (u > top) top = u; }
  return { tone: top === 2 ? "warn" : top === 1 ? "act" : null, needing };
}

/** Where a missed notice's Open goes, read from the layout as it is now: the pane to focus, or why there is none.
 *  Null for a shell notice (no Open). From the bridge it is that very pane, while it still shows that app in this
 *  workspace; a notice the host raised for an app (no pane) goes to the first pane showing the app here. */
export function tidePane(src: NoticeSource | undefined, l: ShellLayout, workspace: string, name: string): { item: string } | { why: string } | null {
  if (!src) return null;
  if (src.workspace && workspace && src.workspace !== workspace) return { why: `The ${name} pane that sent this is in another workspace.` };
  if (src.item) {
    const it = findItem(l, src.item);
    return it && it.appId === src.app ? { item: it.id } : { why: `The ${name} pane that sent this is closed.` };
  }
  const it = l.items.find((i) => i.appId === src.app);
  return it ? { item: it.id } : { why: `${name} is not open in this workspace.` };
}
/** What Open beside needs to know about the app that sent a notice: whether it is on here, and whether its first view
 *  can be a pane. */
export interface BesideApp { name: string; enabled: boolean; paneOk: boolean }
/** When Open can't focus the pane that sent a notice (`pane` says why), whether the app can open in a new pane beside the
 *  focused one instead: the app is installed and on, its first view can be a pane, and the layout has room for one more
 *  column (`room`, the most panes this window holds, never more than 3), so opening it never closes a pane. `{ app }` to
 *  offer it, `{ why }` when only the room is missing, null otherwise (a shell notice, a pane Open can focus, a notice from
 *  another workspace, an app that is not on here). */
export function tideBeside(src: NoticeSource | undefined, pane: ReturnType<typeof tidePane>, l: ShellLayout, workspace: string, app: BesideApp | undefined, room: number): { app: string } | { why: string } | null {
  if (!src || !pane || "item" in pane) return null;
  if (src.workspace && workspace && src.workspace !== workspace) return null;
  if (!app?.enabled || !app.paneOk) return null;
  if (columns(l).length >= Math.min(3, room)) return { why: `To open ${app.name} beside, close a pane first.` };
  return { app: src.app };
}
/** The installed app behind a notice, as Open beside reads it (here and on a live toast, frame/tideGoTo.ts). */
export function besideApp(appId: string): BesideApp | undefined {
  const a = appById.value.get(appId);
  if (!a) return undefined;
  const view = a.manifest.views[0];
  return { name: a.manifest.name, enabled: !!a.enabled, paneOk: !!view && withPane(view.slots ?? ["pane"]).includes("pane") };
}
/** The app's name for a notice: what the bridge gave, else the installed app's name, else its id. */
const appName = (t: Pick<TideItem, "source" | "from">) => t.from ?? (t.source ? appById.value.get(t.source.app)?.manifest.name ?? t.source.app : "");

/** One row of the tray: a notice, or the same notice said more than once (none of them with an action still good). */
export interface TideGroup { key: number; ids: number[]; item: TideItem; times: number; kept: boolean }

/** The tray's rows: kept first, then the rest; in each, the more urgent first (`tideUrgency`), then those from the
 *  focused pane's app (`focusApp`), then newest. Notices with the same words and icon, from the same place and with no
 *  live action, fold into one row (newest on top). A notice whose action is still good always has its own row. */
export function tideGroups(items: readonly TideItem[], now: number, focusApp?: string | null): TideGroup[] {
  const out: TideGroup[] = [];
  const byKey = new Map<string, TideGroup>();
  for (const t of [...items].reverse()) {
    const kept = !!t.kept;
    const live = tideActionLeft(t, now) > 0;
    const k = live ? null : `${kept ? 1 : 0}\u0000${t.icon ?? ""}\u0000${t.source?.app ?? ""}\u0000${t.source?.item ?? ""}\u0000${t.text}`;
    const g = k != null ? byKey.get(k) : undefined;
    if (g) { g.ids.push(t.id); g.times++; continue; }
    const row: TideGroup = { key: t.id, ids: [t.id], item: t, times: 1, kept };
    if (k != null) byKey.set(k, row);
    out.push(row);
  }
  const here = (g: TideGroup) => !!focusApp && g.item.source?.app === focusApp;
  const rank = new Map(out.map((g, i) => [g, (g.kept ? 0 : 3) + (2 - tideUrgency(g.item, now)) + (here(g) ? 0 : 0.5) + i / (out.length + 1) / 2]));
  return out.sort((a, b) => rank.get(a)! - rank.get(b)!);
}

/** Where along the bottom edge the count can sit clear of native pages: the centre if it is free, else the free spot
 *  nearest to it, as the count's centre in CSS px. Null when every spot wide enough is covered. `pages` are the native
 *  pages' boxes; only those reaching into the band `[top, bottom)` count. */
export function clearSpot(viewW: number, w: number, top: number, bottom: number, pages: readonly Box[], margin = 8): number | null {
  const half = w / 2 + margin;
  const blocked = pages
    .filter((p) => p.w > 0 && p.h > 0 && p.y < bottom - 0.5 && p.y + p.h > top + 0.5)
    .map((p) => [p.x, p.x + p.w] as const)
    .sort((a, b) => a[0] - b[0]);
  const gaps: [number, number][] = [];
  let at = 0;
  for (const [a, b] of blocked) { if (a > at) gaps.push([at, a]); at = Math.max(at, b); }
  if (at < viewW) gaps.push([at, viewW]);
  const mid = viewW / 2;
  let best: number | null = null;
  for (const [a, b] of gaps) {
    if (b - a < 2 * half) continue;
    const c = Math.min(Math.max(mid, a + half), b - half);
    if (best == null || Math.abs(c - mid) < Math.abs(best - mid)) best = c;
  }
  return best;
}

/** How far a row must travel before a swipe acts, in CSS px. */
export const TIDE_SWIPE_PX = 72;
/** A horizontal move of less than this is not yet a swipe (a press, or a scroll that wobbled). */
export const TIDE_SWIPE_START_PX = 8;
/** A trackpad swipe is over once no wheel event has come for this long. */
export const TIDE_WHEEL_GAP_MS = 180;
/** What a swipe of `dx` px (positive is to the right) does on release: Done to the right, Keep to the left, else nothing. */
export function tideSwipe(dx: number, threshold = TIDE_SWIPE_PX): "done" | "keep" | null {
  if (dx >= threshold) return "done";
  if (dx <= -threshold) return "keep";
  return null;
}
/** A wheel event's horizontal move as the fingers went, in px (positive is to the right). Browsers report trackpad
 *  scrolling as the content's move, the opposite of the fingers under natural scrolling (the default on macOS, and what
 *  precision touchpads report), so the sign is flipped. Line and page units are turned into px. */
export function wheelFingerDx(e: Pick<WheelEvent, "deltaX" | "deltaMode">): number {
  const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
  return -e.deltaX * unit;
}


const boxOf = (el: Element | null | undefined): Box | null => {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.top, w: r.width, h: r.height };
};
const nativePages = (): Box[] => [...document.querySelectorAll("iframe[data-native]")].map(boxOf).filter((b): b is Box => !!b);

/** The sidebars on screen (docked, the rail, an open sheet). A closed sheet that stays mounted is inert, and is not one. */
const sidebars = (): Element[] => [...document.querySelectorAll(".sidebar")].filter((el) => !el.closest("[inert]"));
/** The free space between the footer's buttons (frame/Sidebar.tsx): of the sidebar beside the page, and of the one on top (the last). */
const dockedRoom = (): Element | null => sidebars().find((el) => !el.matches(".sheet"))?.querySelector(".sb-foot-room") ?? null;
const topRoom = (): Element | null => sidebars().at(-1)?.querySelector(".sb-foot-room") ?? null;
/** What the count keeps clear on each side of it in the footer, in CSS px. */
const FOOT_GAP = 4;

/** Places the count in the sidebar's footer, else clear of native pages and of a floating sidebar's buttons, and says what still overlaps a native page.
 *  Re-measured on open and close, when the count changes, on resize, when the sidebar changes, and every 1.5 s (a pane's app
 *  can change under the line). `foot`: the count sits in the sidebar's footer, its middle this far from the window's bottom. */
function usePlacement(root: { current: HTMLDivElement | null }, open: boolean, n: number) {
  const [x, setX] = useState<number | null>(null);
  const [foot, setFoot] = useState<number | null>(null);
  const [over, setOver] = useState({ count: false, tray: false });
  useLayoutEffect(() => {
    if (!n) { tideRoom.value = 0; return; }
    let frame = 0;
    // The footer's space also changes with what stands beside it (an organisation's name), so its size is followed.
    let followed: Element | null = null;
    const sizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => later());
    const follow = (el: Element | null) => {
      if (el === followed) return;
      sizes?.disconnect();
      followed = el;
      if (el) sizes?.observe(el);
    };
    const check = () => {
      const el = root.current;
      if (!el) return;
      const pages = nativePages();
      const count = boxOf(el.querySelector(".tide-count"));
      let covered = false;
      if (count && count.w > 0) {
        const mid = window.innerWidth / 2;
        const bars = sidebars().map(boxOf).filter((b): b is Box => !!b && b.w > 0);
        // In the footer the count is off the edge: the band it would take there is still the edge's.
        const bottom = el.hasAttribute("data-foot") ? window.innerHeight : count.y + count.h;
        const spot = clearSpot(window.innerWidth, count.w, bottom - count.h, bottom, [...pages, ...bars]);
        const space = dockedRoom() ?? (spot == null ? topRoom() : null);
        follow(space);
        const room = boxOf(space);
        // The footer makes the room on its next render, and the count is placed in it a frame later.
        const asked = room ? Math.ceil(count.w) + 2 * FOOT_GAP : 0;
        if (tideRoom.peek() !== asked) { tideRoom.value = asked; later(); }
        const fits = !!room && room.w >= count.w;
        covered = spot == null && !fits;
        const at = fits ? room.x + room.w / 2 : spot;
        setX(at == null || Math.abs(at - mid) < 1 ? null : at);
        setFoot(fits ? window.innerHeight - (room.y + room.h / 2) : null);
      }
      const tray = boxOf(el.querySelector(".tide-tray:not([data-exit])"));
      const trayOver = !!tray && overlapsAny([tray], pages);
      setOver((o) => (o.count === covered && o.tray === trayOver ? o : { count: covered, tray: trayOver }));
    };
    const later = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; check(); }); };
    check();
    window.addEventListener("resize", check);
    // A sheet or a sidebar that slides in has its place only once it stops.
    const settled = (e: Event) => { if (e.target instanceof Element && e.target.classList.contains("sidebar")) later(); };
    document.addEventListener("animationend", settled);
    document.addEventListener("transitionend", settled);
    let first = true;
    const unwatch = effect(() => { void sidebarWidth.value; void sidebarMode.value; void sidebarSheet.value; if (first) first = false; else later(); });
    const stop = visibleInterval(check, 1500);
    return () => { if (frame) cancelAnimationFrame(frame); sizes?.disconnect(); unwatch(); window.removeEventListener("resize", check); document.removeEventListener("animationend", settled); document.removeEventListener("transitionend", settled); stop(); };
  }, [open, n]);
  useEffect(() => () => { tideRoom.value = 0; }, []);
  return { x, foot, overPage: over.count || (open && over.tray) };
}

/** Holds occlusion while the seam's rules say so (the open tray is its "ledger"); true while it does. */
function useTideHold(open: boolean, overPage: boolean): boolean {
  const release = useRef<(() => void) | null>(null);
  const pics = snapshots.value;
  const wanted = seamHoldWanted({
    overPage, ledgerOpen: open, canLift: liftsAtRest() && LIFTABLE_REASONS.has(TIDE_HOLD_REASON), holding: release.current !== null,
    unliftableHeld: unliftableHeld.value, idle: !occluded.value && !desktopHeld.value && !pics, liftedNow: lifted.value !== null, picturesUp: !!pics?.pages.length,
  });
  useLayoutEffect(() => {
    if (wanted && !release.current) release.current = occlude("tide"); // TIDE_HOLD_REASON, spelled out for frame/popups.audit.test.ts
    else if (!wanted && release.current) { release.current(); release.current = null; }
  }, [wanted]);
  useEffect(() => () => { release.current?.(); release.current = null; }, []);
  return wanted;
}

export function TideLine() {
  const items = tide.value;
  const n = items.length;
  // Requests still waiting for an answer: in the tide too, never swiped or cleared away (frame/tideAsks.tsx).
  const asks = tideAsks(livePending.value, labTide.value);
  const w = asks.length;
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [ready, setReady] = useState(true);
  const root = useRef<HTMLDivElement>(null);
  const count = useRef<HTMLButtonElement>(null);
  const tray = useRef<HTMLElement>(null);
  const leaving = useLeaving(tray);
  const trayId = useId();
  const headId = useId();
  const asksHeadId = useId();
  const { x, foot, overPage } = usePlacement(root, open, n + w);
  const held = useTideHold(open, overPage);
  /** The row being swiped and how far it has moved. */
  const [drag, setDrag] = useState<{ key: number; dx: number } | null>(null);
  const pointer = useRef<{ id: number; key: number; x: number; y: number; on: boolean } | null>(null);
  const wheel = useRef<{ key: number | null; dx: number; timer: ReturnType<typeof setTimeout> | null; spent: boolean }>({ key: null, dx: 0, timer: null, spent: false });
  /** The last notices marked Done in this opening of the tray, so they can be brought back. */
  const [lastDone, setLastDone] = useState<TideItem[] | null>(null);

  if (!open && lastDone) setLastDone(null);
  if (!n && !w && open && !lastDone) setOpen(false);
  const toggle = () => { const t = Date.now(); endTideActions(t); setNow(t); setOpen(!open); };
  const close = (refocus: boolean) => { setOpen(false); if (refocus) count.current?.focus(); };

  // While the tray is open, the actions' windows are read again each second: an Undo shows its time left, and goes
  // (the row saying it ran out) when its window has passed.
  const anyLive = open && items.some((t) => t.onAction);
  useEffect(() => {
    if (!anyLive) return;
    const h = setInterval(() => { const t = Date.now(); endTideActions(t); setNow(t); }, 1000);
    return () => clearInterval(h);
  }, [anyLive]);
  // While a request waits in the open tray, its wait and expiry words are read again every 30 seconds.
  const anyAsk = open && w > 0;
  useEffect(() => {
    if (!anyAsk) return;
    setNow(Date.now());
    const h = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(h);
  }, [anyAsk]);

  // The open tray stays invisible until the native pages under it have made way (at once when nothing is held).
  useEffect(() => {
    if (!open || !held) { setReady(true); return; }
    let alive = true;
    setReady(false);
    void whenOcclusionReady().then(() => { if (alive) setReady(true); });
    return () => { alive = false; };
  }, [open, held]);

  // A press outside the line and its tray closes the tray (focus stays where the press put it).
  useEffect(() => () => { if (wheel.current.timer) clearTimeout(wheel.current.timer); }, []);

  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", down, true);
    return () => document.removeEventListener("pointerdown", down, true);
  }, [open]);

  if (!n && !w && !(open && lastDone)) return null;
  const l = layout.value;
  const focusItem = focusedId.value;
  const focusApp = focusItem ? l.items.find((i) => i.id === focusItem)?.appId ?? null : null;
  const groups = tideGroups(items, now, focusApp);
  const kept = groups.some((g) => g.kept);
  /** After a row went: focus the row that took its place, else the tray. */
  const after = (index: number) => {
    requestAnimationFrame(() => {
      const rows = tray.current?.querySelectorAll<HTMLElement>(".tide-item");
      if (!rows?.length) return;
      (rows[Math.min(index, rows.length - 1)] ?? tray.current)?.focus();
    });
  };
  const run = (g: TideGroup, index: number) => {
    const t = Date.now();
    if (!runTideAction(g.item.id, t)) { setNow(t); return; }
    after(index);
  };
  const done = (g: TideGroup, index: number) => {
    const ids = new Set(g.ids);
    setLastDone(items.filter((t) => ids.has(t.id)));
    dropTideItems(g.ids);
    after(index);
  };
  const bringBack = () => {
    if (!lastDone) return;
    restoreTideItems(lastDone);
    setLastDone(null);
    requestAnimationFrame(() => tray.current?.querySelector<HTMLElement>(".tide-item")?.focus());
  };
  /** Open: focus the pane that raised it (nothing else runs), and put the keyboard there. The notice stays. */
  const openPane = (item: string) => { close(false); openOnStage(() => focusView(item)); focusFrontView(); };
  /** Open beside: the app at its start in a new pane beside the focused one (nothing in it runs). The notices of this row
   *  now belong to that pane, so Open goes there next time. They stay in the tray. */
  const openBeside = (g: TideGroup, appId: string) => {
    close(false);
    openOnStage(() => {
      const id = openView({ appId, slot: "pane", placement: "beside", newInstance: true });
      if (!id) return;
      const ids = new Set(g.ids);
      const source: NoticeSource = ws ? { app: appId, item: id, workspace: ws } : { app: appId, item: id };
      tide.value = tide.value.map((t) => (ids.has(t.id) ? { ...t, source } : t));
    });
    focusFrontView();
  };
  const ws = activeWorkspaceId.value;
  const { tone, needing } = tideTone(items, now);
  const keep = (g: TideGroup) => keepTideItems(g.ids, !g.kept);
  /** A swipe that went far enough acts on its row, as the button would. */
  const swiped = (key: number, dx: number) => {
    const i = groups.findIndex((g) => g.key === key);
    const g = groups[i];
    const v = tideSwipe(dx);
    if (!g || !v) return false;
    if (v === "done") done(g, i); else keep(g);
    return true;
  };
  const rowKey = (target: EventTarget | null): number | null => {
    const el = (target as Element | null)?.closest?.(".tide-item");
    const k = el?.getAttribute("data-key");
    return k == null ? null : Number(k);
  };
  const onPointerDown = (e: JSX.TargetedPointerEvent<HTMLUListElement>) => {
    if (e.button !== 0 || (e.target as Element).closest("button, a")) return;
    const key = rowKey(e.target);
    if (key == null) return;
    pointer.current = { id: e.pointerId, key, x: e.clientX, y: e.clientY, on: false };
  };
  const onPointerMove = (e: JSX.TargetedPointerEvent<HTMLUListElement>) => {
    const p = pointer.current;
    if (!p || p.id !== e.pointerId) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    if (!p.on) {
      if (Math.abs(dy) > TIDE_SWIPE_START_PX && Math.abs(dy) >= Math.abs(dx)) { pointer.current = null; return; }
      if (Math.abs(dx) < TIDE_SWIPE_START_PX || Math.abs(dx) < Math.abs(dy)) return;
      p.on = true;
      const row = (e.target as Element).closest?.(".tide-item") as HTMLElement | null;
      try { row?.setPointerCapture?.(e.pointerId); } catch { /* the pointer is already gone */ }
    }
    e.preventDefault();
    setDrag({ key: p.key, dx });
  };
  const onPointerEnd = (e: JSX.TargetedPointerEvent<HTMLUListElement>, cancelled: boolean) => {
    const p = pointer.current;
    if (!p || p.id !== e.pointerId) return;
    pointer.current = null;
    if (p.on && !cancelled) swiped(p.key, e.clientX - p.x);
    setDrag(null);
  };
  const onWheel = (e: JSX.TargetedWheelEvent<HTMLUListElement>) => {
    if (Math.abs(e.deltaX) <= Math.abs(e.deltaY) || e.ctrlKey) return;
    e.preventDefault();
    const w = wheel.current;
    if (w.timer) clearTimeout(w.timer);
    w.timer = setTimeout(() => {
      const { key, dx, spent } = w;
      w.key = null; w.dx = 0; w.spent = false; w.timer = null;
      if (!spent && key != null) swiped(key, dx);
      setDrag(null);
    }, TIDE_WHEEL_GAP_MS);
    if (w.spent) return; // the rest of a swipe that already acted
    if (w.key == null) { w.key = rowKey(e.target); w.dx = 0; }
    if (w.key == null) return;
    w.dx += wheelFingerDx(e);
    if (tideSwipe(w.dx)) {
      // Act as soon as it has gone far enough, and ignore the rest of this swipe.
      const key = w.key, dx = w.dx;
      w.spent = true; w.key = null; w.dx = 0;
      setDrag(null);
      swiped(key, dx);
      return;
    }
    setDrag({ key: w.key, dx: w.dx });
  };
  const style = { "--tide-lv": tideHeight(n, w), ...(x != null ? { "--tide-x": `${Math.round(x)}px` } : {}), ...(foot != null ? { "--tide-foot": `${Math.round(foot)}px` } : {}) } as JSX.CSSProperties;
  return (
    <div ref={root} class={`tide${open ? " open" : ""}`} style={style} data-over-pages={held ? "" : undefined} data-foot={foot != null ? "" : undefined} data-tone={tone ?? undefined}
      data-asks={w ? "" : undefined} onKeyDown={(e) => { if (e.key === "Escape" && open) { e.stopPropagation(); close(true); } }}>
      <span class="tide-line" aria-hidden="true" />
      <button ref={count} type="button" class="tide-count" aria-expanded={open} aria-controls={open ? trayId : undefined}
        aria-label={tideCountLabel(n, w, needing)} title={open ? "Hide missed notices" : w ? "Show what waits for you" : "Show missed notices"} onClick={toggle}>
        {tideCountText(n, w)}
      </button>
      {open && (
        <section ref={leaving} id={trayId} class="tide-tray" aria-labelledby={w ? asksHeadId : headId} tabIndex={-1} data-waiting={ready ? undefined : ""}>
          <TideAsks asks={asks} now={now} headId={asksHeadId} onLeave={() => close(false)} />
          {(n > 0 || !!lastDone) && <><div class="tide-head">
            <h2 id={headId} class="tide-title">Missed while you were away</h2>
            {n > 0 && (kept
              ? groups.some((g) => !g.kept) && <Button size="sm" kind="ghost" onClick={() => { clearTide(false); after(0); }}>Clear the rest</Button>
              : <Button size="sm" kind="ghost" onClick={() => { clearTide(); close(false); }}>Clear all</Button>)}
          </div>
          <ul class="tide-list" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={(e) => onPointerEnd(e, false)}
            onPointerCancel={(e) => onPointerEnd(e, true)} onWheel={onWheel}>
            {groups.map((g, i) => {
              const pane = tidePane(g.item.source, l, ws, appName(g.item));
              const src = g.item.source;
              const beside = src ? tideBeside(src, pane, l, ws, besideApp(src.app), maxPanes.value) : null;
              return <TideRow key={g.key} g={g} now={now} pane={pane} onOpen={pane && "item" in pane ? () => openPane(pane.item) : undefined}
                beside={beside} onBeside={beside && "app" in beside ? () => openBeside(g, beside.app) : undefined}
                onRun={() => run(g, i)} onDone={() => done(g, i)} onKeep={() => keep(g)} dx={drag?.key === g.key ? drag.dx : 0} />;
            })}
          </ul></>}
          {lastDone?.[0] && (
            <p class="tide-back" role="status">
              <span>{lastDone.length === 1 ? `Done: ${lastDone[0].text}` : `Done: ${lastDone[0].text} (${lastDone.length} times)`}</span>
              <Button size="sm" kind="ghost" onClick={bringBack}>Bring back</Button>
            </p>
          )}
          {n > 0 && <p class="tide-hint">Swipe a row right or press Right arrow for Done; swipe left or press Left arrow to keep it.</p>}
        </section>
      )}
    </div>
  );
}

function TideRow({ g, now, pane, onOpen, beside, onBeside, onRun, onDone, onKeep, dx = 0 }: {
  g: TideGroup; now: number; pane: ReturnType<typeof tidePane>; onOpen?: () => void; onRun: () => void; onDone: () => void; onKeep: () => void;
  /** Open beside, when the pane that sent it is gone (`tideBeside`). */
  beside?: ReturnType<typeof tideBeside>; onBeside?: () => void;
  /** How far the row is being swiped, in px (0 at rest). */
  dx?: number;
}) {
  const whyId = useId();
  const t = g.item;
  const a = tideAction(t, now);
  // Where it came from, in words and the app's hue, as its toast said it (frame/tideSource.tsx).
  const mark = t.source ? noticeSourceMark(t, (id) => appById.value.get(id)?.manifest.name) : undefined;
  const from = mark ? `From ${mark.name}` : "";
  const rest = [g.times > 1 ? `${g.times} times` : "", a?.live ? `${t.action} for ${leftText(a.left)} more` : "", g.kept ? "Kept" : ""].filter(Boolean).join(" · ");
  const meta = [agoText(now - t.missedAt), from, rest].filter(Boolean).join(" · ");
  const label = g.times > 1 ? `${t.text} (${g.times} times)` : t.text;
  const swipe = dx ? tideSwipe(dx) : null;
  const cue = swipe === "done" ? "Done" : swipe === "keep" ? (g.kept ? "Stop keeping" : "Keep") : null;
  return (
    <li class={`tide-item${t.icon === "warn" ? " warn" : ""}${g.kept ? " kept" : ""}${dx ? " swiping" : ""}`} tabIndex={-1} aria-label={label}
      data-key={g.key} data-swipe={swipe ?? undefined} style={dx ? { transform: `translateX(${Math.round(dx)}px)` } : undefined}
      onKeyDown={(e) => {
        if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
        if (e.key === "ArrowRight") { e.preventDefault(); onDone(); }
        else if (e.key === "ArrowLeft") { e.preventDefault(); onKeep(); }
      }}>
      {cue && <span class="tide-cue" aria-hidden="true">{cue}</span>}
      <span class="tide-ic"><Icon name={t.icon ?? "check"} size={14} /></span>
      <span class="tide-body">
        <span class="tide-text">{t.text}</span>
        {mark
          ? <span class="tide-when">{agoText(now - t.missedAt)} · <span class="tide-src-dot" aria-hidden="true" style={{ "--src-hue": String(mark.hue) }} />{from}{rest ? ` · ${rest}` : ""}</span>
          : <span class="tide-when">{meta}</span>}
        {a && !a.live && <span id={whyId} class="tide-why">{a.why}</span>}
        {pane && "why" in pane && <span class="tide-why tide-gone">{pane.why}</span>}
        {beside && "why" in beside && <span class="tide-why tide-room">{beside.why}</span>}
      </span>
      {a?.live && <Button size="sm" onClick={onRun}>{t.action}</Button>}
      {onOpen && <Button size="sm" kind="ghost" class="tide-open" label={`Open the ${appName(t)} pane: ${t.text}`} title={`Go to the ${appName(t)} pane`} onClick={onOpen}>Open</Button>}
      {onBeside && <Button size="sm" kind="ghost" class="tide-beside" label={`Open ${appName(t)} beside the focused pane: ${t.text}`}
        title={`Open ${appName(t)} in a new pane beside this one. It opens at its start, not at this notice.`} onClick={onBeside}>Open beside</Button>}
      <button type="button" class="ib tide-keep" aria-pressed={g.kept} aria-label={g.kept ? `Stop keeping: ${t.text}` : `Keep: ${t.text}`}
        title={g.kept ? "Stop keeping" : "Keep"} onClick={onKeep}><Icon name="bookmark" size={12} /></button>
      <button type="button" class="ib tide-x" aria-label={`Done: ${label}`} title="Done" onClick={onDone}><Icon name="check" size={12} /></button>
    </li>
  );
}
