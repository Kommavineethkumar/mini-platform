// What a frame is told of the keys a person moved for its app (`shell.appkeys`, and `appKeys` in `init`). Apart from the table of
// keys (./appKeys.ts), so an app carries only this.
import type { RunChord } from "./shellKeys";

/**
 * One key a person moved, for the app's frame (`shell.appkeys`). `from` is the key the app listens for and `to` the one that
 * does it now (null: none), each as what its press looks like; `was` and `now` are the same two as they are written, for the
 * places that draw them.
 */
export interface AppKeyMove { from: RunChord; to: RunChord | null; was: string; now: string | null }

const isPress = (v: unknown): v is RunChord => {
  if (!v || typeof v !== "object") return false;
  const c = v as Record<string, unknown>;
  return typeof c.key === "string" && c.key.length > 0 && c.key.length <= 40 && typeof c.code === "string" && /^[A-Za-z][A-Za-z0-9]{0,23}$/.test(c.code)
    && typeof c.ctrl === "boolean" && typeof c.alt === "boolean" && typeof c.shift === "boolean" && typeof c.meta === "boolean";
};
const isText = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 40;
/** At most this many moves for one app: more is not a list the shell sent. */
export const APP_KEY_MOVES = 200;
export const isAppKeyMove = (v: unknown): v is AppKeyMove => {
  if (!v || typeof v !== "object") return false;
  const m = v as Record<string, unknown>;
  return isPress(m.from) && isText(m.was) && (m.to === null ? m.now === null : isPress(m.to) && isText(m.now));
};

/** Where the runtime leaves the moved keys for the kit's `formatShortcut` in the same frame, and the event it fires when they change. */
export const MOVED_KEYS = "__miniMovedKeys";
export const MOVED_KEYS_EVENT = "mini:keys";
