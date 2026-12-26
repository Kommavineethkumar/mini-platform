// Photos of papers to a PDF (Labs): one page on its card, and dragging cards into order.
import type { ComponentChildren, RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Icon, IconButton, personActed, SETTLE_SM, settle, useFlip, useListMotion } from "@mini/kit";
import { MAX_PICTURE_BYTES } from "../previews/pictures";
import { usePicture } from "../previews/usePicture";
import type { Page } from "./plan";

export interface Shown { photo: string; w: number; h: number; page?: { url: string; w: number; h: number } }

/** A page on its card, wherever pages are put in order: the page itself, large, and a quiet line under it. */
export function Card({ id, title, label, look, blank, failed, done, still, disabled, held, onPress, onEnter, onOut, onMove, corner, under, facts, button }: {
  id: string; title: string; label: string; look: { url: string; w: number; h: number; photo?: boolean } | undefined;
  /** What stands there while there is no picture of it. */ blank: ComponentChildren; failed?: boolean; done?: boolean;
  /** Nothing can be changed now. */ still: boolean; disabled: boolean; held: boolean;
  onPress: (e: MouseEvent) => void; /** Enter, when it does something else than a press. */ onEnter?: () => void; onOut: () => void;
  /** One place on or back, with Shift and an arrow. */ onMove: (by: 1 | -1) => void;
  corner?: ComponentChildren; under: ComponentChildren; /** More said on the card, and on its button. */ facts?: Record<string, string | undefined>; button?: Record<string, unknown>;
}) {
  const keys = (e: KeyboardEvent) => {
    if (still || e.altKey || e.ctrlKey || e.metaKey) return;
    const by = e.shiftKey ? ({ ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 } as Record<string, 1 | -1>)[e.key] : undefined;
    if (by) { e.preventDefault(); onMove(by); } else if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); onOut(); } else if (e.key === "Enter" && onEnter) { e.preventDefault(); onEnter(); }
  };
  return <li class="papers-card" data-flip-key={id} data-held={held ? "" : undefined} {...facts}>
    <button type="button" class="papers-page" title={title} disabled={disabled} onClick={onPress} onKeyDown={keys} aria-keyshortcuts="Shift+ArrowLeft Shift+ArrowRight Delete" aria-label={label} {...button}>
      {look ? <img src={look.url} alt="" draggable={false} data-photo={look.photo ? "" : undefined} style={{ aspectRatio: `${look.w} / ${look.h}` }} /> : <span class="papers-blank" data-failed={failed ? "" : undefined}>{blank}</span>}
      {corner}
      {done && <span class="papers-done"><Icon name="check" size={13} /></span>}
    </button>
    <div class="papers-under" data-failed={failed ? "" : undefined}>{under}</div>
  </li>;
}

export function PageCard({ page, at, number, total, shown, before, still, held, done, onOpen, onTurn, onOut, onMove }: {
  page: Page; at: number; /** Which page of the PDF it will be; none for a photo that could not be opened. */ number: number | undefined; total: number; shown: Shown | undefined;
  /** Show the photo as it was taken. */
  before: boolean;
  /** The PDF is being made: nothing can be changed. */
  still: boolean;
  held: boolean; done: boolean;
  onOpen: () => void; onTurn: () => void; onOut: () => void; onMove: (to: number) => void;
}) {
  const failed = page.state === "failed", picture = before || !shown?.page ? shown && { url: shown.photo, w: shown.w, h: shown.h } : shown.page;
  const whole = page.state === "ready" && !page.found && page.setup.quad[0].x === 0 && page.setup.quad[2].x === 1;
  return <Card id={page.path} title={page.name} label={number ? `Page ${number} of ${total}, ${page.name}. Set its corners` : `${page.name} could not be opened`} look={picture && { ...picture, photo: before || !shown?.page }}
    blank={failed ? <Icon name="warn" size={18} /> : <i class="mini-skel" />} failed={failed} done={done} still={still} disabled={still || page.state !== "ready"} held={held} onPress={onOpen} onOut={onOut} onMove={(by) => onMove(at + by)} under={<>
      {number && <span class="papers-number num">{number}</span>}
      <span class="papers-note">{failed ? page.why : whole ? "Whole photo" : ""}</span>
      {!still && <>{!failed && page.state === "ready" && <IconButton icon="rotate-right" size={14} label={`Turn page ${number}`} onClick={onTurn} />}
        <IconButton icon="x" size={14} label={number ? `Leave page ${number} out` : `Leave ${page.name} out`} onClick={onOut} /></>}
    </>} />;
}

/** A photo that is not in the PDF, small: its name alone (IMG_2033) does not say which one it is. */
export function OutPhoto({ page, photo, disabled, onAdd }: { page: Page; photo: string | undefined; disabled: boolean; onAdd: () => void }) {
  const [state, undrawable] = usePicture(photo || page.size > MAX_PICTURE_BYTES ? null : page.path, page.size, { small: true }), url = photo ?? (state.kind === "ready" ? state.url : undefined);
  return <li data-flip-key={page.path}><button type="button" class="papers-add" title={page.name} disabled={disabled} aria-label={`Add ${page.name}`} onClick={onAdd}>
    {url ? <img src={url} alt="" draggable={false} onError={undrawable} /> : <Icon name="image" size={18} />}
    <span><Icon name="plus" size={12} /></span>
  </button></li>;
}

