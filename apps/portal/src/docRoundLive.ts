// A document's review while people look at it: what a teammate answers, asks or shares comes in by itself, and the page stays where
// it is under whoever is reading or typing.
//
// The Portal tells of a change to the round (Reader's shared room), of a new revision (a shared snapshot) and of tasks. It says
// nothing when a note or a reply is written, so an open review is also read again every little while, and only while it is in view.
import { useCallback, useEffect, useRef, type MutableRef } from "preact/hooks";
import type { MiniEvent } from "@mini/types";
import { LOOKS_ROOM } from "./docRound";
import type { ReviewTeam } from "./docRoundApi";
import { mini } from "./host";
import { withFreshPortalReads } from "./portal";
import { bare } from "./util";

/** A burst of changes is one read. */
const SOON_MS = 400;
/** How often the notes of the open review are read again. */
export const NOTES_MS = 20_000;

/** The project whose documents an event is about, or null for any other news. */
export function roundNews(e: Partial<MiniEvent> | undefined, account: string, org: string): string | null {
  if (e?.action !== "collab.ops" || e.targetId !== `dev.mini.reader/${LOOKS_ROOM}` || (e.account && e.account !== account) || bare(String(e.orgId ?? "")) !== bare(org)) return null;
  return typeof e.projectId === "string" ? bare(e.projectId) : null;
}
const scopesIn = (e: Event): readonly unknown[] => { const s = (e as CustomEvent<{ scopes?: unknown } | undefined>).detail?.scopes; return Array.isArray(s) ? s : []; };

/** Runs `hear` with the projects whose reviews changed (null: any of them may have), together and only in view. */
export function useRoundNews(at: { account: string; org: string } | undefined, hear: (projects: ReadonlySet<string> | null) => void): void {
  const ref = useRef(hear);
  ref.current = hear;
  useEffect(() => {
    if (!at) return;
    let timer: ReturnType<typeof setTimeout> | undefined, all = false, some = new Set<string>();
    const tell = () => {
      timer = undefined;
      if (mini.visible === false || !(all || some.size)) return;
      const news = all ? null : some;
      all = false; some = new Set();
      ref.current(news);
    };
    const wait = (project: string | null) => { if (project) some.add(project); else all = true; timer ??= setTimeout(tell, SOON_MS); };
    const offs: ((() => void) | undefined)[] = [];
    try {
      offs.push(mini.on?.("portal.event", (e) => { const p = roundNews(e, at.account, at.org); if (p) wait(p); }));
      offs.push(mini.onActive?.((on) => { if (on) tell(); }));
    } catch { /* outside the shell nothing is told */ }
    const changed = (e: Event) => { if (scopesIn(e).includes("snapshots")) wait(null); };
    window.addEventListener("mini:portal.invalidate", changed);
    return () => { clearTimeout(timer); window.removeEventListener("mini:portal.invalidate", changed); for (const off of offs) off?.(); };
  }, [at?.account, at?.org]);
}

/** Reads one part again and hands back what puts it on the page, or nothing when it is as it was. */
export type Peek = (what: "all" | "notes" | "tasks") => Promise<(() => void) | undefined>;
export type Peeks = MutableRef<Set<Peek>>;
/** Adds a part to what is read again while it is on the page. */
export function usePeek(peeks: Peeks | undefined, peek: Peek, on = true): void {
  const ref = useRef(peek);
  ref.current = peek;
  useEffect(() => {
    if (!peeks || !on) return;
    const mine: Peek = (what) => ref.current(what);
    peeks.current.add(mine);
    return () => { peeks.current.delete(mine); };
  }, [peeks, on]);
}
/** A quiet read for a `useResource`: a failure changes nothing, and what was read or sent meanwhile wins. */
export async function again<T>(res: { data?: T | undefined; captureSet: () => (v: T) => void }, read: () => Promise<T>): Promise<(() => void) | undefined> {
  const put = res.captureSet(), was = JSON.stringify(res.data);
  const now = await read();
  return JSON.stringify(now) === was ? undefined : () => put(now);
}

