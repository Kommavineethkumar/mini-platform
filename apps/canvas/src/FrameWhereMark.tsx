// Where this frame went (Trail, Labs; frameWhere.ts, docs/design/trail.md "Where this frame went"). Under a frame a Builder app was
// made from, a person could meet the made mark, the "Keeps 4 of 6 sketched parts" line and its list, the talk's progress inside
// that list, and, nowhere at all, the review the sketch had in Creative before it was built. Now the mark is the frame's one way
// in, once this device knows the frame went somewhere besides the app (a review or a talk): pressed, it opens one small panel,
// the kit's Popover as a dialog named "Where this frame went". The focus moves to the first row's action and goes back to the
// mark when it closes; Escape or a press outside closes it. One row per place, always in this order: the app (Open, where this
// device knows it), the review of the sketch (Open), the talk (Open the talk; "3 of 5 cards done" once Creative says so, asked
// once each time the panel opens, as the kept list asks), the saved sketch (Compare, which opens the existing kept list in its
// place, so the list is never drawn twice).
//
// Nothing new under the frame: the mark is the same pill in the same place; only what it does changes, and only where there is
// more than the app to go to. Where there is not, it opens the app or is words, exactly as before. The kept line stays beside
// the mark, because it is the board's own news that the frame no longer shows what was drawn, and without it nobody would know
// to look. The panel only reads and opens; it fades in as every kit pop-up does, and not with reduced motion.
//
// Live across apps (docs/design/trail.md "Live across apps"): while the mark is on the board and the board is on screen, it asks
// Creative how many people are in the frame's talk right now (the kit's `useTrailLive`: at once, every 30 s, on focus, and when the
// panel opens; nothing while hidden). With 1 or more, the mark gains a small dot in Creative's tint and "3 here" after its words, its
// name says "Live in Creative · 3 here", and the talk's row in the panel says the same under its state. With no one there or no
// answer, nothing changes: the mark never says that nobody is there.
//
// Live in the review too: the review of the sketch is asked the same way, by the sketch's key (`reviewLive`), and its row says its own
// count. The mark keeps one dot and one count: the talk's when people are in it, else the review's (frameWhere.ts `liveOf`).
import { useEffect, useRef, useState } from "preact/hooks";
import { Icon, linkButtonClass, Popover, TRAIL_APP_ICON, TrailLive, useTrailLive } from "@mini/kit";
import type { WorkTalk } from "@mini/sdk";
import { frameWhere, liveOf, madeWords, WHERE_TITLE, whereLabel, type FrameWhereInput, type WhereAct } from "./frameWhere";
import "./frameWhere.css";

/** The panel's width: 300, narrower on a narrow window so it never runs off the side. */
const POP_WIDTH = 300;
const popWidth = (): number => Math.max(200, Math.min(POP_WIDTH, (typeof window === "undefined" ? POP_WIDTH : window.innerWidth) - 16));

export interface FrameWhereMarkProps {
  /** What this device knows of the frame (no `going`: the panel asks for it). */
  where: Omit<FrameWhereInput, "going" | "live" | "reviewLive">;
  /** Ask Creative how the talk is going, once each time the panel opens; left out with no talk or no link. */
  ask?: () => Promise<WorkTalk>;
  /** A row's action was pressed; the panel has already closed (for Compare, before the kept list opens, so the focus goes on to it). */
  onAct: (act: WhereAct) => void;
  /** The mark is arriving on the board (MadeMark.tsx): it fades in once. */
  arriving?: boolean;
  /** Live across apps: the talk's key and how to ask Creative how many are in it now; left out with no talk or no link. */
  live?: { key: string; ask: (key: string) => Promise<number | null> };
  /** Live in the review too: how to ask Creative how many are in the review of the sketch now, by the sketch's key (`where.review.key`). */
  reviewLive?: (sketch: string) => Promise<number | null>;
}

/** The made mark as the way in, and the panel it opens. */
export function FrameWhereMark({ where, ask, onAct, arriving, live, reviewLive }: FrameWhereMarkProps) {
  const [at, setAt] = useState<{ x: number; y: number; w: number } | null>(null);
  const [going, setGoing] = useState<WorkTalk | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  // Each opening asks once; an answer for a panel closed since is dropped.
  const asked = useRef(0);
  useEffect(() => () => { asked.current++; }, []);
  // Live across apps: asked only while the mark is mounted and the board is on screen, and again as the panel opens.
  const now = useTrailLive(where.talked ? live?.key : null, live?.ask);
  const inReview = useTrailLive(where.review?.key, reviewLive);
  const counts = { live: now.here, reviewLive: inReview.here };
  const here = liveOf({ ...where, going, ...counts });
  const rows = frameWhere({ ...where, going, ...counts });
  const open = () => {
    const n = ++asked.current;
    setGoing(null);
    if (at) { setAt(null); return; }
    const r = btn.current?.getBoundingClientRect();
    setAt({ x: Math.round(r?.left ?? 0), y: Math.round(r?.bottom ?? 0) + 4, w: popWidth() });
    if (where.talked && ask) void ask().then((g) => { if (asked.current === n) setGoing(g); }, () => {});
    now.refresh();
    inReview.refresh();
  };
  const close = () => { asked.current++; setAt(null); };
  // The focus moves in, to the first action (or the panel when there is none), and stays in the panel when a row leaves it (a
  // talk Creative says was never started is no place).
  const shown = rows.map((r) => r.place).join(" ");
  useEffect(() => {
    const el = box.current;
    if (!at || !el || el.contains(document.activeElement)) return;
    (el.querySelector<HTMLElement>(".frame-where-act") ?? el).focus({ preventScroll: true });
  }, [at, shown]);
  const press = (act: WhereAct) => { close(); onAct(act); };
  return (
    <>
      <button ref={btn} type="button" class="made-mark" aria-label={whereLabel(where.app, here)} aria-haspopup="dialog" aria-expanded={at ? "true" : "false"}
        title="See where this frame went" data-arriving={arriving ? "" : undefined} onClick={open}
        onAnimationEnd={(e) => { if (e.target === e.currentTarget) e.currentTarget.removeAttribute("data-arriving"); }}>
        <Icon name={TRAIL_APP_ICON.builder} size={12} /><span>{madeWords(where.app)}</span>
        {/* The button's name already says it in whole words; the pill shows the dot and the count. */}
        <TrailLive here={here} short class="made-mark-live" />
      </button>
      {at && (
        <Popover x={at.x} y={at.y} width={at.w} role="dialog" label={WHERE_TITLE} modal onClose={close}>
          <div ref={box} class="frame-where" tabIndex={-1}>
            <p class="frame-where-head" aria-hidden="true">{WHERE_TITLE}</p>
            <ul class="frame-where-list" aria-label={WHERE_TITLE}>
              {rows.map((r) => (
                <li key={r.place} class="frame-where-row" data-place={r.place}>
                  <span class="frame-where-mark" aria-hidden="true"><Icon name={TRAIL_APP_ICON[r.app]} size={14} /></span>
                  <span class="frame-where-words">
                    <span class="frame-where-name ell" title={r.name}>{r.name}</span>
                    <span class="frame-where-state">{r.state}</span>
                    {r.live !== undefined && <TrailLive here={r.live} class="frame-where-live" />}
                  </span>
                  {r.action && (
                    <button type="button" class={linkButtonClass("accent", "inline", "hover", "frame-where-act")} aria-label={r.action.title} title={r.action.title}
                      onClick={() => { const a = r.action; if (a) press(a.act); }}>{r.action.label}</button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        </Popover>
      )}
    </>
  );
}
