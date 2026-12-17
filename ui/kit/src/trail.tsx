// Trail (Labs): the whole path a piece of work took between Canvas, Creative and Builder, in one quiet line of chips, the way
// a reference keeps its source (docs/design/trail.md).
//
//   [Creative · Spring launch] › [Canvas · Launch board] › Builder · Launch tracker
//
// Every earlier stop is a real button that opens the work there again (each app's own, re-checked way back); the last chip
// is where you are now and is not a button. A chip whose name is the one before it says only its app, so a board made from
// a session reads "Creative · Spring launch › Canvas". The chips arrive a beat apart, left to right, like a trail being
// walked; with reduced motion they simply appear. Left and Right move between the chips. Tokens only (trail.css).
import { useLayoutEffect, useRef } from "preact/hooks";
import type { JSX } from "preact";
import { Icon } from "./components";
import { reducedMotion } from "./motion";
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
}

export interface TrailProps {
  /** The stops before this one, oldest first. */
  stops: readonly TrailChip[];
  /** Where the work is now: the last chip, never a button. */
  here: { app: string; icon?: string; title: string };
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
  const all = [...p.stops, { ...p.here, onOpen: undefined }];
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
      <ol ref={ol} onKeyDown={onKey}>
        {all.map((s, i) => {
          const w = words[i] ?? { app: s.app, title: s.title };
          const last = i === all.length - 1;
          const inner = (
            <>
              {s.icon && <Icon name={s.icon} size={12} />}
              <span class="mini-trail-app">{w.app}</span>
              {w.title !== null && <span class="mini-trail-title">{w.title}</span>}
            </>
          );
          return (
            <li key={`${i}-${s.app}`} style={{ "--trail-i": String(i) }} aria-current={last ? "location" : undefined}>
              {!last && s.onOpen
                ? <button type="button" class="mini-trail-chip" aria-label={`Open in ${s.app}: ${s.title}`} title={`Open in ${s.app}`} onClick={s.onOpen}>{inner}</button>
                : <span class="mini-trail-chip" data-here={last ? "" : undefined}>{inner}</span>}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
