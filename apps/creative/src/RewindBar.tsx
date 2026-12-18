// Rewind (Labs, rewind.ts): the line of ticks under the session's header that puts the board back as it was.
import type { JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Icon, motionLevel } from "@mini/kit";
import { mini } from "@mini/sdk";
import { countText } from "./round";
import { momentNear, PLAY_MS, placeOf, rewindLab, sinceText, spokenText, TICKS, timeAt, type Moment, type Span } from "./rewind";

/** Creative's `labsRewind` setting, followed live; off when Creative is not hosted. */
export function useRewindLab(): boolean {
  const [on, setOn] = useState(() => { try { return rewindLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(rewindLab(s))); } catch { return undefined; } }, []);
  return on;
}

/** How often Play moves on when motion is reduced: in steps, a tick at a time, with nothing gliding. */
const STEP_MS = PLAY_MS / TICKS;

export function RewindBar({ span, at, ticks, moments, tally, onAt, onClose, focus }: {
  span: Span; at: number; ticks: readonly number[]; moments: readonly Moment[]; tally: { cards: number; people: number };
  onAt: (at: number) => void; onClose: () => void; focus?: boolean;
}) {
  const [playing, setPlaying] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const atNow = useRef(at);
  atNow.current = at;
  useEffect(() => { if (focus) input.current?.focus(); }, [focus]);
  // Play walks the whole session from its first card to now, then stops; any other move stops it.
  useEffect(() => {
    if (!playing) return;
    const len = span.to - span.from;
    if (motionLevel() !== "full") {
      const t = setInterval(() => {
        const next = Math.min(span.to, atNow.current + len / TICKS);
        onAt(next);
        if (next >= span.to) setPlaying(false);
      }, STEP_MS);
      return () => clearInterval(t);
    }
    let raf = 0;
    const start = performance.now();
    const fromPlace = atNow.current >= span.to ? 0 : placeOf(span, atNow.current);
    const run = (t: number) => {
      const place = Math.min(1, fromPlace + (t - start) / PLAY_MS);
      onAt(timeAt(span, place));
      if (place >= 1) { setPlaying(false); return; }
      raf = requestAnimationFrame(run);
    };
    raf = requestAnimationFrame(run);
    return () => cancelAnimationFrame(raf);
  }, [playing, span, onAt]);
  const play = () => {
    if (playing) { setPlaying(false); return; }
    if (atNow.current >= span.to) onAt(span.from);
    setPlaying(true);
  };
  const place = placeOf(span, at);
  const lit = Math.round(place * TICKS);
  const moment = momentNear(moments, span, at);
  const step = Math.max(1, Math.round((span.to - span.from) / TICKS));
  const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); } };
  return (
    <section class={`rewind-bar${playing ? " playing" : ""}`} aria-label="Rewind" onKeyDown={onKey}>
      <div class="rewind-head">
        <span class="rewind-icon" aria-hidden="true"><Icon name="history" size={14} /></span>
        <strong class="rewind-when">{sinceText(span, at)}</strong>
        <span class="rewind-count muted">{countText(tally)}</span>
        {moment && <span class="rewind-moment">{moment.text}</span>}
        <span class="grow" />
        <Button size="sm" kind="ghost" onClick={play} aria-pressed={playing}>
          <Icon name={playing ? "pause" : "play"} size={14} />{playing ? "Pause" : "Play"}
        </Button>
        <Button size="sm" kind="ghost" onClick={onClose}>Back to now</Button>
      </div>
      <div class="rewind-track">
        <div class="rewind-ticks" aria-hidden="true">
          {ticks.map((h, i) => (
            // The tick under the thumb stands tallest, like the hand on a dial; the rest show how much was written then.
            <span key={i} class={`rewind-tick${i < lit ? " past" : ""}${i === Math.min(TICKS - 1, lit) ? " here" : ""}`} style={{ "--h": h.toFixed(3) } as JSX.CSSProperties} />
          ))}
          {moments.map((m) => (
            <span key={`${m.at}-${m.text}`} class="rewind-mark" style={{ "--at": m.where.toFixed(4) } as JSX.CSSProperties} title={m.text} />
          ))}
        </div>
        <input
          ref={input} class="rewind-range" type="range" min={span.from} max={span.to} step={step} value={Math.min(span.to, Math.max(span.from, at))}
          aria-label="When in the session" aria-valuetext={spokenText(span, at, tally, moment)}
          onInput={(e) => { setPlaying(false); onAt(Number((e.currentTarget as HTMLInputElement).value)); }}
        />
      </div>
      <div class="rewind-ends muted" aria-hidden="true"><span>The start</span><span>Now</span></div>
    </section>
  );
}
