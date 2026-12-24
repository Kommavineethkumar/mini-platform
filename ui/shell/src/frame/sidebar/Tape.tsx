// Tape layout (docs/design/mini-vision/sidebar.html#tape, a lab): the desk as a film, newest frame first. Each frame is a
// moment's structure (which panes, how they were split, each page's address), never pixels, and the legend says so. Hover
// or press a frame and the panes become a diagram of that moment; Enter (or Put the desk back like this) restores it
// through Rewind the desk's path, with one undo step. Arrow keys move between frames, Escape comes back to the live desk.
// Folded, Tape is the time ribbon: today's hours as a hairline at the sidebar foot, a mark where each moment starts;
// pressing it unfolds Tape. The store is state/deskTapeStore.ts. Styles: tape.css.
import "./tape.css";
import { useEffect, useRef, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import { momentApps, momentWhen, momentWords, restorable, ribbonToday, startOfDay, type TapeMoment } from "../../state/deskTape";
import { deskTape, foldTape, forgetTapeSpan, openTape, restoreMoment, rewindOpen, tapePreview, tapeRecord } from "../../state/deskTapeStore";
import { labTape } from "../../state/labs";
import { recallAppName } from "../../state/layoutRecallStore";
import { DeskDiagram, TAPE_OFF, TAPE_ON, tapeKept } from "../DeskTape";

const MINI = typeof window === "undefined" ? undefined : (window as unknown as { __MINI__?: { platform?: string } }).__MINI__;
const device = () => (MINI?.platform === "macos" ? "this Mac" : "this computer");
const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** "Today", "Yesterday", "Monday 7 December": the day a group of frames stood on. */
function dayLabel(t: number, now: number): string {
  const d = startOfDay(t), today = startOfDay(now);
  if (d === today) return "Today";
  if (d === startOfDay(today - 1)) return "Yesterday";
  return new Date(t).toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" });
}

function useNow(every: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), every); return () => clearInterval(t); }, [every]);
  return now;
}

/** The scroller the film moves in: the nearest ancestor that scrolls (the sidebar's list), else the window. */
function scrollerOf(el: HTMLElement | null): HTMLElement | Window {
  for (let p = el?.parentElement ?? null; p; p = p.parentElement) {
    const y = getComputedStyle(p).overflowY;
    if (y === "auto" || y === "scroll") return p;
  }
  return window;
}

/** How long the passing chip stays after the film stops moving. */
export const PASSING_MS = 1_200;
/**
 * The time of the first frame still in view while the film scrolls ("Yesterday 4:10 PM" for another day), or null when it
 * is still. Only listens while mounted; one timer at most, and only after a scroll.
 */
function usePassing(film: { current: HTMLOListElement | null }, has: boolean): string | null {
  const [label, setLabel] = useState<string | null>(null);
  useEffect(() => {
    const el = film.current;
    if (!el || !has) return;
    const box = scrollerOf(el);
    let t: ReturnType<typeof setTimeout> | undefined;
    const onScroll = () => {
      const top = box instanceof Window ? 0 : box.getBoundingClientRect().top;
      const frames = [...el.querySelectorAll<HTMLElement>("[data-at]")];
      const hit = frames.find((f) => f.getBoundingClientRect().bottom > top) ?? frames[frames.length - 1];
      if (!hit) return;
      const at = Number(hit.dataset.at);
      const day = dayLabel(at, Date.now());
      setLabel(day === "Today" ? clock(at) : `${day} ${clock(at)}`);
      clearTimeout(t);
      t = setTimeout(() => setLabel(null), PASSING_MS);
    };
    box.addEventListener("scroll", onScroll, { passive: true });
    return () => { box.removeEventListener("scroll", onScroll); clearTimeout(t); };
  }, [film, has]);
  return label;
}

