// Session looks (Labs, looks.ts): the picker, the moment a look changes, and the Aurora look's field of glyphs.
import type { JSX } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Dialog, motionLevel } from "@mini/kit";
import { mini } from "@mini/sdk";
import { asciiField, DARK_LOOKS, LOOK_HINT, LOOK_NAME, LOOKS, lookByline, lookSaid, looksLab, type LookId, type SessionLook } from "./looks";
import type { Person } from "./model";
import "./looks.css";

/** Creative's `labsLooks` setting, followed live; off when Creative is not hosted. */
export function useLooksLab(): boolean {
  const [on, setOn] = useState(() => { try { return looksLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(looksLab(s))); } catch { return undefined; } }, []);
  return on;
}

/** The attributes that give an element a look: its name, and the dark stage for a look that always sits in the dark. */
export function lookAttrs(look: LookId): { "data-session-look": LookId; dark: boolean } {
  return { "data-session-look": look, dark: DARK_LOOKS.has(look) };
}

/** Where a sweep starts: the middle of a box on the screen. */
export interface Origin { x: number; y: number }
const middleOf = (el: Element | null | undefined): Origin | null => {
  const r = el?.getBoundingClientRect?.();
  return r && (r.width > 0 || r.height > 0) ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
};

/** How long each part of the moment takes, at most. The animations end it sooner; these are only the backstop. */
const COVER_MS = 900;
const STAMP_MS = 1500;
const LEAVE_MS = 360;

type Phase = "cover" | "reveal" | "leave";
interface Shift { to: LookId; from: Origin; phase: Phase; by: Person; still: boolean; n: number }

/**
 * The look the board shows, and the moment it changes. `want` is the session's look (or plain, with the lab off). The
 * look the board loaded with is shown at once. A later change is said once in words for everyone, then, with full motion,
 * the new look sweeps over the board from `origin()` (the tile that was pressed, or the More button for everyone else),
 * the board takes it under the sweep, and the look introduces itself for a moment before it gets out of the way. With
 * less motion the board just takes the new look, and its name shows still for the same moment.
 */
export function useSessionLook({ want, by, ready, me, say, origin }: {
  want: LookId; by: Person | null; ready: boolean; me: string;
  say: (text: string) => void; origin: () => Origin | null;
}): { shown: LookId; shift: Shift | null; settle: (phase: Phase) => void } {
  const [shown, setShown] = useState<LookId>(want);
  const [shift, setShift] = useState<Shift | null>(null);
  const heard = useRef<LookId | null>(null);
  const count = useRef(0);
  useLayoutEffect(() => {
    // The board's first look, and any look before the room is read, is not news.
    if (!ready || heard.current === null) { heard.current = ready ? want : null; setShown(want); return; }
    if (heard.current === want) return;
    heard.current = want;
    if (by) say(lookSaid(want, by, me));
    const still = motionLevel() !== "full";
    const from = origin() ?? { x: window.innerWidth / 2, y: 0 };
    count.current += 1;
    if (still) setShown(want);
    setShift({ to: want, from, phase: still ? "reveal" : "cover", by: by ?? { id: me, name: "" }, still, n: count.current });
  }, [want, ready]);

  // Each part ends on its animation, or on a timer when the animation never runs (a hidden window, a test).
  const settle = (phase: Phase) => {
    setShift((s) => {
      if (!s || s.phase !== phase) return s;
      if (phase === "cover") { setShown(s.to); return { ...s, phase: "reveal" }; }
      if (phase === "reveal") return { ...s, phase: "leave" };
      return null;
    });
  };
  const phase = shift?.phase, n = shift?.n;
  useEffect(() => {
    if (!phase) return;
    const t = setTimeout(() => settle(phase), phase === "cover" ? COVER_MS : phase === "reveal" ? STAMP_MS : LEAVE_MS);
    return () => clearTimeout(t);
  }, [phase, n]);
  return { shown, shift, settle };
}

/** The moment itself: the sweep of the new look, then its name in its own voice. It takes no presses. */
export function LookShift({ shift, me, kind, onSettle }: { shift: Shift; me: string; kind: string; onSettle: (phase: Phase) => void }) {
  const { to, from, phase, still } = shift;
  const at = { "--x": `${Math.round(from.x)}px`, "--y": `${Math.round(from.y)}px` } as JSX.CSSProperties;
  const dark = DARK_LOOKS.has(to);
  return (
    <div class={`look-shift ${kind}${dark ? " dark" : ""}${still ? " still" : ""}`} data-session-look={to} data-phase={phase} aria-hidden="true">
      {!still && (
        <span class="look-shift-disc" style={at}
          onAnimationEnd={(e) => { if (e.target === e.currentTarget && e.animationName === "look-sweep") onSettle("cover"); }} />
      )}
      {phase !== "cover" && (
        <span class="look-stamp" onAnimationEnd={(e) => { if (e.target !== e.currentTarget) return; if (e.animationName === "look-stamp-hold") onSettle("reveal"); else if (e.animationName === "look-stamp-out") onSettle("leave"); }}>
          <span class="look-stamp-name">{LOOK_NAME[to]}</span>
          <span class="look-stamp-rule" />
          <span class="look-stamp-by">{lookByline(shift.by, me)}</span>
        </span>
      )}
    </div>
  );
}

/** The picker: every look as a small live board, the one in use marked. A press gives the session that look. */
export function LookPicker({ current, kind, onPick, onClose }: {
  current: LookId; kind: string; onPick: (look: LookId, from: Origin | null) => void; onClose: () => void;
}) {
  return (
    <Dialog title="Session look" sub="Everyone in the session sees the look you pick." class="creative-looks" width={560} onClose={onClose}>
      <ul class="look-tiles">
        {LOOKS.map((id) => (
          <li key={id}>
            <button type="button" class="look-tile" aria-pressed={id === current} aria-describedby={`look-hint-${id}`}
              onClick={(e) => onPick(id, middleOf(e.currentTarget))}>
              <LookPreview look={id} kind={kind} />
              <span class="look-tile-name">{LOOK_NAME[id]}{id === current && <span class="look-tile-now"> · In use</span>}</span>
              <span class="look-tile-hint muted" id={`look-hint-${id}`}>{LOOK_HINT[id]}</span>
            </button>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

/** A tiny board in a look: two lanes of cards, drawn with the same tokens as the real one. */
function LookPreview({ look, kind }: { look: LookId; kind: string }) {
  return (
    <span class={`look-view ${kind}${DARK_LOOKS.has(look) ? " dark" : ""}`} data-session-look={look} aria-hidden="true">
      {[0, 1].map((l) => (
        <span key={l} class="look-mini-lane">
          <span class="look-mini-head" />
          {[0, 1, 2].slice(0, 3 - l).map((c) => <span key={c} class="look-mini-card" />)}
        </span>
      ))}
    </span>
  );
}

const FIELD_COLS = 160;
const FIELD_ROWS = 56;

/** The Aurora look's field: glyphs behind the board, the same on every screen in the session, brighter as cards come in. */
export function LookField({ seed, cards }: { seed: string; cards: number }) {
  // Steps of five cards, so the field is drawn again now and then rather than on every card.
  const fill = Math.min(1, Math.floor(cards / 5) * 5 / 30);
  const text = useMemo(() => asciiField(seed, FIELD_COLS, FIELD_ROWS, fill), [seed, fill]);
  return <pre class="look-field" aria-hidden="true">{text}</pre>;
}

/** The current session look from a stored entry, or plain when there is none or the lab is off. */
export const lookIdOf = (on: boolean, look: SessionLook | null): LookId => (on && look ? look.look : "plain");
