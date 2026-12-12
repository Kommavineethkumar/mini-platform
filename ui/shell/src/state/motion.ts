// Settings › General › Motion (System / Full / Reduced / Off) lives in two places: the kit remembers it in `localStorage`
// (so the first paint is right), and the page saves it as the core setting `general.motion` (so it follows the person
// to a new profile or device). This module reads the core setting back and applies it; the store posts the result to
// every app frame (`motion` message, CONTRACT § 5). Pure: the kit is passed in.
import type { MotionPref } from "@mini/kit";

const PREFS: readonly string[] = ["system", "full", "reduced", "off"];
const isPref = (v: unknown): v is MotionPref => typeof v === "string" && PREFS.includes(v);
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** `general.motion` from the core settings, flat (`{"general.motion": "reduced"}`) or nested (`{general: {motion}}`); null when unset or invalid. */
export function motionFromSettings(s: unknown): MotionPref | null {
  if (!isObj(s)) return null;
  const flat = s["general.motion"];
  if (isPref(flat)) return flat;
  const g = s.general;
  return isObj(g) && isPref(g.motion) ? g.motion : null;
}

/**
 * What an app frame is told (`motion` message and `init`, CONTRACT § 5). Apps know "system", "full" and "reduced"; an app
 * built before "off" existed must still calm down, so "off" is sent as "reduced" and the `motion` message adds `off: true`,
 * which the kit of a newer app reads (ui/kit/src/motion.ts).
 */
export function appMotion(p: MotionPref): "system" | "full" | "reduced" {
  return p === "off" ? "reduced" : p;
}

/** How long a choice made in this window is left alone: its save is on the way and an older copy must not undo it. */
export const LOCAL_CHOICE_GRACE_MS = 5000;

export interface MotionKit {
  get(): MotionPref;
  /** Store and apply the preference. */
  set(p: MotionPref): void;
  /** Called whenever a preference is applied. */
  onChange(cb: (p: MotionPref) => void): () => void;
}

/**
 * `sync(settings)` applies the saved choice when it differs from this window's, so a new profile or a second device
 * follows the stored setting. `listen(cb)` hears every change of the applied preference (the store broadcasts it).
 */
export function createMotionSync(kit: MotionKit, now: () => number = Date.now) {
  let lastLocal = -Infinity;
  let applying = false;
  kit.onChange(() => { if (!applying) lastLocal = now(); });
  return {
    sync(settings: unknown): MotionPref | null {
      const want = motionFromSettings(settings);
      if (!want || want === kit.get()) return null;
      if (now() - lastLocal < LOCAL_CHOICE_GRACE_MS) return null; // just chosen here: the saved copy is about to follow
      applying = true;
      try { kit.set(want); } finally { applying = false; }
      return want;
    },
    listen: kit.onChange,
  };
}
