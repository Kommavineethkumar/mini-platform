// Labs: X-ray (browse.html#xray), round seventy-three: site information follows a reload while it stays open. Every cut
// offers Reload, but the panel read the page's counts only when it opened, so after that press it kept showing the load
// before the cut, and "What your cut changed" (core/xrayBefore.ts) showed only once the panel was closed and opened again.
// Now, when a load the panel was open for finishes, it reads the page's counts, what it keeps and its scripts again, once,
// and says so. While the page loads it says the figures will follow. A running Watch already reads every few seconds and
// says when the page loaded again, so it is left to do that. Only reads what the panel already reads: nothing is stored,
// cut or sent, and nothing reaches the Agent.

/** Said while the page is loading and the panel shows an earlier read. */
export const REFRESH_WAITING = "The page is loading. These figures will update once it has loaded.";
/** Said once the panel has read the page again after a load. */
export const REFRESH_DONE = "Updated for the page's latest load.";

/** A load the panel was open for has just finished. */
export const loadFinished = (was: boolean, now: boolean): boolean => was && !now;

/** The line under the summary, if any: nothing while a Watch reads, the wait while loading after a read, and the update
 *  once read again. */
export function refreshLine(a: { loading: boolean; read: boolean; refreshed: boolean; watching: boolean }): string | null {
  if (a.watching || !a.read) return null;
  if (a.loading) return REFRESH_WAITING;
  return a.refreshed ? REFRESH_DONE : null;
}