export interface LeftOutMotion { box: RefObject<HTMLElement>; list: RefObject<HTMLUListElement> }

/**
 * The strip of pages left out comes with the first and goes with the last, and it follows the pages above it as they take another row.
 * Called by the sheet itself, whose render still finds the old pages in place. `still`: they come by themselves.
 */
export function useLeftOut(ids: readonly string[], still = false): LeftOutMotion {
  const box = useRef<HTMLElement>(null), list = useRef<HTMLUListElement>(null), some = ids.length > 0, had = useRef(some);
  useListMotion(list, ids, { still });
  useLayoutEffect(() => {
    if (had.current === some) return;
    had.current = some;
    if (box.current && !still && personActed()) settle(box.current, SETTLE_SM);
  }, [some]);
  return { box, list };
}

/** The pages that are left out, small, under the ones that go in. */
export function LeftOut({ motion, label, title, says, some, children }: { motion: LeftOutMotion; label: string; title: string; says: string; some: boolean; children: ComponentChildren }) {
  return some ? <section ref={motion.box} class="papers-out" aria-label={label}><h3>{title}<span>{says}</span></h3><ul ref={motion.list}>{children}</ul></section> : null;
}

/** How far the pointer goes before a press becomes a drag. */
const SLIP = 5;

/** Drag a card and the others make room as it passes. `onMove` hears each new place, so letting go only ends the drag. */
export function usePageDrag(list: RefObject<HTMLElement>, keys: readonly string[], onMove: (key: string, to: number) => void) {
  const [held, setHeld] = useState<string>();
  const grab = useRef<{ key: string; pointer: number; x: number; y: number; dx: number; dy: number; going: boolean }>(), point = useRef({ x: 0, y: 0 }), dropped = useRef(0), order = useRef({ keys, onMove });
  order.current = { keys, onMove };
  // The card in the hand is where the pointer is, so only the others travel to their places.
  useFlip(keys, list, { selector: "[data-flip-key]:not([data-held])" });
  const card = (key: string) => [...list.current?.querySelectorAll<HTMLElement>("[data-flip-key]") ?? []].find((el) => el.dataset.flipKey === key);
  /** The held card stays under the pointer, whichever place in the list it has by now. */
  const follow = () => {
    const now = grab.current, el = now?.going ? card(now.key) : undefined;
    if (!now || !el) return;
    el.style.transition = "none";
    el.style.transform = "none";
    const box = el.getBoundingClientRect();
    el.style.transform = `translate(${point.current.x - now.dx - box.left}px, ${point.current.y - now.dy - box.top}px)`;
  };
  useLayoutEffect(follow);
  const end = () => {
    const now = grab.current;
    grab.current = undefined;
    if (!now?.going) return;
    dropped.current = Date.now();
    const el = card(now.key);
    if (el) {
      el.style.transition = "transform var(--dur-layout) var(--ease)";
      el.style.transform = "";
      setTimeout(() => { if (grab.current?.key !== now.key) el.style.transition = ""; }, 300);
    }
    setHeld(undefined);
  };
  useEffect(() => {
    const move = (e: PointerEvent) => {
      const now = grab.current;
      if (!now || e.pointerId !== now.pointer) return;
      point.current = { x: e.clientX, y: e.clientY };
      if (!now.going) {
        if (Math.hypot(e.clientX - now.x, e.clientY - now.y) < SLIP) return;
        now.going = true;
        setHeld(now.key);
      }
      e.preventDefault();
      const scroller = list.current?.closest<HTMLElement>(".db"), view = scroller?.getBoundingClientRect();
      if (scroller && view) { if (e.clientY < view.top + 28) scroller.scrollTop -= 14; else if (e.clientY > view.bottom - 28) scroller.scrollTop += 14; }
      const { keys: all, onMove: go } = order.current;
      const over = all.findIndex((key) => { if (key === now.key) return false; const box = card(key)?.getBoundingClientRect(); return !!box && e.clientX > box.left + box.width * 0.2 && e.clientX < box.right - box.width * 0.2 && e.clientY > box.top && e.clientY < box.bottom; });
      if (over >= 0) go(now.key, over);
      follow();
    };
    const cancel = (e: KeyboardEvent) => { if (e.key === "Escape" && grab.current?.going) { e.preventDefault(); e.stopPropagation(); end(); } };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    window.addEventListener("keydown", cancel, true);
    return () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", end); window.removeEventListener("pointercancel", end); window.removeEventListener("keydown", cancel, true); };
  }, []);
  return {
    held,
    /** The press that ended a drag is no press on the page. */
    justDropped: () => Date.now() - dropped.current < 250,
    on: {
      onPointerDown: (e: PointerEvent) => {
        const page = e.target instanceof Element ? e.target.closest<HTMLElement>(".papers-page") : null, el = page?.closest<HTMLElement>("[data-flip-key]"), key = el?.dataset.flipKey;
        if (!el || !key || e.button !== 0 || (page as HTMLButtonElement).disabled || order.current.keys.length < 2) return;
        const box = el.getBoundingClientRect();
        grab.current = { key, pointer: e.pointerId, x: e.clientX, y: e.clientY, dx: e.clientX - box.left, dy: e.clientY - box.top, going: false };
      },
    },
  };
}
