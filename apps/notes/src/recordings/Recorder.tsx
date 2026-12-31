// The bar while a recording is made: how loud it is as it goes, the time, Stop, and a way to throw it away that asks first.
import { Button, Icon, IconButton, Spinner } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Ref } from "../ui/types";
import { LONGEST_MS, clock, sayClock } from "./model";
import "./recordings.css";

export type Making = { state: "asking" } | { state: "on"; since: number } | { state: "keeping" } | { state: "failed"; title: string; words: string };

const SILENT_WORDS = "Nothing is heard. Is the microphone turned on?";

/** The last seconds of sound, newest at the end, drawn as it comes without a render for each. */
function Live({ levels }: { levels: Ref<number[]> }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = canvas.current, g = el?.getContext?.("2d");
    if (!el || !g) return;
    let frame = 0, drawn = -1;
    const draw = () => {
      frame = requestAnimationFrame(draw);
      const all = levels.current, dpr = window.devicePixelRatio || 1, w = Math.round(el.clientWidth * dpr), h = Math.round(el.clientHeight * dpr);
      if (all.length === drawn && el.width === w) return;
      drawn = all.length;
      if (el.width !== w || el.height !== h) { el.width = w; el.height = h; }
      const step = 5 * dpr, bar = 3 * dpr, n = Math.floor(w / step), rtl = getComputedStyle(el).direction === "rtl";
      g.clearRect(0, 0, w, h);
      g.fillStyle = getComputedStyle(el).color;
      for (let i = 0; i < n; i++) {
        const v = all[all.length - 1 - i] ?? 0, tall = Math.max(bar, Math.min(1, Math.sqrt(v * 6)) * h), x = rtl ? i * step : w - (i + 1) * step;
        g.globalAlpha = all.length - 1 - i < 0 ? 0.25 : 1;
        g.beginPath(); g.roundRect?.(x, (h - tall) / 2, bar, tall, bar / 2); g.fill();
      }
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, []);
  // biome-ignore lint/a11y/noAriaHiddenOnFocusable: a drawing nobody can focus; the clock beside it says the same
  return <canvas ref={canvas} class="rec-live" aria-hidden="true" />;
}

export function Recorder({ making, levels, onStop, onDrop, onAgain, onClose }: { making: Making; levels: Ref<number[]>; onStop: () => void; onDrop: () => void; onAgain: () => void; onClose: () => void }) {
  const root = useRef<HTMLElement>(null);
  const [asks, setAsks] = useState(false), [, tick] = useState(0);
  const { state } = making, spent = making.state === "on" ? Date.now() - making.since : 0, left = LONGEST_MS - spent;
  useEffect(() => { if (state !== "on") return; const t = window.setInterval(() => tick((n) => n + 1), 250); return () => window.clearInterval(t); }, [state]);
  useEffect(() => {
    setAsks(false);
    const first = () => root.current?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
    first();
    // The menu it was begun from gives the keyboard back to its own button as it goes, which can be after this.
    const later = window.setTimeout(() => { if (!root.current?.contains(document.activeElement) && !document.activeElement?.matches("textarea, input")) first(); }, 220);
    return () => window.clearTimeout(later);
  }, [state]);
  useEffect(() => { if (asks) root.current?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true }); }, [asks]);
  const quiet = state === "on" && spent > 4000 && levels.current.slice(-70).every((v) => v < 0.004);
  // The two notes under the bar are for whoever sees them: a silent microphone and the end that comes are told as well, once each.
  const told = state === "keeping" ? "Keeping the recording." : state !== "on" ? "" : quiet ? SILENT_WORDS : left < 60_000 ? "The recording stops by itself in less than a minute."
    : spent < 4000 ? "Recording. Press Stop to add it to the note." : "";
  const keys = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || e.isComposing) return;
    e.preventDefault(); e.stopPropagation();
    if (state === "failed") onClose(); else if (state === "asking") onDrop(); else if (state === "on") setAsks(!asks);
  };
  return (
    <section ref={root} class={`rec-bar ${state}`} aria-label="Voice recording" data-mini-region="editor/recording" data-mini-region-label="Recording" onKeyDown={keys}>
      <span class="sr-only" role="status">{told}</span>
      {making.state === "failed" ? (
        <div class="rec-why" role="alert"><span class="rec-tile"><Icon name="mic" size={18} /></span><div><strong>{making.title}</strong><p>{making.words}</p>
          <Button size="sm" kind="primary" onClick={onAgain}>Try again</Button></div><IconButton icon="x" size={14} label="Close" onClick={onClose} /></div>
      ) : asks ? (
        <div class="rec-ask"><span>Throw this recording away?</span><Button size="sm" onClick={() => setAsks(false)}>Go on recording</Button><Button size="sm" kind="danger" onClick={onDrop}>Throw away</Button></div>
      ) : (
        <div class="rec-row">
          {state === "on" ? <span class="rec-dot" aria-hidden="true" /> : <Spinner color="currentColor" />}
          {state === "on" ? <><span class="rec-clock" role="timer" aria-label={`Recorded: ${sayClock(spent)}`}>{clock(spent)}</span><Live levels={levels} /></> : <span class="rec-says">{state === "asking" ? "Opening the microphone…" : "Keeping the recording…"}</span>}
          {state === "on" && <Button size="sm" kind="primary" onClick={onStop}><span class="rec-square" aria-hidden="true" />Stop</Button>}
          {state !== "keeping" && <IconButton icon="trash" size={15} label={state === "asking" ? "Cancel" : "Throw away"} onClick={() => (state === "asking" || spent < 3000 ? onDrop() : setAsks(true))} />}
        </div>
      )}
      {(quiet || (state === "on" && left < 60_000)) && !asks && <p class="rec-note">{quiet ? SILENT_WORDS : `It stops by itself in ${sayClock(left)}.`}</p>}
    </section>
  );
}
