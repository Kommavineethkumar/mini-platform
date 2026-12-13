// What it can touch (Labs: `labs.touch`), told it lost access (design hub portal.html#touch, Installed mode: "Click a lit area
// to revoke it. The app is told at once."; flow LIB-04: "It takes effect now; the app is told it lost access."). A revoke from
// the map took effect on the host, but the app heard nothing until its next call failed. Now, after the person's own press
// revokes an area (on the app's Library page, its pane's sheet, Settings' across-apps map or Don't allow any of it), or puts
// one back, the shell tells that app's open views in this window: `command access.changed {lost, back}` with capability ids
// only (CONTRACT § 5, "Told when its access changes"). The SDK answers `{told: true}` by itself; when a view did, the toast
// says so ("Notes was told at once"). An app on an older SDK, or one with no view open, is told nothing and the toast is as
// before. Only words: this never grants, revokes, widens or puts anything back, and it says nothing of other apps.
//
// Round seventy-one, other windows (touchToldWindows.ts): the same change also reaches the app's views in this origin's other
// Mini windows, and the toast says the app was told when a view in any window heard it.
//
// Round seventy-three, the microphone (touchMic.ts): a revoked microphone also stops a recording the shell holds for the
// app, in this window and the others, before the app is told, so it takes effect now and not when the person stops talking.
//
// Round one hundred and nine, widgets (state/widgetsTaken.ts): the shell draws an app's widgets itself, so no view hears the
// word for them. The same change, in this window and the others, stops the widgets that need a lost area from asking, and
// lets them ask again once it is back.
import { accessChange } from "@mini/types/accessChange";
import type { Grant } from "@mini/types";
import { labTouch } from "../state/labSignals";
import { noteWidgetAccess } from "../state/widgetsTaken";
import { stopMicOnLost } from "./touchMic";
import { askOtherWindows, tellViewsHere } from "./touchToldWindows";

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

/** True as soon as one ask says a view heard it; false once every ask has said none did. */
function anyTold(asks: readonly Promise<boolean>[]): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    let left = asks.length;
    const one = (told: boolean) => {
      left -= 1;
      if (told) resolve(true);
      else if (left === 0) resolve(false);
    };
    for (const a of asks) a.then(one, () => { one(false); });
  });
}

/**
 * Tell the app's open views in this window, and in this origin's other Mini windows, what it can no longer reach (`lost`)
 * and can reach again (`back`). Undefined when there is nothing to tell (the lab off, no app id, no well-formed change, no
 * view ready here and no other window to ask), so a caller goes on at once; otherwise whether any view heard it, within `ms`.
 */
export function tellAccess(appId: string | undefined, lost: readonly string[], back: readonly string[] = [], ms = TELL_MS): Promise<boolean> | undefined {
  if (!appId || !labTouch.peek()) return undefined;
  const change = accessChange(lost, back);
  if (!change) return undefined;
  stopMicOnLost(appId, change.lost);
  noteWidgetAccess(appId, change);
  const asks: Promise<boolean>[] = [];
  const here = tellViewsHere(appId, change, ms);
  if (here) asks.push(here);
  const there = askOtherWindows(appId, change, ms);
  if (there) asks.push(there);
  return asks.length ? anyTold(asks) : undefined;
}

/** The toast's line, with "Notes was told at once" when a view heard it. A line that ends a sentence keeps its full stop. */
export function withTold(text: string, appName: string, told: boolean): string {
  if (!told) return text;
  return /[.!?]$/.test(text) ? `${text} ${appName} was told at once.` : `${text}. ${appName} was told at once`;
}
