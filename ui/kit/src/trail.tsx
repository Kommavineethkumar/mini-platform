// Trail (Labs): the whole path a piece of work took between Canvas, Creative and Builder, in one quiet line of chips, the way
// a reference keeps its source (docs/design/trail.md).
//
//   [Creative · Spring launch] › [Canvas · Launch board] › Builder · Launch tracker
//
// Every earlier stop is a real button that opens the work there again (each app's own, re-checked way back); the last chip
// is where you are now and is not a button (unless `here.open` makes it one that opens a panel about where the work is now,
// as Builder's "Where this app is" does). A chip whose name is the one before it says only its app, so a board made from
// a session reads "Creative · Spring launch › Canvas". The chips arrive a beat apart, left to right, like a trail being
// walked; with reduced motion they simply appear. Left and Right move between the chips. Tokens only (trail.css).
//
// Who is there now: an earlier stop where other people are working right now (a session someone is in, a board someone has
// open) shows small dots in their presence colours, at most three and "+N", and says it in words on the chip ("2 people are in
// this session now"); pressing it opens the stop as before, which now reads as joining them. Only a count and colours, from
// `useTrailHere`, which asks while the trail is on screen and stops when it is not.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { JSX } from "preact";
import { Icon } from "./components";
import { peerShape } from "./collab";
import { frameHidden, reducedMotion } from "./motion";
import { sameHere, trailHereDots, trailHereText, trailStopKey, type TrailHere, type TrailStop } from "./trailModel";
import "./trail.css";

export * from "./trailModel";

export interface TrailChip {
  /** The app's name, in words ("Canvas"). */
  app: string;
  /** The app's icon (the kit icon name its hand-offs use). */
  icon?: string;
  /** The name the work has there. */
  title: string;
  /** Open the work there again. Left out when this stop has no way back: the chip still names it. */
  onOpen?: () => void;
  /** Who is working there right now, other than you (`useTrailHere`). Nobody, or left out: the chip is as before. */
  here?: TrailHere;
  /** Where those people are, finishing "2 people are …" (`TRAIL_HERE_WHERE`). Default "there". */
  where?: string;
}

/**
 * The last chip as a button that opens a small panel about where the work is now (Builder's "Where this app is"): its name says
 * what it opens, and it says whether that panel is open. It never opens the work somewhere else.
 */
export interface TrailHereOpen {
  /** The chip's accessible name ("Where Tally is"). */
  label: string;
  /** The panel is open. */
  expanded: boolean;
  /** Pressed: the chip itself, so the panel can sit under it. */
  onPress: (chip: HTMLButtonElement) => void;
}

export interface TrailProps {
  /** The stops before this one, oldest first. */
  stops: readonly TrailChip[];
  /** Where the work is now: the last chip, a button only when `open` is given. */
  here: { app: string; icon?: string; title: string; open?: TrailHereOpen };
  /** The trail's name for assistive technology. Default "Where this has been". */
  label?: string;
  class?: string;
}

const same = (a: string, b: string) => a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();

/** Each chip's words: its app, and its title unless it is the one before it. */
export function trailWords(stops: readonly { app: string; title: string }[]): { app: string; title: string | null }[] {
  return stops.map((s, i) => ({ app: s.app, title: i > 0 && same(s.title, stops[i - 1]?.title ?? "") ? null : s.title }));
}