export function TapeList() {
  void deskTape.value;
  const now = useNow(30_000);
  const list = [...tapeRecord(now).moments].reverse();
  const [sel, setSel] = useState<string | null>(null);
  const [focus, setFocus] = useState<string | null>(null);
  const film = useRef<HTMLOListElement>(null);
  // Flow TAB-21: while the film scrolls, a chip at its top says the time of the frame you are passing.
  const passing = usePassing(film, list.length > 0);
  // Leaving Tape (another layout, the lab off) leaves the live desk on screen.
  useEffect(() => () => { tapePreview.value = null; }, []);
  const selected = list.some((m) => m.id === sel) ? sel : null;
  const roving = list.some((m) => m.id === focus) ? focus : selected ?? list[0]?.id ?? null;

  const choose = (id: string | null) => { setSel(id); tapePreview.value = id; };
  const step = (m: TapeMoment) => { if (restoreMoment(m.id)) choose(null); };
  const move = (k: number) => {
    const m = list[Math.max(0, Math.min(list.length - 1, k))];
    if (!m) return;
    setFocus(m.id);
    film.current?.querySelector<HTMLElement>(`[data-frame="${CSS.escape(m.id)}"]`)?.focus();
  };
  const onKey = (e: KeyboardEvent, m: TapeMoment, k: number) => {
    if (e.key === "ArrowDown" || e.key === "ArrowRight") { e.preventDefault(); move(k + 1); }
    else if (e.key === "ArrowUp" || e.key === "ArrowLeft") { e.preventDefault(); move(k - 1); }
    else if (e.key === "Home") { e.preventDefault(); move(0); }
    else if (e.key === "End") { e.preventDefault(); move(list.length - 1); }
    else if (e.key === "Enter") { e.preventDefault(); if (selected === m.id) step(m); else choose(m.id); }
    else if (e.key === "Escape" && (selected || tapePreview.peek())) { e.preventDefault(); e.stopPropagation(); choose(null); }
  };

  let day = -1;
  return (
    <div class="tp-body">
      <header class="tp-head">
        <span class="tp-title">Mini · Tape</span>
        <span class="tp-pill"><Icon name="lock" size={10} />{device() === "this Mac" ? "This Mac only" : "This computer only"}</span>
        <span class="grow" />
        <button type="button" class="tp-ib" aria-label="Fold to ribbon" title="Fold to ribbon" onClick={foldTape}><Icon name="down" size={14} /></button>
      </header>
      <div class="tp-legend" role="note" aria-label="What is on the tape">
        <p><b>{TAPE_ON}</b></p>
        <p>{TAPE_OFF} {tapeKept(device())}</p>
      </div>
      <div class="tp-acts">
        <button type="button" class="tp-chip" onClick={() => { rewindOpen.value = true; }}><Icon name="history" size={12} />Rewind the desk</button>
        <button type="button" class="tp-chip" onClick={() => forgetTapeSpan("hour")}>Forget this hour</button>
        <button type="button" class="tp-chip" onClick={() => forgetTapeSpan("today")}>Forget today</button>
      </div>
      {list.length ? (
        <>
          {passing && <div class="tp-when" aria-hidden="true"><b>{passing}</b></div>}
          <p class="tp-help" id="tp-help">Arrow keys move between frames. Enter shows that moment on the panes; Enter again puts the desk back like it. Escape comes back.</p>
          <ol ref={film} class="tp-film" aria-label="Desk moments, newest first" aria-describedby="tp-help" onPointerLeave={() => { tapePreview.value = selected; }}>
            {list.map((m, k) => {
              const d = startOfDay(m.at);
              const head = d !== day ? dayLabel(m.at, now) : null;
              day = d;
              const words = momentWords(m, recallAppName);
              const on = selected === m.id;
              return (
                <li key={m.id} class={`tp-li${on ? " on" : ""}`}>
                  {head && <div class="tp-day" aria-hidden="true">{head}</div>}
                  <button type="button" class="tp-frame" data-frame={m.id} data-at={m.at} aria-pressed={on} tabIndex={roving === m.id ? 0 : -1}
                    aria-label={`${momentWhen(m.at, now)}: ${words}`}
                    onFocus={() => setFocus(m.id)}
                    onPointerEnter={() => { tapePreview.value = m.id; }}
                    onClick={() => choose(on ? null : m.id)}
                    onKeyDown={(e) => onKey(e, m, k)}>
                    <span class="tp-pic"><DeskDiagram m={m} label="" /></span>
                    <span class="tp-txt">
                      <span class="tp-time">{clock(m.at)}{m.room ? ` · ${m.room}` : ""}</span>
                      <span class="tp-apps">{momentApps(m, recallAppName)}</span>
                    </span>
                  </button>
                  {on && (
                    restorable(m)
                      ? <button type="button" class="tp-step" onClick={() => step(m)}><Icon name="history" size={12} />Put the desk back like this</button>
                      : <p class="tp-note">Every pane here was private, so there is nothing to put back.</p>
                  )}
                </li>
              );
            })}
          </ol>
        </>
      ) : (
        <p class="tp-empty">Nothing on the tape yet. Mini adds a frame once the desk has stood still for a few seconds.</p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- the time ribbon (Tape, folded)

/** At the sidebar foot while the lab is on and Tape is folded. */
export function TimeRibbon() {
  if (!labTape.value) return null;
  return <Ribbon />;
}

function Ribbon() {
  void deskTape.value;
  const now = useNow(60_000);
  const r = ribbonToday(tapeRecord(now), now);
  const span = r.to - r.from;
  const pct = (t: number) => `${Math.max(0, Math.min(100, ((t - r.from) / span) * 100))}%`;
  const n = r.marks.length;
  const label = `Time ribbon: ${n === 0 ? "nothing on the tape" : n === 1 ? "one moment" : `${n} moments`} today. Open Tape`;
  return (
    <button type="button" class="tp-ribbon" aria-label={label} title="Tape" onClick={openTape} data-testid="time-ribbon">
      <span class="tp-hair" aria-hidden="true">
        {r.hours.map((h) => <span key={h} class="tp-hour" style={{ left: pct(h) }} />)}
        {r.marks.map((m) => <span key={m.id} class="tp-mark" style={{ left: `${m.pos * 100}%` }} />)}
        <span class="tp-now" style={{ left: pct(now) }} />
      </span>
    </button>
  );
}
