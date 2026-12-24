// The story so far (Trail, Labs; docs/design/trail.md "The story so far"). The three "where" panels (trailWhere.tsx) say where a
// piece of work is now: the board, the review, the app, the talk. They do not say how it got there. This is the quiet story under
// them: one collapsible section, "How it got here", at the bottom of the same panel, with the cross-app steps the work went through,
// newest first, each a small node tinted by its app on a thin line, one sentence, and a quiet relative time where one was recorded.
//
// Credit: the shape is from "Version History with Activity Timeline" by Never Before Seen (Dribbble): an activity list, top to
// bottom, a round tinted node on a thin connecting line, one sentence, a quiet time under it. What Mini does with it:
//
// - The line is the hand-off. Between two steps the line runs from the older step's app tint into the newer one's
//   (`data-line` names the older app, `data-handoff` marks a line between two apps), so a move from Canvas to Creative reads as a
//   colour that travels, not as two dots that happen to differ. Within one app the line is that app's tint alone.
// - Newest first, the present at the top. The section sits under "where it is now", so its first step continues straight from
//   the rows above; the newest step is the current one (`aria-current="step"`, a filled node with a soft halo and ink words) and
//   the older steps are quieter. A step that is happening now (a talk with people in it, which the other app confirmed) is always
//   at the top. People read back until they have enough; the oldest step, the least needed, is the last.
// - Only what was recorded. Each step comes from a record the panel already reads (a Trail stop, a record kept on this device, a
//   mark on the board, an answer the other app gave). A step whose time was never recorded has no time: nothing is invented, and
//   the order falls back on the story's own order (`rank`). A step that leans on another app's latest answer and got none says so
//   in the kit's not-confirmed words (trailSaid.ts), as the rows do.
// - Calm. Collapsed by default, one row ("How it got here") that remembers open or closed on this device. Shown only when there are
//   two steps or more: a story of one step is the row above it. No new toolbar button; the panel keeps its one heading.
// - Keys. The toggle and each step with a way back join the panel's Up and Down, Home and End (they are places a person can go,
//   like the rows); a step with nothing to open is read, never stopped on. Tab stays in the panel (it is modal).
// - Screen readers: an ordered list named "How it got here, newest first", each step its whole sentence, its note and its time; the
//   nodes and lines are pictures (`aria-hidden`).
// - Motion: when the section opens, the steps arrive a beat apart as the rows do, and each line draws down from its newer node
//   (transform only). With reduced motion, motion off or a hidden frame (the panel's `data-still`), nothing moves.
// - Time: Intl.RelativeTimeFormat in the page's language ("5 minutes ago", "yesterday"), "Just now" under a minute, the whole date
//   and time in the `title` and `datetime`. Updated at most once a minute while the section is open and the frame is on screen.
// - Tokens only, so light, dark and every theme pack restyle it; in forced colours the nodes are CanvasText and the lines GrayText.
import { useEffect, useRef, useState } from "preact/hooks";
import { Icon } from "./components";
import { frameHidden, onFrameHidden } from "./motion";
import { linkButtonClass } from "./parts/linkButton";
import type { TrailApp } from "./trailModel";
import "./trailStory.css";

/** The section's name: its toggle's words and its list's name. */
export const TRAIL_STORY_TITLE = "How it got here";
/** The list's name, read out: says which way it runs. */
export const TRAIL_STORY_LIST = `${TRAIL_STORY_TITLE}, newest first`;
/** Under a minute ago. */
export const TRAIL_STORY_JUST_NOW = "Just now";
/** How often the times are read again while the section is open and on screen. */
export const TRAIL_STORY_TICK_MS = 60_000;
/** Where the open or closed state is kept on this device, per panel (`trailStoryOpen`). */
export const TRAIL_STORY_KEY = "mini.trail.story.v1";

