import { useEffect, useRef, useState } from "preact/hooks";
import { readProgress } from "./readerProgress";
import "./ReaderProgress.css";

/**
 * A thin line across the top of the Reader that fills as the article is read, and a "Back to top" pill once the reader is
 * more than a screen down. Follows `target`'s scroll.
 */
export function ReaderProgress({ target }: { target(): HTMLElement | null }) {
  const bar = useRef<HTMLDivElement>(null);
  const fill = useRef<HTMLDivElement>(null);
  const [down, setDown] = useState(false);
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
      bar.current?.setAttribute("aria-valuetext", `${pct}% read`);
      setDown(el.scrollTop > el.clientHeight);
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
  }, [target]);
  const toTop = () => {
    const el = target();
    if (!el) return;
    const still = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (typeof el.scrollTo === "function") el.scrollTo({ top: 0, behavior: still ? "auto" : "smooth" });
    else el.scrollTop = 0;
  };
  return (
    <div class="reader-progress">
      <div ref={bar} class="reader-progress-bar" role="progressbar" aria-label="Reading progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={0}>
        <div ref={fill} class="reader-progress-fill" style={{ transform: "scaleX(0)" }} />
      </div>
      {down && <button type="button" class="reader-top" onClick={toTop}>Back to top</button>}
    </div>
  );
}
