// Where your notes quote this PDF (Labs: `labsEchoes`): the slip that folds open from a bracket, with what the person wrote about
// those words and the way to the note. It follows its bracket as the page scrolls. It stands outside the document's own region and
// its words cannot be selected, so they never pass for words of the PDF (switch.ts, `slipSelected`).
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, IconButton } from "@mini/kit";
import { KEYS } from "./Brackets";
import type { Mark } from "./model";
import { areaOf, slipPlace, slipWidth, type Rect, type SlipPlace } from "./place";

/** How it was opened: by resting on the bracket, by a press, or from More, before the page is even there. */
export type How = "rest" | "press" | "step";
export interface Opened { marks: readonly Mark[]; at: number; how: How; /** The keyboard goes to the slip. */ focus: boolean; n: number }

export interface SlipProps {
  open: Opened;
  root: { current: HTMLElement | null };
  stage: { current: HTMLElement | null };
  /** Called when brackets were drawn or moved. */
  follow: { current: (() => void) | null };
  onTurn(at: number): void;
  onNote(mark: Mark): void;
  /** `refocus`: hand the keyboard back to where it came from. */
  onClose(refocus: boolean): void;
  /** The pointer is on the slip, or has left it. */
  onPointer(inside: boolean): void;
}

/** The bracket that stands for `key` now. */
export const bracketFor = (root: HTMLElement | null, key: string): HTMLElement | null =>
  [...root?.querySelectorAll<HTMLElement>(`[${KEYS}]`) ?? []].find((el) => el.getAttribute(KEYS)?.split(" ").includes(key)) ?? null;

const rectOf = (el: Element): Rect => { const b = el.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height }; };

export function Slip({ open, root, stage, follow, onTurn, onNote, onClose, onPointer }: SlipProps) {
  const { marks, how } = open, mark = marks[open.at] ?? (marks[0] as Mark), { echo } = mark, many = marks.length > 1;
  const slip = useRef<HTMLDivElement>(null), shown = useRef(false);
  const [place, setPlace] = useState<SlipPlace | null>(null);
  const now = useRef({ onClose });
  now.current = { onClose };

  const measure = useCallback(() => {
    const el = slip.current, r = root.current, st = stage.current;
    if (!el || !r || !st) return;
    const from = bracketFor(r, echo.key), area = areaOf(r, st), b = from && rectOf(from);
    const seen = !!b && b.y + b.h > area.y && b.y < area.y + area.h;
    if (!b || !seen) {
      // From More the page may still be on its way. Otherwise the bracket has gone from sight, and its slip with it.
      if (shown.current || how !== "step") now.current.onClose(false);
      return;
    }
    const tick = from.dataset.tick !== undefined, { w } = slipWidth(b, tick, area);
    el.style.width = `${w}px`;
    const to = slipPlace(b, tick, el.offsetHeight, area), o = r.getBoundingClientRect();
    shown.current = true;
    setPlace({ ...to, x: to.x - o.left, y: to.y - o.top });
  }, [echo.key, how]);

  useLayoutEffect(() => { measure(); }, [measure, open.n]);
  useEffect(() => {
    const el = stage.current;
    let raf = 0;
    const later = () => { raf ||= requestAnimationFrame(() => { raf = 0; measure(); }); };
    follow.current = later;
    el?.addEventListener("scroll", later, { passive: true });
    window.addEventListener("resize", later);
    return () => {
      cancelAnimationFrame(raf);
      if (follow.current === later) follow.current = null;
      el?.removeEventListener("scroll", later);
      window.removeEventListener("resize", later);
    };
  }, [measure]);

  // The bracket says that its slip is open, and stays drawn darker while it is.
  const there = place !== null;
  useEffect(() => {
    const el = there ? bracketFor(root.current, echo.key) : null;
    el?.setAttribute("aria-expanded", "true");
    return () => { el?.setAttribute("aria-expanded", "false"); };
  }, [there, echo.key, open.n]);
  useEffect(() => { if (there && open.focus) slip.current?.focus({ preventScroll: true }); }, [there, open.n]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); now.current.onClose(true); }
    };
    const down = (e: Event) => {
      const t = e.target;
      if (t instanceof Element && (slip.current?.contains(t) || t.closest(`[${KEYS}]`))) return;
      now.current.onClose(false);
    };
    window.addEventListener("keydown", key, true);
    window.addEventListener("pointerdown", down, true);
    return () => { window.removeEventListener("keydown", key, true); window.removeEventListener("pointerdown", down, true); };
  }, []);

  const turn = (by: number) => onTurn((open.at + by + marks.length) % marks.length);
  return (
    <div ref={slip} class="echo-slip" role="dialog" aria-label={`Your note “${echo.title}”`} tabIndex={-1} data-lies={place?.kind} data-mini-region="note" data-mini-region-label="Your note"
      style={{ left: `${place?.x ?? 0}px`, top: `${place?.y ?? 0}px`, visibility: place ? undefined : "hidden" }}
      onPointerEnter={() => onPointer(true)} onPointerLeave={() => onPointer(false)}
      onFocusOut={(e) => { const to = e.relatedTarget; if (to instanceof Element && !slip.current?.contains(to) && !to.closest(`[${KEYS}]`)) onClose(false); }}>
      {/* By note, so that turning to another one says it anew. */}
      <div key={echo.key} class="echo-said" aria-live={many ? "polite" : undefined}>
        <p class="echo-title">{echo.title}</p>
        {echo.around ? <p class="echo-words">{echo.around}</p> : <p class="echo-more">{echo.quote ? "You kept these words without writing beside them." : "This note is about the page as a whole."}</p>}
        {echo.quote && mark.text === null && <p class="echo-more">The words it quotes are not on this page any more: “{echo.quote.length > 120 ? `${echo.quote.slice(0, 119).trimEnd()}…` : echo.quote}”</p>}
      </div>
      <div class="echo-foot">
        <Button size="sm" onClick={() => onNote(mark)}>Open the note</Button>
        {many && <div class="echo-turn">
          <IconButton icon="left" size={14} label="Previous note" onClick={() => turn(-1)} />
          <span>{open.at + 1} of {marks.length}</span>
          <IconButton icon="right" size={14} label="Next note" onClick={() => turn(1)} />
        </div>}
      </div>
    </div>
  );
}
