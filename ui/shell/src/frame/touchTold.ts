// What it can touch (Labs: `labs.touch`), told it lost access (design hub portal.html#touch, Installed mode: "Click a lit area
// to revoke it. The app is told at once."; flow LIB-04: "It takes effect now; the app is told it lost access."). A revoke from
// the map took effect on the host, but the app heard nothing until its next call failed. Now, after the person's own press
// revokes an area (on the app's Library page, its pane's sheet, Settings' across-apps map or Don't allow any of it), or puts
// one back, the shell tells that app's open views in this window: `command access.changed {lost, back}` with capability ids
// only (CONTRACT § 5, "Told when its access changes"). The SDK answers `{told: true}` by itself; when a view did, the toast
// says so ("Notes was told at once"). An app on an older SDK, or one with no view open, is told nothing and the toast is as
// before. Only words: this never grants, revokes, widens or puts anything back, and it says nothing of other apps.
import { ACCESS_CHANGED, accessChange, parseAccessAnswer } from "@mini/types/accessChange";
import type { Grant } from "@mini/types";
import { labTouch } from "../state/labSignals";
import { callFrame, framesOf } from "./bridge";

/** How long the toast waits for the app's views to answer; past it a view counts as not told. */
export const TELL_MS = 800;

type HeldGrant = Pick<Grant, "id" | "capability" | "decision">;

/**
 * The capabilities `taken` held that no other grant of the app still reaches: what the app really lost (or, for a put-back,
 * what it really gets back). `held` is the app's grants as the page reads them; a deny never reaches anything.
 */
export function capsGone(held: readonly HeldGrant[], taken: readonly HeldGrant[]): string[] {
  const ids = new Set(taken.map((g) => g.id));
  const caps = [...new Set(taken.filter((g) => g.decision !== "deny").map((g) => g.capability))];
  return caps.filter((cap) => !held.some((g) => g.capability === cap && g.decision !== "deny" && !ids.has(g.id)));
}

/**
 * Tell the app's open views in this window what it can no longer reach (`lost`) and can reach again (`back`). Undefined when
 * there is nothing to tell (the lab off, no app id, no well-formed change, no view ready), so a caller goes on at once;
 * otherwise whether any view heard it, within `ms`.
 */
export function tellAccess(appId: string | undefined, lost: readonly string[], back: readonly string[] = [], ms = TELL_MS): Promise<boolean> | undefined {
  if (!appId || !labTouch.peek()) return undefined;
  const change = accessChange(lost, back);
  if (!change) return undefined;
  const views = framesOf(appId).filter((c) => c.ready);
  if (!views.length) return undefined;
  const asks = views.map((c) => callFrame(c, ACCESS_CHANGED, change, ms).then((r) => parseAccessAnswer(r.output).told, () => false));
  return Promise.all(asks).then((heard) => heard.some(Boolean));
}

/** The toast's line, with "Notes was told at once" when a view heard it. A line that ends a sentence keeps its full stop. */
export function withTold(text: string, appName: string, told: boolean): string {
  if (!told) return text;
  return /[.!?]$/.test(text) ? `${text} ${appName} was told at once.` : `${text}. ${appName} was told at once`;
}
