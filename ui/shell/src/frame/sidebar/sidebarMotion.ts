// How the sidebar moves (docs/design/design-system/motion.md). One place for every layout, so Classic, Browser, Day, Groups and the
// rest answer a press the same way. What moves is the kit's: `useListMotion` for rows, `beforeUnfold`/`afterUnfold` for folds. Both
// answer a press and nothing else, end in the layout that is already there, and keep to the person's Motion setting.
import type { RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import { afterUnfold, beforeUnfold, motionLevel, personActed, settle, SETTLE_SM, useListMotion, type Unfold } from "@mini/kit";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import type { OpenRow } from "../../state/openApps";
import { sbDrag } from "./dnd";

/** A motion token of `cs` in milliseconds. */
export const msOf = (cs: CSSStyleDeclaration, name: string, fallback: number): number => {
  const raw = cs.getPropertyValue(name).trim(), n = Number.parseFloat(raw);
  return Number.isFinite(n) ? (raw.endsWith("ms") ? n : n * 1000) : fallback;
};

/** What counts as a row of the list: the shared row (rows.tsx, OpenApps.tsx, ClosedTabs.tsx) and the To do layout's own. */
const ROWS = ".sb-item[data-flip-key], .sb-inbox-row[data-flip-key]";

/** More nodes than this in one press is another list (a view, a workspace), which settles as a whole and is not a fold. */
const FOLD_MOST = 60;

/**
 * The rows of the list: one that closed fades where it stood and the others close the gap, a new one settles into the room they made,
 * one that changed place travels. `view` names what the list shows; when it changes the list settles as a whole.
 *
 * The rows carry `data-flip-key` themselves (rows.tsx). Their order on screen is each layout's own business, so every change of
 * `rows`, or of the open apps the Browser layout lists with them, is looked at, and nothing is played when no row went anywhere.
 */
export function useRowsMotion(list: RefObject<HTMLElement>, rows: readonly SbEntry[], open: readonly OpenRow[], view: string, still: boolean): void {
  const seen = useRef({ rows, open, n: 0 });
  if (seen.current.rows !== rows || seen.current.open !== open) seen.current = { rows, open, n: seen.current.n + 1 };
  useListMotion(list, [...open.map((r) => `app:${r.appId}`), ...rows.map(keyOf)], { selector: ROWS, view, layout: String(seen.current.n), still });
}

/**
 * The tiles over the list (pinned tabs, then apps): one that is pinned settles in, one that is taken off fades where it stood, and the
 * rest slide to their new places, across the lines of the grid too. `tiles` are their keys, in the order they are drawn.
 */
export function useTilesMotion(strip: RefObject<HTMLElement>, tiles: readonly string[]): void {
  useListMotion(strip, tiles, { selector: ":scope > :not([data-exit])" });
}

/** Something the person's press replaced in place (the workspace's name, another widget of the stack) settles as it changes; one that changed by itself is simply there. */
export function useSettledPress(ref: RefObject<HTMLElement>, key: string): void {
  const last = useRef(key);
  useLayoutEffect(() => {
    if (last.current === key) return;
    last.current = key;
    if (ref.current && personActed()) settle(ref.current, SETTLE_SM);
  }, [key]);
}

/** What a press is on, when it can open or put away a part of the sidebar in place: a fold's heading, "Show more", "Not now". Never a row or a menu's button. */
function heading(t: EventTarget | null): HTMLElement | null {
  const b = t instanceof Element ? t.closest<HTMLElement>("button, .sw-title") : null;
  if (!b || b.hasAttribute("aria-haspopup") || b.hasAttribute("aria-pressed") || b.getAttribute("role") === "radio") return null;
  if (!b.hasAttribute("aria-expanded") && b.closest("[data-entry]")) return null;
  // A triangle is placed over its row: what stands around the row is what moves. A widget is a card, which goes as a whole.
  return b.closest<HTMLElement>(".sb-item, .sw") ?? b;
}

/** The boxes from `from` up to `root` that take a scroll bar when they need one, and do not need one now. */
function fitting(from: HTMLElement, root: HTMLElement): Set<HTMLElement> {
  const out = new Set<HTMLElement>();
  for (let n: HTMLElement | null = from; n && n !== root; n = n.parentElement) {
    if (!n.style.overflowY && n.scrollHeight <= n.clientHeight + 1 && getComputedStyle(n).overflowY === "auto") out.add(n);
  }
  return out;
}

/**
 * What comes up from below starts outside a list that has already become shorter: one that fits takes no scroll bar for that moment,
 * and one that fitted before (`before`) does not cut its rows off at its new edge.
 */
function noPassingBar(from: HTMLElement, root: HTMLElement, before: ReadonlySet<HTMLElement>): void {
  const ms = msOf(getComputedStyle(root), "--dur-settle", 320) + 100;
  for (const box of fitting(from, root)) {
    const { style } = box, open = before.has(box);
    if (open) style.overflowX = "visible";
    style.overflowY = open ? "visible" : "hidden";
    setTimeout(() => { style.overflowX = ""; style.overflowY = ""; }, ms);
  }
}

/**
 * A widget that opens upwards, or folds, among others: its foot stays where it is, so what has not come up yet is not seen through the
 * cards under it. One that folds starts just inside the list's upper edge, not beyond it.
 */
function carryCard(card: HTMLElement, stood: { y: number }): void {
  const r = card.getBoundingClientRect(), cs = getComputedStyle(card);
  const duration = msOf(cs, "--dur-settle", 320), easing = cs.getPropertyValue("--ease-settle").trim() || "ease-out";
  stood.y = Math.max(stood.y, r.top - r.height + 8);
  const up = stood.y - r.top;
  if (up <= 0) return;
  try { card.animate([{ clipPath: `inset(0 0 ${up}px 0 round ${cs.borderRadius})` }, { clipPath: `inset(0 0 0 0 round ${cs.borderRadius})` }], { duration, easing }); } catch { /* it comes up without */ }
}

/**
 * Every fold of the sidebar: what a press opens drops in under its heading and what stands below slides down, and back up when it
 * closes. The places are read at the press; the answer is taken from what the press then adds and removes, before it is drawn.
 */
export function useFoldsMotion(root: RefObject<HTMLElement>, view: string): void {
  const shown = useRef(view);
  useLayoutEffect(() => { shown.current = view; }, [view]);
  useEffect(() => {
    const el = root.current;
    if (!el || typeof MutationObserver !== "function") return;
    let was: { from: Unfold; view: string; fit: Set<HTMLElement> } | null = null;
    let raf = 0;
    const answer = (records: readonly MutationRecord[]) => {
      if (!was || !records.length) return;
      const { from, view: before, fit } = was;
      was = null;
      if (before !== shown.current) return;
      const card = from.fold.classList.contains("sw"), stood = from.stood.get(from.fold);
      const rose = card && !!stood && Math.abs(stood.y - from.fold.getBoundingClientRect().top) >= 1;
      const added = new Set<HTMLElement>();
      let n = 0;
      for (const r of records) for (const node of [...r.addedNodes, ...r.removedNodes]) {
        if (!(node instanceof HTMLElement) || node.hasAttribute("data-exit") || (!card && from.fold.contains(node))) continue;
        n++;
        // A widget at the foot of the sidebar opens upwards: what is in it comes up with it, and does not arrive a second time.
        if (node.isConnected && !(rose && from.fold.contains(node))) added.add(node);
      }
      if (!n || n > FOLD_MOST) return;
      const parts = [...added].filter((a) => { for (let p = a.parentElement; p && p !== el; p = p.parentElement) if (added.has(p)) return false; return true; });
      for (const p of parts) from.stood.delete(p);
      noPassingBar(from.fold, el, fit);
      if (rose && stood) carryCard(from.fold, stood);
      afterUnfold({ ...from, open: parts.length > 0 }, parts);
    };
    const seen = new MutationObserver(answer);
    const press = (ev: MouseEvent) => {
      const at = heading(ev.target);
      was = null;
      if (!at || sbDrag.peek()) return;
      const from = beforeUnfold(at, false);
      if (!from) return;
      // What a press closes can stand above it (another group, open until now): the heading goes up with what it holds.
      const r = at.getBoundingClientRect();
      if (motionLevel() === "full") from.stood.set(at, { x: r.left, y: r.top, h: r.height });
      was = { from, view: shown.current, fit: fitting(at, el) };
      seen.observe(el, { childList: true, subtree: true });
      // Only what this press draws at once is its answer: a row that comes later came by itself, or is the list's to move.
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => { answer(seen.takeRecords()); seen.disconnect(); was = null; });
    };
    el.addEventListener("click", press, true);
    return () => { cancelAnimationFrame(raf); seen.disconnect(); el.removeEventListener("click", press, true); };
  }, []);
}

