// Since you last looked: the one line above the check-ins, and the steps through what is new that take its place. See catchUp.ts.
import type { RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import { Button, IconButton, LinkButton, reducedMotion } from "@mini/kit";
import { newsLine, stopWords } from "./catchUp";
import type { CatchUp } from "./useCatchUp";

/** On the screen for this long, and the line was seen. */
export const LINE_SEEN_MS = 1500;
export const NEW_WORDS = "New since you looked";

/** `root`: the list of check-ins. `onStep`: another check-in is shown, so nothing may hide it. */
export function CatchUpLine({ catching, visible, root, onStep }: { catching: CatchUp; visible: boolean; root: RefObject<HTMLElement>; onStep(): void }) {
  const { news, walk } = catching, box = useRef<HTMLElement>(null), seen = useRef(catching.seen);
  seen.current = catching.seen;
  const shows = !!news && visible;
  useEffect(() => {
    if (!shows || !box.current) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = (on: boolean) => { clearTimeout(timer); if (on) timer = setTimeout(() => seen.current(), LINE_SEEN_MS); };
    if (typeof IntersectionObserver !== "function") { arm(true); return () => clearTimeout(timer); }
    const watch = new IntersectionObserver(all => arm(!!all.at(-1)?.isIntersecting));
    watch.observe(box.current);
    return () => { clearTimeout(timer); watch.disconnect(); };
  }, [shows]);

  const stop = walk?.news.stops[walk.at], last = !!walk && walk.at === walk.news.stops.length - 1;
  const entry = (id: string | undefined) => [...root.current?.querySelectorAll<HTMLElement>("[data-row]") ?? []].find(e => e.dataset.row === id);
  // The keyboard stays on Next, which is Done at the last one, so one key takes them through.
  const walking = !!walk;
  useLayoutEffect(() => { if (walking) box.current?.querySelector<HTMLElement>(".since-next")?.focus({ preventScroll: true }); }, [walking]);
  // Back at the first one, the button that was pressed is off.
  useLayoutEffect(() => {
    const on = document.activeElement;
    if (on instanceof HTMLButtonElement && on.disabled && box.current?.contains(on)) box.current.querySelector<HTMLElement>(".since-next")?.focus({ preventScroll: true });
  }, [walk?.at]);
  useEffect(() => { entry(stop?.id)?.scrollIntoView?.({ block: "start", behavior: reducedMotion() ? "auto" : "smooth" }); }, [stop?.id]);
  const go = (at: number) => { onStep(); catching.go(at); };
  const end = () => {
    // On from where they are: the check-in they were at has the keyboard, its Reply comes next.
    const at = entry(stop?.id);
    catching.end();
    if (at) { at.tabIndex = -1; at.focus({ preventScroll: true }); }
  };
  const done = useRef(end);
  done.current = end;
  useEffect(() => {
    if (!walking) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return;
      if ((e.target instanceof Element && e.target.closest("input, textarea, select, [role=dialog], [role=menu]")) || document.querySelector('[role="dialog"], [role="menu"]')) return;
      e.preventDefault();
      done.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [walking]);

  const now = Date.now(), said = news ? newsLine(news, catching.since, now) : "";
  if (walk && stop) return <section class="since-steps" ref={box} aria-label={NEW_WORDS} key="steps">
    <p class="since-stop"><strong dir="auto">{stop.name}</strong> <span class="muted">{stopWords(stop, now)}</span></p>
    <span class="sr-only" role="status">{`${stop.name}: ${stopWords(stop, now)}.${walk.news.stops.length > 1 ? ` ${walk.at + 1} of ${walk.news.stops.length}` : ""}`}</span>
    <div class="since-go">
      {walk.news.stops.length > 1 && <><span class="muted since-count" aria-hidden="true">{walk.at + 1} of {walk.news.stops.length}</span>
        <IconButton icon="left" label="Back" disabled={walk.at === 0} onClick={() => go(walk.at - 1)} /></>}
      {!last && <LinkButton tone="muted" onClick={end}>Done</LinkButton>}
      <Button size="sm" class="since-next" onClick={() => { if (last) end(); else go(walk.at + 1); }}>{last ? "Done" : "Next"}</Button>
    </div>
  </section>;
  return news ? <div class="round-line since-line" ref={box as RefObject<HTMLDivElement>} key="line">
    <p><span role="status">{said}</span> <LinkButton onClick={() => go(0)}>Show me</LinkButton></p>
    <IconButton icon="x" size={14} label="Dismiss what is new" onClick={catching.end} />
  </div> : null;
}

/** On a check-in that came since they last looked, for this visit. */
export const NewMark = () => <span class="since-new">{NEW_WORDS}</span>;
