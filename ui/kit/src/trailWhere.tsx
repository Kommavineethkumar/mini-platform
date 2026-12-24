// One look for Trail (Labs; docs/design/trail.md "One look"). Canvas's "Where this frame went", Creative's "Where this session is"
// and Builder's "Where this app is" are the same small panel: a kit Popover as a dialog under the thing that opened it, a quiet
// heading with the panel's name, and one row per place. They were built at different times and drifted (three copies of the CSS,
// one panel trapping Tab and two letting it close the panel, rows that moved in one and stood still in two, a tooltip on some
// actions and not others). This is the one panel and the one row, so the three read as one family:
//
//   [app mark]  Name of the place                      Action
//               What is known of it, in a short phrase
//               (Live in Creative · 3 here)
//               (what this row's last press did)
//
// - The row. The place's app mark (a picture: the words say where), its name on one line (cut with "…", the whole name in a
//   `title`), its state in the muted meta words (a string, or words with a quiet link in them), then, when there is one, the kit's
//   live line (`TrailLive`), then, for a row whose action answers (Builder's Update), a polite live region of its own. At most one
//   action, the kit's link button in the accent, one or two plain words on screen ("Open", "Update", "Compare"), its whole name read
//   out and in its tooltip. A row with nothing to do has no button.
// - Waiting. An action that cannot be pressed now only looks so (`aria-disabled`), so the focus stays on it; the one doing the work
//   says so in its words ("Updating…") and its cursor waits. The same look is the kit's `mini-trail-act` class, which Builder's strip
//   uses for its own Update.
// - Keys. The focus moves in to the first row's action (the panel itself when no row has one). Tab stays in the panel (it is modal);
//   Up and Down move between rows (each row's action, else its first control), Home and End to the first and last; Escape or a press
//   outside closes it (the kit's Popover). When the control that had the focus goes away (a row leaves, an action turns to words),
//   the panel takes the focus rather than letting it fall out. With no row left, the panel closes itself.
// - Motion. The panel fades and scales in as every kit popover does; the rows arrive a beat apart, like the Trail chips, with
//   opacity and a small shift only. With reduced motion (Settings, else the system), motion off or in a hidden frame, nothing moves.
// - Tokens only, so light, dark and every theme pack restyle it; in forced colours the marks and words take the system's colours
//   and a waiting action reads as GrayText rather than by opacity alone. Words are never colour alone.
import { useEffect, useRef } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { Icon, Popover } from "./components";
import { frameHidden, motionLevel } from "./motion";
import { linkButtonClass } from "./parts/linkButton";
import { TrailLive } from "./trailLive";
import { TRAIL_APP_ICON, type TrailApp } from "./trailModel";
import { TrailStory, type TrailStoryStep } from "./trailStory";
import "./trailWhere.css";

/** The panel's width: a few short rows, narrower on a narrow window so it never runs off the side. */
export const TRAIL_WHERE_WIDTH = 300;
const MIN_WIDTH = 200;
const EDGE = 16;
const GAP = 4;

/** Where the panel opens: under `el`, its left edge, at the kit's width for the window. */
export function trailWhereAt(el: Element | null | undefined): { x: number; y: number; width: number } {
  const r = el?.getBoundingClientRect();
  const room = typeof window === "undefined" ? TRAIL_WHERE_WIDTH : window.innerWidth - EDGE;
  return { x: Math.round(r?.left ?? 0), y: Math.round(r?.bottom ?? 0) + GAP, width: Math.max(MIN_WIDTH, Math.min(TRAIL_WHERE_WIDTH, room)) };
}

/** The class of a Trail action (a row's, or Builder's strip's Update): the kit's link button in the accent, with the waiting look. */
export const trailActClass = (extra?: string): string => linkButtonClass("accent", "inline", "hover", ["mini-trail-act", extra].filter(Boolean).join(" "));

/** A row's one action. */
export interface TrailWhereAction {
  /** On screen, one or two plain words: "Open", "Update", "Compare", "Updating…". */
  text: string;
  /** Read out, the whole name: "Open Launch board in Canvas". Also its tooltip unless `hint` says more. */
  label: string;
  /** The tooltip, where it says more than the name ("Opens Design team in Canvas, ready to bring in the session's new cards"). */
  hint?: string;
  /** It cannot be pressed now: it only looks so (`aria-disabled`), so the focus stays on it, and a press does nothing. */
  waiting?: boolean;
  /** This is the one doing the work: its cursor waits. */
  busy?: boolean;
  /** The app's own extra class. */
  class?: string;
  onPress: () => void;
}

/** One place. */
export interface TrailWhereRow {
  /** Stable for the place (the row keeps its elements, so the focus stays when its action changes). */
  key: string;
  /** What place it is, for the app's own tests and styles (`data-place`). */
  place: string;
  /** The app the place is in: its mark. */
  app: TrailApp;
  /** The place's name there, in plain words; cut to one line, the whole name in its tooltip. */
  name: string;
  /** What is known of it, in a short phrase (or words with a quiet link in them). */
  state: ComponentChildren;
  /** Live across apps: how many people the other app says are there now; nothing shows for none. */
  live?: number | null;
  /** What this row's last press did, said in a polite live region of its own; null for nothing yet, absent for a row with no such region. */
  said?: { text: string; ok: boolean } | null;
  action?: TrailWhereAction | null;
}