/** Keeps the reviews of a project current: everything on news and on coming back, the open one's notes also in between. */
export function useReviewLive(team: ReviewTeam | undefined, open: boolean, box: MutableRef<HTMLElement | null>): { peeks: Peeks; look: (what?: Parameters<Peek>[0]) => Promise<void> } {
  const peeks = useRef(new Set<Peek>()), running = useRef(false), next = useRef<Parameters<Peek>[0]>();
  const look = useCallback(async (what: Parameters<Peek>[0] = "all") => {
    if (running.current) { if (what !== "notes" && next.current !== "all") next.current = what; return; }
    running.current = true;
    try {
      // All of it is read before any of it is shown, so no part speaks of a revision that another does not know yet.
      const news = (await withFreshPortalReads(() => Promise.all([...peeks.current].map((p) => p(what).catch(() => undefined))))).filter((f) => !!f);
      if (news.length) { holdPlace(box.current); for (const put of news) put?.(); }
    } finally {
      running.current = false;
      const then = next.current;
      next.current = undefined;
      if (then) void look(then);
    }
  }, []);
  useRoundNews(team, (projects) => { if (!projects || projects.has(bare(team?.project ?? ""))) void look(); });
  useEffect(() => {
    if (!team) return;
    const changed = (e: Event) => { if (scopesIn(e).includes("tasks")) void look("tasks"); };
    window.addEventListener("mini:portal.invalidate", changed);
    return () => window.removeEventListener("mini:portal.invalidate", changed);
  }, [!team]);
  // The parts of the page above the open review follow the same news, each in its own time.
  useEffect(() => {
    if (!team || !open) return;
    const hold = () => holdPlace(box.current);
    window.addEventListener("mini:portal.invalidate", hold);
    return () => window.removeEventListener("mini:portal.invalidate", hold);
  }, [!team, open]);
  useEffect(() => { if (team && open) return mini.activeInterval?.(() => void look("notes"), NOTES_MS, { resume: "never" }); }, [!team, open]);
  return { peeks, look };
}

// ---------------------------------------------------------------- the page stays where it is

const scrollerOf = (el: HTMLElement): HTMLElement | null => {
  for (let p = el.parentElement; p; p = p.parentElement) if (p.scrollHeight > p.clientHeight && /auto|scroll/.test(getComputedStyle(p).overflowY)) return p;
  return document.scrollingElement as HTMLElement | null;
};
/** Long enough for what is read after the first change, like what is different in a new revision. */
const HOLD_MS = 2500;
let release: (() => void) | undefined, settleNow: (() => void) | undefined;

/**
 * Call it just before the page changes by itself: what the person types in, or else what is in the middle of what they see, stays at
 * its place on the screen while things come in above it. Ends when they scroll or press, and after a moment.
 */
export function holdPlace(box: HTMLElement | null): void {
  settleNow?.();
  release?.();
  const scroller = box && scrollerOf(box);
  if (!box || !scroller || typeof ResizeObserver === "undefined") return;
  const top = Math.max(0, scroller.getBoundingClientRect().top), bottom = Math.min(innerHeight, scroller.getBoundingClientRect().top + scroller.clientHeight), middle = (top + bottom) / 2;
  const inView = (el: Element) => { const r = el.getBoundingClientRect(); return r.height > 0 && r.bottom > top && r.top < bottom; };
  const focused = document.activeElement;
  const typing = focused instanceof HTMLElement && focused !== document.body && scroller.contains(focused) && inView(focused) ? focused : undefined;
  const off = (el: Element) => { const r = el.getBoundingClientRect(); return Math.abs((r.top + r.bottom) / 2 - middle); };
  // The nearest first: the first may be gone when the change is drawn.
  const kept = [...(typing ? [typing] : []), ...[...box.querySelectorAll("p, h4, li > div, blockquote, button, textarea")].filter(inView).sort((a, b) => off(a) - off(b)).slice(0, 12)]
    .map((el) => ({ el, y: el.getBoundingClientRect().top }));
  if (!kept.length) return;
  let at = scroller.scrollTop;
  const settle = () => {
    if (Math.abs(scroller.scrollTop - at) > 1) { release?.(); return; }
    const mark = kept.find((k) => k.el.isConnected);
    const moved = mark ? mark.el.getBoundingClientRect().top - mark.y : 0;
    if (Math.abs(moved) >= 1) scroller.scrollTop += moved;
    at = scroller.scrollTop;
  };
  const watch = new ResizeObserver(settle);
  watch.observe(box);
  for (const part of scroller.children) watch.observe(part);
  const end = () => release?.(), timer = setTimeout(end, HOLD_MS), presses = ["wheel", "touchmove", "pointerdown"] as const;
  for (const p of presses) addEventListener(p, end, { passive: true, capture: true });
  settleNow = settle;
  release = () => {
    release = settleNow = undefined;
    clearTimeout(timer); watch.disconnect();
    for (const p of presses) removeEventListener(p, end, { capture: true });
  };
}