/** One step of the story. */
export interface TrailStoryStep {
  /** Stable for the step. */
  key: string;
  /** The app the step happened in: its tint. */
  app: TrailApp;
  /** The whole step in one plain sentence: "Sketch sent to Creative for review". Cut to one line, the whole of it in its title. */
  text: string;
  /** Quiet words after it, only where the step leans on another app's answer: "Creative review not confirmed". */
  note?: string;
  /** When it happened (ms), only when a record says so; absent when unknown (never invented). */
  at?: number;
  /** Its place in the story when times cannot say: a lower rank happened earlier. */
  rank: number;
  /** It is happening now, as the other app confirmed (people are in it): always the newest. */
  live?: boolean;
  /** A way back to where it happened, opened through the app's own checked way back. */
  action?: { text: string; label: string; onPress: () => void } | null;
}

/**
 * The steps in the order the section shows them, newest first. Each step's time is the one recorded, or, for a step with none, the
 * latest recorded time of the steps before it in the story's own order, so an untimed step stays where the story puts it; ties go
 * by rank. A live step is always first.
 */
export function trailStoryOrder<T extends Pick<TrailStoryStep, "at" | "rank" | "live">>(steps: readonly T[]): T[] {
  const byRank = steps.map((s, i) => ({ s, i })).sort((a, b) => a.s.rank - b.s.rank || a.i - b.i);
  let last = Number.NEGATIVE_INFINITY;
  const keyed = byRank.map(({ s, i }) => {
    const at = typeof s.at === "number" && Number.isFinite(s.at) ? s.at : undefined;
    const when = at ?? last;
    if (at !== undefined) last = Math.max(last, at);
    return { s, i, when };
  });
  keyed.sort((a, b) => Number(!!b.s.live) - Number(!!a.s.live) || b.when - a.when || b.s.rank - a.s.rank || b.i - a.i);
  return keyed.map((k) => k.s);
}

const UNITS: readonly [Intl.RelativeTimeFormatUnit, number][] = [
  ["minute", 60], ["hour", 24], ["day", 7], ["week", 4.35], ["month", 12], ["year", Number.POSITIVE_INFINITY],
];

/** The page's language, else the system's: what the app's own words are set in. */
export function trailStoryLocale(): string | undefined {
  if (typeof document === "undefined") return undefined;
  return document.documentElement.lang || undefined;
}

/**
 * When a step happened, relative to `now`, in the page's language: "Just now" under a minute (or a time a little ahead, from a
 * clock that runs fast), else "5 minutes ago", "yesterday", "3 weeks ago" from Intl.RelativeTimeFormat, its first letter raised so
 * it reads as a line of its own. Empty for no time.
 */
