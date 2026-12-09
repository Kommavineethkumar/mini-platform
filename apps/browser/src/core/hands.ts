// Visible hands (Labs, agent.html#hands): the pure rules behind "grab to steer". The Browser draws the agent's cursor through
// the engine's overlay (overlay.ts); with the Labs switch on it also keeps a short trail of where the cursor pointed and lets a
// press on the cursor pause the run through the same path as the control bar's Pause. Nothing here touches the page or the DOM.

/** How many earlier targets the trail keeps (the design's "last three"). */
export const TRAIL_MAX = 3;
/** Opacity of each trail mark, newest first: they fade the further back they are. */
export const TRAIL_FADE = [0.55, 0.35, 0.18] as const;
/** How long the "Paused" hint stays by the cursor after a grab. */
export const HINT_MS = 4_000;
/** What the hint says: the control bar below has the Resume and Take over buttons it names. */
export const HINT_TEXT = "Paused. Resume or take over";

/** Where the cursor pointed, in the page's viewport CSS pixels: the cursor's point and, when known, the target's box. */
export interface HandsTarget { x: number; y: number; box?: { x: number; y: number; w: number; h: number } }

/** Two points this close (CSS pixels) are the same target: the cursor did not move, so the trail does not grow. */
const SAME_PX = 2;
export const sameTarget = (a: HandsTarget | undefined, b: HandsTarget | undefined): boolean =>
  !!a && !!b && Math.abs(a.x - b.x) <= SAME_PX && Math.abs(a.y - b.y) <= SAME_PX;

const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

/** A target from what overlay.ts was given (a cursor point and the node's bounds), or undefined when there is no point to place. */
export function targetOf(cursor: { x: number; y: number } | undefined, bounds?: { x: number; y: number; w: number; h: number }): HandsTarget | undefined {
  if (!cursor || !finite(cursor.x) || !finite(cursor.y)) return undefined;
  const t: HandsTarget = { x: cursor.x, y: cursor.y };
  if (bounds && finite(bounds.x) && finite(bounds.y) && finite(bounds.w) && finite(bounds.h) && bounds.w > 0 && bounds.h > 0) t.box = { x: bounds.x, y: bounds.y, w: bounds.w, h: bounds.h };
  return t;
}

/** The cursor and its trail on one page. */
export interface HandsTrack { cursor?: HandsTarget; trail: HandsTarget[] }
export const emptyTrack = (): HandsTrack => ({ trail: [] });

/**
 * The cursor moves to `next`: the target it leaves goes to the front of the trail, which keeps the newest {@link TRAIL_MAX}.
 * Pointing again at the same place changes nothing, and a trail mark under the new cursor is dropped (it would sit beneath it).
 */
export function moveCursor(track: HandsTrack, next: HandsTarget, max = TRAIL_MAX): HandsTrack {
  if (sameTarget(track.cursor, next)) return { cursor: next, trail: track.trail };
  const trail = (track.cursor ? [track.cursor, ...track.trail] : track.trail).filter((t) => !sameTarget(t, next)).slice(0, Math.max(0, max));
  return { cursor: next, trail };
}

/** Whether the trail is drawn: only with the Labs switch on, and never when motion is reduced (system or Mini's own setting). */
export const trailShown = (labsOn: boolean, reducedMotion: boolean): boolean => labsOn && !reducedMotion;

/** What a press on the agent's cursor does. */
export type GrabOutcome = "pause" | "ignore";

/**
 * A press on the cursor pauses the run only when the Labs switch is on and the agent is driving this tab: a tab already in the
 * person's hands (paused or taken over) has nothing to grab, and a tab that is not an agent tab has no cursor to press.
 */
export function grabOutcome(a: { labsOn: boolean; agent?: boolean; control?: "agent" | "person"; paused?: boolean }): GrabOutcome {
  if (!a.labsOn || !a.agent) return "ignore";
  if (a.control === "person" || a.paused) return "ignore";
  return "pause";
}

/** Whether the hint still shows: for {@link HINT_MS} after the grab, and only while the tab stays paused. */
export const hintShown = (grabbedAt: number | undefined, paused: boolean, now = Date.now()): boolean =>
  grabbedAt !== undefined && paused && now - grabbedAt < HINT_MS;
