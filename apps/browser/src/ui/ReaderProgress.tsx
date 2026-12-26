import { useEffect, useRef, useState } from "preact/hooks";
import { reducedMotion } from "@mini/kit";
import { minutesLeft, readProgress } from "./reader-progress";
import "./ReaderProgress.css";

/**
 * A thin line across the top of the Reader that fills as the article is read, and a "Back to top" pill once the reader is
 * more than a screen down, with a quiet "N min left" beside it. The lane is the width the row has to itself; where the article
 * leaves no margin for the pill, the row becomes a plain strip across it (ReaderProgress.css). Follows `target`'s scroll.
 */
export function ReaderProgress({ target, minutes, focusStart }: { target(): HTMLElement | null; minutes?: number; focusStart(): void }) {
  const bar = useRef<HTMLDivElement>(null);
  const fill = useRef<HTMLDivElement>(null);
  const [down, setDown] = useState(false);
  const [left, setLeft] = useState(0);
  useEffect(() => {
    const el = target();
    if (!el) return;
    let frame = 0;
    const draw = () => {
      frame = 0;
      const p = readProgress(el.scrollTop, el.scrollHeight, el.clientHeight);
      const pct = Math.round(p * 100);
      fill.current?.style.setProperty("transform", `scaleX(${p})`);
      bar.current?.setAttribute("aria-valuenow", String(pct));
      const mins = minutesLeft(p, minutes);
      bar.current?.setAttribute("aria-valuetext", mins ? `${pct}% read, ${mins} min left` : `${pct}% read`);
      setDown(el.scrollTop > el.clientHeight);
      setLeft(mins);
    };
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(draw); };
    draw();
    el.addEventListener("scroll", onScroll, { passive: true });
    const resize = typeof ResizeObserver === "function" ? new ResizeObserver(onScroll) : null;
    resize?.observe(el);
    if (el.firstElementChild) resize?.observe(el.firstElementChild);
    return () => {
      el.removeEventListener("scroll", onScroll);
      resize?.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [target, minutes]);
  const toTop = (e: MouseEvent) => {
    const el = target();
    if (!el) return;
    // The pill disappears near the top. Continue keyboard reading at the title rather than dropping focus to the page.
    const doc = el.ownerDocument;
    if (e.detail === 0 && doc.hasFocus() && doc.activeElement === e.currentTarget) focusStart();
    const still = reducedMotion();
    if (typeof el.scrollTo === "function") el.scrollTo({ top: 0, behavior: still ? "auto" : "smooth" });
    else el.scrollTop = 0;
  };
  return (
    <div class="reader-progress">
      <div ref={bar} class="reader-progress-bar" role="progressbar" aria-label="Reading progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={0}>
        <div ref={fill} class="reader-progress-fill" style={{ transform: "scaleX(0)" }} />
      </div>
      {down && (
        <div class="reader-top-lane">
          <div class="reader-top-row">
            {left > 0 && <span class="reader-left" aria-hidden="true">{left} min left</span>}
            <button type="button" class="reader-top" onClick={toTop}>Back to top</button>
          </div>
        </div>
      )}
    </div>
  );
}
