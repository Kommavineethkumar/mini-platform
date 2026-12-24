// Presentation: the frame around one page shown on its own, on a dark backdrop. It owns the keys that turn pages, the click,
// the page indicator and Exit button (which fade out of the way) and fullscreen; the page itself is its `children`, so
// App passes the same PageScroller the page view uses. Escape is not here: it stays in the key table, where App's `escape`
// command leaves the presentation before it does anything else.
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, reducedMotion, useKeepAllClear } from "@mini/kit";
import { mini } from "@mini/sdk";

export interface PresentationProps {
  page: number;
  pages: number;
  /** Asked to show `page` (always 1..pages, never the page already shown). */
  onGo(page: number): void;
  onExit(): void;
  children: ComponentChildren;
}

/** How long the controls stay after the last pointer move, press or handled key. */
export const FADE_MS = 2500;

const FORWARD = new Set(["ArrowRight", "ArrowDown", "PageDown", "Enter", " "]);
const BACK = new Set(["ArrowLeft", "ArrowUp", "PageUp"]);

/** The page a key asks for (possibly out of range), or undefined when it is not a page key. Space with Shift goes back. */
function target(e: KeyboardEvent, page: number, pages: number): number | undefined {
  if (e.key === "Home") return 1;
  if (e.key === "End") return pages;
  if (e.key === " " && e.shiftKey) return page - 1;
  if (FORWARD.has(e.key)) return page + 1;
  if (BACK.has(e.key)) return page - 1;
  return undefined;
}

const swallow = (p: unknown) => { void Promise.resolve(p).catch(() => {}); };

export function Presentation({ page, pages, onGo, onExit, children }: PresentationProps) {
  const root = useRef<HTMLDivElement>(null);
  const controls = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(true);
  const live = useRef({ page, pages, onGo, onExit });
  live.current = { page, pages, onGo, onExit };
  const leaving = useRef(false);
  const leave = () => {
    if (leaving.current) return;
    leaving.current = true;
    live.current.onExit();
  };
  const over = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();

  /** Starts the wait to hide the controls over; they stay while the pointer or focus is in them, and under reduced motion. */
  const arm = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      if (over.current || reducedMotion() || controls.current?.contains(root.current?.ownerDocument.activeElement ?? null)) return;
      setShown(false);
    }, FADE_MS);
  };
  const poke = () => { setShown(true); arm(); };
  const pokeRef = useRef(poke);
  pokeRef.current = poke;

  // The whole view is the show: a widget the person keeps on screen goes away until it ends (docs/CONTRACT.md § 5).
  useKeepAllClear(() => mini.ui);
  useEffect(() => {
    const el = root.current!;
    const bar = controls.current!;
    el.focus();
    arm();
    // The kit's Button takes no aria-keyshortcuts; Exit is the controls' one button.
    bar.querySelector("button")?.setAttribute("aria-keyshortcuts", "Escape");
    bar.addEventListener("focusin", poke);
    bar.addEventListener("focusout", arm);
    const onKey = (e: KeyboardEvent) => {
      if (leaving.current || e.defaultPrevented || e.isComposing || e.keyCode === 229 || e.ctrlKey || e.metaKey || e.altKey) return;
      const { page: p, pages: n, onGo: go } = live.current;
      const to = target(e, p, n);
      if (to === undefined) return;
      // Enter and Space press the Exit button, or follow a link, when that is what has focus.
      if ((e.key === "Enter" || e.key === " ") && (e.target as Element | null)?.closest?.("button, a, [role=link]")) return;
      e.preventDefault();
      pokeRef.current();
      if (to >= 1 && to <= n && to !== p) go(to);
    };
    window.addEventListener("keydown", onKey);

    // Fullscreen is asked for, never relied on: where it is missing or refused the presentation fills the pane instead.
    const doc = el.ownerDocument;
    let entered = false;
    if (doc.fullscreenEnabled && typeof el.requestFullscreen === "function") {
      try { swallow(el.requestFullscreen()); } catch { /* the pane it is */ }
    }
    const onFullscreen = () => {
      if (doc.fullscreenElement === el) entered = true;
      else if (entered) { entered = false; leave(); }
    };
    doc.addEventListener("fullscreenchange", onFullscreen);
    return () => {
      window.removeEventListener("keydown", onKey);
      bar.removeEventListener("focusin", poke);
      bar.removeEventListener("focusout", arm);
      doc.removeEventListener("fullscreenchange", onFullscreen);
      clearTimeout(timer.current);
      if (doc.fullscreenElement === el) { try { swallow(doc.exitFullscreen()); } catch { /* already out */ } }
    };
  }, []);

  const onClick = (e: MouseEvent) => {
    if (leaving.current || e.button !== 0) return;
    const t = e.target as Element | null;
    // Controls (including a failed page's Retry) and links act for themselves. Selecting text is not a page turn either.
    if (t?.closest?.(".present-controls, button, a, [role=link]")) return;
    if (window.getSelection()?.isCollapsed === false) return;
    const { page: p, pages: n, onGo: go } = live.current;
    if (p < n) go(p + 1);
  };

  return (
    <div ref={root} class="present" tabIndex={-1} role="group" aria-label="Presentation" data-mini-region="presentation" data-mini-region-label="Presentation"
      onClick={onClick} onPointerMove={poke} onPointerDown={poke}>
      <div class="present-page">{children}</div>
      <div ref={controls} class="present-controls" data-faded={shown ? undefined : "1"}
        onPointerEnter={() => { over.current = true; poke(); }} onPointerLeave={() => { over.current = false; arm(); }}
>
        <span class="present-page-no" aria-hidden="true">{page} / {pages}</span>
        <span class="sr-only" role="status">Page {page} of {pages}</span>
        <Button onClick={leave}>Exit</Button>
      </div>
    </div>
  );
}