export function trailAgo(at: number | undefined, now: number, locale: string | undefined = trailStoryLocale()): string {
  if (typeof at !== "number" || !Number.isFinite(at)) return "";
  let n = (now - at) / 1000;
  if (n < 60) return TRAIL_STORY_JUST_NOW;
  n /= 60;
  let fmt: Intl.RelativeTimeFormat;
  try { fmt = new Intl.RelativeTimeFormat(locale, { numeric: "auto" }); } catch { fmt = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" }); }
  for (const [unit, per] of UNITS) {
    if (n < per || unit === "year") {
      const words = fmt.format(-Math.max(1, Math.floor(n)), unit);
      return words.charAt(0).toLocaleUpperCase(locale) + words.slice(1);
    }
    n /= per;
  }
  return "";
}

/** The whole date and time of a step, for its tooltip. */
const whole = (at: number, locale: string | undefined): string => {
  try { return new Date(at).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" }); } catch { return new Date(at).toLocaleString(); }
};

// Open or closed, per panel, on this device. An app's frame may have no storage (a sandbox without its own origin): then it lasts
// this visit only.
const memory = new Map<string, boolean>();
const readStored = (): Record<string, unknown> => {
  try {
    const v = JSON.parse(globalThis.localStorage?.getItem(TRAIL_STORY_KEY) ?? "{}") as unknown;
    return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch { return {}; }
};

/** Whether the story of the panel `id` was left open on this device (closed by default). */
export function trailStoryOpen(id: string): boolean {
  const kept = memory.get(id);
  if (kept !== undefined) return kept;
  return readStored()[id] === true;
}

/** Remember the story of the panel `id` as open or closed on this device. */
export function keepTrailStoryOpen(id: string, open: boolean): void {
  memory.set(id, open);
  try {
    const all = readStored();
    if (open) all[id] = true;
    else delete all[id];
    globalThis.localStorage?.setItem(TRAIL_STORY_KEY, JSON.stringify(all));
  } catch { /* no storage: it lasts this visit */ }
}

/** Now, read again at most once a minute while `on` and the frame is on screen; never while hidden. */
function useMinute(on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    let timer: ReturnType<typeof setInterval> | null = null;
    const run = (hidden: boolean) => {
      if (timer) { clearInterval(timer); timer = null; }
      if (hidden) return;
      setNow(Date.now());
      timer = setInterval(() => setNow(Date.now()), TRAIL_STORY_TICK_MS);
    };
    run(frameHidden());
    const off = onFrameHidden(run);
    return () => { off(); if (timer) clearInterval(timer); };
  }, [on]);
  return now;
}

export interface TrailStoryProps {
  /** The panel it belongs to, for remembering open or closed on this device: "frame", "session", "app". */
  id: string;
  steps: readonly TrailStoryStep[];
  /** How many rows come before it in the panel, so its steps arrive after theirs when it opens with the panel. */
  after?: number;
}

let seq = 0;
/** A step's action: the Trail action's look (trailWhere.tsx `trailActClass`), the kit's link button in the accent. */
const STORY_ACT = linkButtonClass("accent", "inline", "hover", "mini-trail-act mini-trail-story-act");

/** The section: its toggle and, open, the story. Nothing at all for fewer than two steps. */
export function TrailStory(p: TrailStoryProps) {
  const [open, setOpen] = useState(() => trailStoryOpen(p.id));
  // Opened with the panel: its steps come after the rows. Opened by a press: they start at once.
  const pressed = useRef(false);
  const [listId] = useState(() => `mini-trail-story-${++seq}`);
  const now = useMinute(open);
  if (p.steps.length < 2) return null;
  const steps = trailStoryOrder(p.steps);
  const locale = trailStoryLocale();
  const base = pressed.current ? 0 : (p.after ?? 0) + 1;
  const toggle = () => {
    pressed.current = true;
    keepTrailStoryOpen(p.id, !open);
    setOpen(!open);
  };
  return (
    <div class="mini-trail-story" data-open={open ? "" : undefined}>
      <button type="button" class="mini-trail-story-toggle" aria-expanded={open ? "true" : "false"} aria-controls={open ? listId : undefined}
        style={{ "--trail-where-i": String(p.after ?? 0) }} onClick={toggle}>
        <span class="mini-trail-story-chev" aria-hidden="true"><Icon name="right" size={12} /></span>
        <span>{TRAIL_STORY_TITLE}</span>
      </button>
      {open && (
        // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
        <ol role="list" id={listId} class="mini-trail-story-list" aria-label={TRAIL_STORY_LIST}>
          {steps.map((s, i) => {
            const older = steps[i + 1];
            const ago = trailAgo(s.at, now, locale);
            const a = s.action;
            return (
              <li key={s.key} class="mini-trail-story-step" data-app={s.app} data-current={i === 0 ? "" : undefined} data-live={s.live ? "" : undefined}
                data-line={older?.app} data-handoff={older && older.app !== s.app ? "" : undefined} aria-current={i === 0 ? "step" : undefined}
                style={{ "--trail-story-i": String(base + i) }}>
                <span class="mini-trail-story-rail" aria-hidden="true">
                  {/* The line first, so the node is drawn over its top. */}
                  {older && <span class="mini-trail-story-line" />}
                  <span class="mini-trail-story-node" />
                </span>
                <span class="mini-trail-story-words">
                  <span class="mini-trail-story-text ell" title={s.text}>{s.text}</span>
                  {(s.note || ago) && (
                    <span class="mini-trail-story-meta">
                      {s.note && <span class="mini-trail-story-note">{s.note}</span>}
                      {s.note && ago && " · "}
                      {ago && s.at !== undefined && <time class="mini-trail-story-time" dateTime={new Date(s.at).toISOString()} title={whole(s.at, locale)}>{ago}</time>}
                    </span>
                  )}
                </span>
                {a && (
                  <button type="button" class={STORY_ACT} aria-label={a.label} title={a.label} onClick={() => a.onPress()}>{a.text}</button>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
