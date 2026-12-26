// Everyone's pointers (Labs): following someone's view (pointers.ts, "following someone's view"). While this screen
// follows a person, the place their pointer rests on is brought into view here: its lane is shown on a phone and its
// card scrolled into sight within its lane. A frame in their colour runs round the board and one bar says who is followed,
// with Stop. It stops when this person moves the board themselves (a wheel, a swipe, a press on the board, a key that
// moves), presses Stop or Escape; PointerLayer stops it when the other person leaves. Nothing is sent.
import { useEffect, useRef } from "preact/hooks";
import { Icon, motionLevel, peerHue, peerShape } from "@mini/kit";
import { FOLLOW_GAP_MS, FOLLOW_REST_MS, followText, placeOf, type Where } from "./pointers";

/** Keys that move the board or the keyboard's place on it: the person is taking over. */
const MOVING_KEYS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "PageUp", "PageDown", "Home", "End", " "]);

export interface Followed { key: string; name: string; hue: number }

function typingIn(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

/** Bring a place on the board into view on this screen: its lane first on a phone, then the card within its lane. */
export function bringIntoView(board: HTMLElement, where: Where, laneOf?: (card: string) => string | undefined, showLane?: (lane: string) => void): void {
  const place = placeOf(where.target);
  if (!place || place.kind === "board") return;
  const sel = place.kind === "card" ? `[data-card="${CSS.escape(place.id)}"]` : `[data-lane="${CSS.escape(place.id)}"]`;
  const el = board.querySelector<HTMLElement>(sel);
  const lane = place.kind === "lane" ? place.id : (el?.closest<HTMLElement>("[data-lane]")?.dataset.lane ?? laneOf?.(place.id));
  const laneEl = lane ? board.querySelector<HTMLElement>(`[data-lane="${CSS.escape(lane)}"]`) : null;
  if (lane && laneEl?.hidden) showLane?.(lane);
  if (place.kind !== "card") return;
  // After a lane switch the card is drawn on the next turn.
  setTimeout(() => {
    const card = board.querySelector<HTMLElement>(sel);
    card?.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: motionLevel() === "full" ? "smooth" : "auto" });
  }, 0);
}

export function FollowView({ followed, where, board, laneOf, showLane, onStop }: {
  followed: Followed;
  /** Where their pointer is now; null while it is off the board. */
  where: Where | null;
  board: { current: HTMLElement | null };
  laneOf?: (card: string) => string | undefined;
  showLane?: (lane: string) => void;
  onStop: () => void;
}) {
  const lastGo = useRef(0);
  const stopRef = useRef(onStop);
  stopRef.current = onStop;
  const laneOfRef = useRef(laneOf);
  laneOfRef.current = laneOf;
  const showLaneRef = useRef(showLane);
  showLaneRef.current = showLane;

  // Go where they rest, calmly: after FOLLOW_REST_MS of stillness, and no more often than FOLLOW_GAP_MS.
  const target = where?.target ?? null;
  useEffect(() => {
    if (!where || !target) return undefined;
    const wait = Math.max(FOLLOW_REST_MS, lastGo.current + FOLLOW_GAP_MS - Date.now());
    const t = setTimeout(() => {
      const b = board.current;
      if (!b) return;
      lastGo.current = Date.now();
      bringIntoView(b, where, laneOfRef.current, showLaneRef.current);
    }, wait);
    return () => clearTimeout(t);
    // A new place (not a move within the same card) is what this screen follows.
  }, [target, followed.key]);

  // This person taking the board back stops following.
  useEffect(() => {
    const b = board.current;
    if (!b) return undefined;
    const stop = () => stopRef.current();
    const onKey = (e: KeyboardEvent) => { if (MOVING_KEYS.has(e.key) && !typingIn(e.target)) stop(); };
    const onEscape = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return;
      if (document.querySelector('[role="menu"], [role="dialog"]')) return;
      e.preventDefault();
      stop();
    };
    const onPress = (e: PointerEvent) => { if (!(e.target instanceof Element && e.target.closest(".follow-bar, .ptr-tag"))) stop(); };
    b.addEventListener("wheel", stop, { passive: true });
    b.addEventListener("touchstart", stop, { passive: true });
    b.addEventListener("pointerdown", onPress);
    b.addEventListener("keydown", onKey);
    window.addEventListener("keydown", onEscape);
    return () => {
      b.removeEventListener("wheel", stop);
      b.removeEventListener("touchstart", stop);
      b.removeEventListener("pointerdown", onPress);
      b.removeEventListener("keydown", onKey);
      window.removeEventListener("keydown", onEscape);
    };
  }, [board]);

  return (
    <div class="follow" data-peer-hue={peerHue(followed.hue)}>
      <span class="follow-frame" aria-hidden="true" />
      <div class="follow-bar">
        <span class="peer-glyph" aria-hidden="true">{peerShape(followed.hue)}</span>
        <span class="follow-text">{followText(followed.name)}</span>
        <button type="button" class="follow-stop" onClick={() => stopRef.current()}>
          <Icon name="x" size={12} /><span>Stop</span>
        </button>
      </div>
    </div>
  );
}
