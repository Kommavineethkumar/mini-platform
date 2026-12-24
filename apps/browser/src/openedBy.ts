// Whether a tab that opens now is the person's own doing in this view (toProject.ts `personOpened`), or was asked for by something else. No
// imports, so whatever opens a tab for another can say so.
let elsewhere = false;
/** Run `open`, which opens a tab for someone else than the person here: another app's link, an action, a check or a shared session. */
export function notThePerson<T>(open: () => T): T {
  const was = elsewhere;
  elsewhere = true;
  // Only until `open` first waits: `openTab` asks at its very start.
  try { return open(); } finally { elsewhere = was; }
}
export const isThePerson = (): boolean => !elsewhere;