/** Where this piece of work has been, as one line of chips; earlier stops open it there again. */
export function Trail(p: TrailProps): JSX.Element {
  const { open: hereOpen, ...hereChip } = p.here;
  const all = [...p.stops, { ...hereChip, onOpen: undefined }];
  const words = trailWords(all);
  const ol = useRef<HTMLOListElement>(null);
  // The newest stops matter most: when the line is wider than its place, it starts scrolled to its end.
  useLayoutEffect(() => {
    const el = ol.current;
    if (el && el.scrollWidth > el.clientWidth) el.scrollLeft = el.scrollWidth;
  }, [all.length]);
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight" && e.key !== "Home" && e.key !== "End") return;
    const chips = [...(ol.current?.querySelectorAll<HTMLButtonElement>("button.mini-trail-chip") ?? [])];
    const at = chips.indexOf(e.target as HTMLButtonElement);
    if (at < 0 || !chips.length) return;
    const to = e.key === "Home" ? 0 : e.key === "End" ? chips.length - 1 : Math.max(0, Math.min(chips.length - 1, at + (e.key === "ArrowLeft" ? -1 : 1)));
    e.preventDefault();
    chips[to]?.focus();
  };
  return (
    <nav class={`mini-trail${p.class ? ` ${p.class}` : ""}`} aria-label={p.label ?? "Where this has been"} data-still={reducedMotion() ? "" : undefined}>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      <ol role="list" ref={ol} onKeyDown={onKey}>
        {all.map((s, i) => {
          const w = words[i] ?? { app: s.app, title: s.title };
          const last = i === all.length - 1;
          const here = last ? undefined : (s as TrailChip).here;
          const people = trailHereText(here?.count ?? 0, (s as TrailChip).where);
          const inner = (
            <>
              {s.icon && <Icon name={s.icon} size={12} />}
              <span class="mini-trail-app">{w.app}</span>
              {w.title !== null && <span class="mini-trail-title">{w.title}</span>}
              {!last && <HereDots here={here} />}
            </>
          );
          return (
            <li key={`${i}-${s.app}`} style={{ "--trail-i": String(i) }} aria-current={last ? "location" : undefined}>
              {last && hereOpen
                ? <button type="button" class="mini-trail-chip" data-here="" aria-haspopup="dialog" aria-expanded={hereOpen.expanded}
                    aria-label={hereOpen.label} title={hereOpen.label} onClick={(e) => hereOpen.onPress(e.currentTarget)}>{inner}</button>
                : !last && s.onOpen
                ? <button type="button" class="mini-trail-chip" data-people={people ? "" : undefined}
                    aria-label={people ? `Join them in ${s.app}: ${s.title}. ${people}` : `Open in ${s.app}: ${s.title}`}
                    title={people ? `${people}. Open in ${s.app} to join them` : `Open in ${s.app}`} onClick={s.onOpen}>{inner}</button>
                : <span class="mini-trail-chip" data-here={last ? "" : undefined} data-people={people ? "" : undefined} title={people || undefined}>
                    {inner}{people && <span class="sr-only">{`. ${people}`}</span>}
                  </span>}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** How long the dots of people who all left take to fade before they go. */
const LEAVE_MS = 280;

/**
 * The dots of the people at a stop: they step in a beat apart when someone arrives where nobody was, like Doorway's arrivals,
 * and fade when the last one leaves. With reduced motion, or in a hidden frame, they simply appear and go.
 */
function HereDots({ here }: { here: TrailHere | undefined }): JSX.Element | null {
  const now = here && here.count > 0 ? here : undefined;
  const [gone, setGone] = useState<TrailHere | undefined>(undefined);
  const was = useRef<TrailHere | undefined>(now);
  useEffect(() => {
    const before = was.current;
    was.current = now;
    if (now) { setGone(undefined); return; }
    if (!before || reducedMotion() || frameHidden()) { setGone(undefined); return; }
    setGone(before);
    const t = setTimeout(() => setGone(undefined), LEAVE_MS);
    return () => clearTimeout(t);
  }, [now?.count, now?.hues.join()]);
  const shown = now ?? gone;
  if (!shown) return null;
  const { hues, more } = trailHereDots(shown);
  return (
    <span class="mini-trail-people" aria-hidden="true" data-leaving={now ? undefined : ""}>
      {hues.map((h, i) => (
        <span key={i} class="mini-trail-dot" data-peer-hue={h >= 0 ? String(h) : undefined} style={{ "--dot-i": String(i) }}>{h >= 0 ? peerShape(h) : "●"}</span>
      ))}
      {more > 0 && <span class="mini-trail-more">+{more}</span>}
    </span>
  );
}

// ------------------------------------------------------------------ asking who is there

/** Where `useTrailHere` asks: in an app, `workHereSource(mini.link)` from `@mini/sdk`. */
export interface TrailHereSource {
  /** Who is at this stop now, other than you; null for nobody, and for no answer (no provider, an error, too slow). */
  ask(stop: TrailStop): Promise<TrailHere | null>;
  /** Let go of what asking holds open, while the trail is not on screen. */
  rest?(): void;
}
export interface TrailHereOptions {
  /** How often to ask while on screen. Default 20 s, the presence heartbeat. */
  everyMs?: number;
  /** The frame's on-screen state (`mini.onActive`): `cb(active)` at once and on each change; returns the stop function. */
  onActive?: (cb: (active: boolean) => void) => () => void;
}

/** Asks made faster than this after the last one (a focus right after a tick) wait for the next. */
const FOCUS_GAP_MS = 2000;

/**
 * Who is at each stop of a trail right now, for the chips' `here`. Asks only while the trail is mounted and its frame is on
 * screen: once at once, every `everyMs`, and when the window gets focus; nothing while hidden, and `rest` lets the source go.
 * A stop with no answer reads as nobody. The result lines up with `stops`.
 */
export function useTrailHere(stops: readonly TrailStop[] | null | undefined, source: TrailHereSource | null | undefined, o: TrailHereOptions = {}): (TrailHere | undefined)[] {
  const [answers, setAnswers] = useState<ReadonlyMap<string, TrailHere>>(() => new Map());
  const list = stops ?? [];
  const keys = list.map((s) => trailStopKey(s));
  const joined = keys.filter((k): k is string => k !== null).join("\n");
  const latest = useRef(list);
  latest.current = list;
  const everyMs = o.everyMs ?? 20_000;
  const onActive = o.onActive;
  useEffect(() => {
    if (!source || !joined) { setAnswers((m) => (m.size ? new Map() : m)); return; }
    let alive = true, active = false, running = false, last = 0;
    let timer: ReturnType<typeof setInterval> | null = null;
    const poll = async () => {
      if (!alive || !active || running) return;
      running = true; last = Date.now();
      const asked = new Map<string, TrailStop>();
      for (const s of latest.current) { const k = trailStopKey(s); if (k && !asked.has(k)) asked.set(k, s); }
      const got = await Promise.all([...asked].map(async ([k, s]) => [k, await source.ask(s).catch(() => null)] as const));
      running = false;
      if (!alive || !active) return;
      setAnswers((prev) => {
        const next = new Map<string, TrailHere>();
        for (const [k, h] of got) if (h && h.count > 0) next.set(k, { count: h.count, hues: [...h.hues] });
        const same = prev.size === next.size && [...next].every(([k, h]) => sameHere(prev.get(k), h));
        return same ? prev : next;
      });
    };
    const stopTimer = () => { if (timer) { clearInterval(timer); timer = null; } };
    const setActive = (a: boolean) => {
      if (!alive || a === active) return;
      active = a;
      if (a) { void poll(); timer = setInterval(() => void poll(), everyMs); }
      else { stopTimer(); source.rest?.(); }
    };
    const onFocus = () => { if (active && Date.now() - last >= FOCUS_GAP_MS) void poll(); };
    let off: () => void;
    if (onActive) off = onActive(setActive);
    else {
      const fire = () => setActive(typeof document === "undefined" || !document.hidden);
      document.addEventListener("visibilitychange", fire);
      fire();
      off = () => document.removeEventListener("visibilitychange", fire);
    }
    if (typeof window !== "undefined") window.addEventListener("focus", onFocus);
    return () => {
      alive = false;
      off();
      stopTimer();
      if (typeof window !== "undefined") window.removeEventListener("focus", onFocus);
      source.rest?.();
    };
  }, [source, joined, everyMs, onActive]);
  return keys.map((k) => (k ? answers.get(k) : undefined));
}