/** How long the view's highlight is under way at most, should the browser never say that it arrived. */
const GLIDE_TIDY_MS = 400;

/**
 * The highlight of a row of choices (Day, Groups, Tabs) goes from the choice it was on to the one just made, as the kit's segments do.
 * The chosen button is lit by its own style in every theme; for the way there a copy of that light travels under the words, and the
 * button puts its own on when it lands.
 */
export function useChoiceGlide(row: RefObject<HTMLElement>, choice: string): void {
  const last = useRef<{ choice: string; x: number; w: number } | null>(null);
  const end = useRef<() => void>();
  useLayoutEffect(() => {
    const box = row.current, on = box?.querySelector<HTMLElement>('[aria-checked="true"]');
    if (!box || !on) { last.current = null; return; }
    const was = last.current;
    // While it is under way it goes on from where it is drawn.
    const drawn = box.querySelector<HTMLElement>(":scope > .th-glide")?.getBoundingClientRect(), at = box.getBoundingClientRect().left;
    const from = drawn && was?.choice !== choice ? { x: drawn.left - at, w: drawn.width } : was;
    const to = { choice, x: on.offsetLeft, w: on.offsetWidth };
    last.current = to;
    if (!from || was?.choice === choice) return;
    end.current?.();
    if (motionLevel() !== "full" || !personActed() || !from.w || !to.w || typeof box.animate !== "function") return;
    const cs = getComputedStyle(on), light = document.createElement("i");
    light.className = "th-glide";
    light.setAttribute("aria-hidden", "true");
    Object.assign(light.style, { left: `${to.x}px`, top: `${on.offsetTop}px`, width: `${to.w}px`, height: `${on.offsetHeight}px`, background: cs.background, boxShadow: cs.boxShadow, borderRadius: cs.borderRadius });
    box.appendChild(light);
    box.dataset.gliding = "";
    const done = () => { clearTimeout(timer); light.remove(); delete box.dataset.gliding; end.current = undefined; };
    const timer = setTimeout(done, GLIDE_TIDY_MS);
    end.current = done;
    try {
      const go = light.animate([{ left: `${from.x}px`, width: `${from.w}px` }, { left: `${to.x}px`, width: `${to.w}px` }], { duration: msOf(cs, "--dur-layout", 140), easing: cs.getPropertyValue("--ease").trim() || "ease-out" });
      go.onfinish = done;
      go.oncancel = done;
    } catch { done(); }
  });
  useLayoutEffect(() => () => end.current?.(), []);
}
