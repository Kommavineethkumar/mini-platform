// The page's life as the Agent view's controller needs to know it, wired once by the production entry (`main.tsx`).
//
// - Hidden (another tab, a minimised window, and the first step of a reload or close): drafts still waiting for their
//   debounce and the unsent records are written now, while the page can still finish a storage round trip.
// - Gone (`pagehide` that is not kept for back/forward): the controller is disposed, which writes what is left and lets
//   go of every unsent record this view held, for the next view to restore at once instead of after its lease lapses.
// - Kept for back/forward (`pagehide` with `persisted`): only flushed; it is still this view when it comes back.
// - Back in sight, focused, or restored from back/forward: the shared unsent list is read again, so records other views
//   (other windows or browsers, which no BroadcastChannel reaches) claimed, discarded or let go of show as they are now.
//
// A closing page may not finish an asynchronous write: what a view could not let go of in time is still released by its
// lease lapsing, and the other views notice that lapse on their own (`UnsentStore`'s expiry wake-up).

/** What the lifecycle needs of the controller. */
export interface LifecycleControl {
  dispose(): Promise<void>;
  flushDrafts(): Promise<void>;
  refreshUnsent(): Promise<void>;
  refreshInterrupted?(): Promise<void>;
}

type Listen = Pick<EventTarget, "addEventListener" | "removeEventListener">;

/** Wire `c` to the page's life; returns the function that unwires it. */
export function bindViewLifecycle(c: LifecycleControl, win: Listen = window, doc: Listen & { visibilityState?: DocumentVisibilityState } = document): () => void {
  let gone = false;
  const visibility = () => {
    if (gone) return;
    if (doc.visibilityState === "hidden") void c.flushDrafts().catch(() => undefined);
    else { void c.refreshUnsent().catch(() => undefined); void c.refreshInterrupted?.().catch(() => undefined); }
  };
  const pagehide = (e: Event) => {
    if (gone) return;
    if ((e as PageTransitionEvent).persisted === true) {
      void c.flushDrafts().catch(() => undefined);
      return;
    }
    gone = true;
    off();
    void c.dispose().catch(() => undefined);
  };
  const pageshow = (e: Event) => {
    if (!gone && (e as PageTransitionEvent).persisted === true) { void c.refreshUnsent().catch(() => undefined); void c.refreshInterrupted?.().catch(() => undefined); }
  };
  const focus = () => {
    if (!gone) { void c.refreshUnsent().catch(() => undefined); void c.refreshInterrupted?.().catch(() => undefined); }
  };
  doc.addEventListener("visibilitychange", visibility);
  win.addEventListener("pagehide", pagehide);
  win.addEventListener("pageshow", pageshow);
  win.addEventListener("focus", focus);
  const off = () => {
    doc.removeEventListener("visibilitychange", visibility);
    win.removeEventListener("pagehide", pagehide);
    win.removeEventListener("pageshow", pageshow);
    win.removeEventListener("focus", focus);
  };
  return off;
}
