// Library: where the person was in it. Opening the app that was just added takes the page away; coming back for the next one shows the
// same chip, search and place in the list again. In this window's memory only, and only for a while: a Library opened later, in another
// workspace or by something that names a place in it (a link to an app, "Updates") starts as usual.
export interface LeftOff<T = unknown> { context: string; at: number; view: T }

/** Long enough to try an app out, short enough that the next visit is a new one. */
export const KEEP_MS = 10 * 60_000;

let left: LeftOff | undefined;

export function leaveOff<T>(context: string, view: T, now = Date.now()): void { left = { context, at: now, view }; }

/** What to show again, or undefined. `params` are the page's own: any that says something asks for a place of its own. */
export function pickUp<T>(context: string, params: Readonly<Record<string, unknown>> | undefined, now = Date.now()): T | undefined {
  if (Object.values(params ?? {}).some((v) => v !== undefined && v !== null && v !== "")) return undefined;
  if (!left || left.context !== context || now - left.at > KEEP_MS || now < left.at) return undefined;
  return left.view as T;
}

/** Tests: nothing is remembered. */
export function forgetLeftOff(): void { left = undefined; }
