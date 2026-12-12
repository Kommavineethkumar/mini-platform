/**
 * Told when its access changes (What it can touch, labs; CONTRACT § 5, "Told when its access changes"). When the person
 * revokes one of this app's areas on the map, or puts one back, the shell sends `command access.changed {lost, back}` with
 * capability ids only. The SDK answers it by itself for every app (`{told: true}`) and fires `mini.on("access", ...)` with the
 * change, so an app can stop or grey out what it may no longer do instead of waiting for its next call to fail. An app may
 * register its own `access.changed` with `mini.handle`; that one answers instead. Nothing here grants or asks for anything.
 */
import { parseAccessChange, type AccessAnswer, type AccessChange } from "@mini/types/accessChange";

export { ACCESS_CHANGED, type AccessAnswer, type AccessChange } from "@mini/types/accessChange";

/** The SDK's own answer: the change goes to `tell` (the app's `access` listeners) once it checks out. */
export function hearAccess(input: unknown, tell: (change: AccessChange) => void): AccessAnswer {
  const change = parseAccessChange(input);
  if (!change) return { told: false };
  tell(change);
  return { told: true };
}
