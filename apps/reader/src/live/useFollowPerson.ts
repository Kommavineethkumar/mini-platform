// Following a teammate through a review: this window goes to the page they are on, and nothing is ever sent to them. It
// stops the moment the person reads on their own (a scroll, a page turn, a jump), on Escape, on Stop, and when the
// teammate leaves. When they are on another revision the page stays where it is and the strip says where they are.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { pageHere, type Reader } from "./people";
import type { Connection } from "./useLiveReview";

export interface Following { id: string; name: string; waiting: string }
export interface FollowPerson { on: Following | null; start(person: Reader): void; stop(): void }

/** A person who drops out for a moment (their window reloads, a connection blinks) is still followed when they are back. */
const LEFT_MS = 5_000;
const SCROLL_KEYS = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "]);

export function useFollowPerson(p: {
  people: readonly Reader[];
  connection: Connection;
  /** Changes with the document and the revision: following never goes over to another one. */
  visit: string;
  revision: number;
  page: number;
  pages: number;
  /** The Reader's count of jumps, and the page it is on now. */
  jumps(): number;
  now(): number;
  go(page: number): void;
  stage: { current: HTMLElement | null };
  /** True while a page can change with no jump, as when a match is chosen in Find. */
  loose: boolean;
  /** No strip can show (a presentation): following ends. */
  covered: boolean;
  say(text: string): void;
}): FollowPerson {
  const [who, setWho] = useState<{ id: string; name: string; visit: string } | null>(null);
  const latest = useRef(p);
  latest.current = p;
  const mine = useRef({ jump: -1, page: 0 });
  const on = who && who.visit === p.visit && p.connection !== "off" && !p.covered ? who : null;
  const person = on ? p.people.find((x) => x.id === on.id) : undefined;
  const target = person ? pageHere(person, p.revision, p.pages) : null;
  const active = useRef(on);
  active.current = on;

  const end = useCallback((words?: string) => {
    const was = active.current;
    active.current = null;
    setWho(null);
    if (was && words) latest.current.say(words);
  }, []);
  const stop = useCallback(() => { if (active.current) end(`Stopped following ${active.current.name}`); }, [end]);

  const go = (page: number) => {
    if (latest.current.now() !== page) latest.current.go(page);
    mine.current = { jump: latest.current.jumps(), page };
  };
  const start = (next: Reader) => {
    const page = pageHere(next, p.revision, p.pages);
    if (page === null) return;
    go(page);
    setWho({ id: next.id, name: next.name, visit: p.visit });
    p.say(`Following ${next.name}. Scroll, turn a page or press Escape to stop.`);
  };

  // A room that closes, another document or a presentation ends it for good: it does not start again by itself.
  useLayoutEffect(() => { if (who && !on) end(); }, [who, on, end]);

  // Their page changed. Only that moves this window; this window's own page is read, never chased.
  useLayoutEffect(() => { if (on && target !== null) go(target); }, [on?.id, target]);

  // A jump that is not ours is the person reading on their own. One to the same page (the view changed) is not.
  useLayoutEffect(() => {
    const jump = p.jumps();
    if (!on || jump === mine.current.jump) return;
    if (p.now() === mine.current.page) mine.current.jump = jump;
    else stop();
  });
  useLayoutEffect(() => { if (on && p.loose && p.page !== mine.current.page && target !== null) stop(); }, [p.page]);

  useEffect(() => {
    if (!on || person || p.connection !== "live") return;
    const t = setTimeout(() => end(`${on.name} has left. Stopped following.`), LEFT_MS);
    return () => clearTimeout(t);
  }, [on, !person, p.connection, end]);

  useEffect(() => {
    const stage = p.stage.current;
    if (!on || !stage) return;
    const win = stage.ownerDocument.defaultView ?? window;
    let held = false;
    // A pinch or a zoom with the wheel keeps the page: still following.
    const wheel = (e: WheelEvent) => { if (!e.ctrlKey && !e.metaKey) stop(); };
    const touch = (e: TouchEvent) => { if (e.touches.length < 2) stop(); };
    const down = () => { held = true; };
    const up = () => { held = false; };
    // The scrollbar, or a page dragged with the hand tool.
    const scroll = () => { if (held) stop(); };
    const keys = (e: KeyboardEvent) => {
      if (!SCROLL_KEYS.has(e.key) || e.altKey || !(e.target instanceof win.Element) || !stage.contains(e.target)) return;
      if (e.key === " " && e.target.closest("button, a, input, textarea, select")) return;
      stop();
    };
    stage.addEventListener("wheel", wheel, { passive: true });
    stage.addEventListener("touchmove", touch, { passive: true });
    stage.addEventListener("pointerdown", down);
    stage.addEventListener("scroll", scroll, { passive: true });
    win.addEventListener("pointerup", up);
    win.addEventListener("pointercancel", up);
    win.addEventListener("keydown", keys, true);
    return () => {
      stage.removeEventListener("wheel", wheel);
      stage.removeEventListener("touchmove", touch);
      stage.removeEventListener("pointerdown", down);
      stage.removeEventListener("scroll", scroll);
      win.removeEventListener("pointerup", up);
      win.removeEventListener("pointercancel", up);
      win.removeEventListener("keydown", keys, true);
    };
  }, [on?.id, on?.visit, stop]);

  const waiting = !on ? "" : p.connection === "offline" ? "Not connected right now."
    : person && target === null ? (person.place.revision === p.revision ? "" : `On revision ${person.place.revision}. You are on revision ${p.revision}.`) : "";
  return { on: on && { id: on.id, name: on.name, waiting }, start, stop };
}
