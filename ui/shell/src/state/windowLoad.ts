// Which window of which browser this is, and which load of it. A page that crashed told the host nothing, so what it left there (its
// watches of files) stands. The window's number is held by a Web Lock (./windowSlot): a new load that has it knows that the load before
// is gone, however it went. The numbers count within one browser, so its own name goes before them. A leaf module.
import { LAST_SLOT, windowSlot } from "./windowSlot";

const BROWSER_KEY = "mini.browser";
const word = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
const load = word();
// Asked for as the window starts, so that it is known when the first app opens.
void windowSlot();

/** Nothing where the window has no number of its own: no locks, no storage, more windows than numbers, or not known yet. */
export function windowLoad(): { id: string; load: string } | undefined {
  if (typeof navigator === "undefined" || !navigator.locks) return undefined;
  const slot = windowSlot();
  if (typeof slot !== "string" || slot === LAST_SLOT) return undefined;
  try {
    let browser = localStorage.getItem(BROWSER_KEY);
    if (!browser) { browser = word(); localStorage.setItem(BROWSER_KEY, browser); }
    return { id: `${browser}${slot}`, load };
  } catch { return undefined; }
}