export interface TrailWhereProps {
  /** The panel's name, as the button that opened it says it ("Where Tally is"); the dialog's name and its heading. */
  title: string;
  rows: readonly TrailWhereRow[];
  x: number;
  y: number;
  width?: number;
  onClose: () => void;
  /** The app's own class on the panel. */
  class?: string;
  /**
   * The story so far (trailStory.tsx): how the work got here, as a collapsible "How it got here" at the bottom of the panel. `id`
   * names the panel for remembering open or closed on this device. Nothing shows for fewer than two steps.
   */
  story?: { id: string; steps: readonly TrailStoryStep[] } | null;
}

/**
 * What Up, Down, Home and End move between: each row, the story's toggle, and each step of the story (only those with a way back
 * are stops, as only rows with a control are).
 */
const STOPS = ".mini-trail-where-row, .mini-trail-story-toggle, .mini-trail-story-step";
/** The control a stop is reached by: the toggle itself, a row's or step's action, else its first button. */
const stopOf = (row: Element): HTMLElement | null => (row.matches("button") ? (row as HTMLElement)
  : row.querySelector<HTMLElement>(".mini-trail-where-act, .mini-trail-story-act") ?? row.querySelector<HTMLElement>("button"));

/** The panel. */
export function TrailWhere(p: TrailWhereProps) {
  // Nobody sees a hidden frame move; with reduced motion the rows simply appear.
  const still = motionLevel() !== "full" || frameHidden();
  const box = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  const close = useRef(p.onClose);
  close.current = p.onClose;
  // What can hold the focus: when it changes and the focus fell out (its control went), the panel takes it.
  const shape = p.rows.map((r) => `${r.key}${r.action ? "+" : ""}`).join(" ");
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    if (!moved.current) {
      moved.current = true;
      // After the popover's own focus (its first control, which may be a quiet link in a state line): the first row's action.
      (el.querySelector<HTMLElement>(".mini-trail-where-act") ?? el).focus({ preventScroll: true });
      return;
    }
    const at = document.activeElement;
    if (!at || at === document.body) el.focus({ preventScroll: true });
  }, [shape]);
  const empty = p.rows.length === 0;
  useEffect(() => { if (empty) close.current(); }, [empty]);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.defaultPrevented || !/^(ArrowDown|ArrowUp|Home|End)$/.test(e.key)) return;
    const el = box.current;
    if (!el) return;
    const rows = [...el.querySelectorAll(STOPS)].filter((r) => stopOf(r));
    if (!rows.length) return;
    const here = (document.activeElement as HTMLElement | null)?.closest(STOPS);
    const i = here ? rows.indexOf(here) : -1;
    const n = e.key === "Home" ? 0 : e.key === "End" ? rows.length - 1
      : e.key === "ArrowDown" ? (i + 1) % rows.length : i <= 0 ? rows.length - 1 : i - 1;
    const to = rows[n];
    if (to) stopOf(to)?.focus({ preventScroll: true });
    e.preventDefault();
  };
  return (
    <Popover x={p.x} y={p.y} width={p.width ?? TRAIL_WHERE_WIDTH} label={p.title} role="dialog" modal onClose={p.onClose}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: arrow keys move between the rows' own buttons; the panel is only their group */}
      <div ref={box} class={`mini-trail-where${p.class ? ` ${p.class}` : ""}`} tabIndex={-1} data-still={still ? "" : undefined} onKeyDown={onKeyDown}>
        <p class="mini-trail-where-head" aria-hidden="true">{p.title}</p>
        {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
        <ul role="list" class="mini-trail-where-list" aria-label={p.title}>
          {p.rows.map((r, i) => <Row key={r.key} row={r} i={i} />)}
        </ul>
        {p.story && <TrailStory id={p.story.id} steps={p.story.steps} after={p.rows.length} />}
      </div>
    </Popover>
  );
}

function Row({ row: r, i }: { row: TrailWhereRow; i: number }) {
  const a = r.action;
  return (
    <li class="mini-trail-where-row" data-place={r.place} style={{ "--trail-where-i": String(i) }}>
      <span class="mini-trail-where-mark" aria-hidden="true"><Icon name={TRAIL_APP_ICON[r.app]} size={14} /></span>
      <span class="mini-trail-where-words">
        <span class="mini-trail-where-name ell" title={r.name}>{r.name}</span>
        <span class="mini-trail-where-state">{r.state}</span>
        {r.live != null && <TrailLive here={r.live} class="mini-trail-where-live" />}
        {r.said !== undefined && <span class="mini-trail-where-said" role="status" data-ok={r.said ? String(r.said.ok) : undefined}>{r.said?.text}</span>}
      </span>
      {/* One button whatever it does, so the focus stays on it when its words change. */}
      {a && (
        <button type="button" class={trailActClass(["mini-trail-where-act", a.class].filter(Boolean).join(" "))} aria-label={a.label} title={a.hint ?? a.label}
          aria-disabled={a.waiting ? "true" : undefined} data-busy={a.busy ? "" : undefined} onClick={() => { if (!a.waiting) a.onPress(); }}>{a.text}</button>
      )}
    </li>
  );
}
