// The shell's view of the lock (data-protection.md DP9): the host's data-protection status, kept fresh, and the
// auto-lock timers. The lock screen (frame/LockScreen.tsx) shows whenever `protection` says `locked`.
//
// What counts as being away: no pointer, key, wheel or touch input in the shell, no message from an app frame, and the
// window not just focused. Input *inside* an app frame never reaches the shell (frames are separate documents), so a
// click into a frame counts (the window blurs) but typing in it does not; an app that wants to count must post a message.
import { signal } from "@preact/signals";
import { api, SEALED_LOCKED_EVENT, type DataProtectionStatus } from "../api/client";
import { advance, lockDecision, TICK_MS, type IdleState } from "../pages/settings/privacyModel";

/** The last status the shell saw (null until the first answer). */
export const protection = signal<DataProtectionStatus | null>(null);

/** Whether the lock screen should cover the shell for this status. */
export const showsLock = (st: DataProtectionStatus | null | undefined) => st?.state === "locked";

export interface WatchDeps {
  status: () => Promise<DataProtectionStatus>;
  lock: (reason: "idle" | "sleep") => Promise<DataProtectionStatus>;
  now: () => number;
  target: Pick<Window, "addEventListener" | "removeEventListener">;
  doc: Pick<Document, "addEventListener" | "removeEventListener" | "visibilityState" | "activeElement">;
  every: (fn: () => void, ms: number) => () => void;
  online: () => boolean;
  subscribe: (refresh: () => void) => () => void;
}

const defaults = (): WatchDeps => ({
  status: () => api.dpStatus(),
  lock: (reason) => api.dpLock(reason),
  now: () => Date.now(),
  target: window,
  doc: document,
  every: (fn, ms) => { const id = setInterval(fn, ms); return () => clearInterval(id); },
  online: () => false,
  subscribe: () => () => {},
});

const ACTIVITY = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart"] as const;

/**
 * Keep `protection` fresh and run the auto-lock. Returns the stop function. `autoLock: false` (pop-out windows) only
 * watches: one window of the person's, not every window, decides that they are away.
 */
export function startLockWatch(opts: { autoLock: boolean }, over: Partial<WatchDeps> = {}): () => void {
  const d = { ...defaults(), ...over };
  let idle: IdleState = { lastActive: d.now(), lastTick: d.now() };
  let stopped = false;
  let busy = false;
  let reading = false;
  let again = false;
  let generation = 0;
  let lastCheck = -Infinity;

  const refresh = async () => {
    if (stopped) return;
    if (reading || busy) { again = true; return; }
    reading = true;
    do {
      again = false;
      const read = generation;
      lastCheck = d.now();
      try {
        const st = await d.status();
        if (!stopped && read === generation) protection.value = st;
      } catch { /* the host is busy or restarting; keep what we know */ }
    } while (again && !stopped && !busy);
    reading = false;
  };
  const active = () => { idle = { ...idle, lastActive: d.now() }; };
  const onFocus = () => { void refresh(); };
  const onVisible = () => { if (d.doc.visibilityState === "visible") void refresh(); };
  // A click into an app frame blurs the window and leaves an iframe as the active element.
  const onBlur = () => { if (d.doc.activeElement && (d.doc.activeElement as Element).tagName === "IFRAME") active(); };

  const tick = async () => {
    const now = d.now();
    const st = protection.value;
    const decision = opts.autoLock && st?.state === "ready" ? lockDecision(idle, now, st.autoLock) : "none";
    idle = advance(idle, now, false);
    if (decision !== "none" && !busy) {
      busy = true;
      generation++;
      try {
        const locked = await d.lock(decision);
        if (!stopped) protection.value = locked;
      } catch { /* try again on the next tick */ } finally { busy = false; if (again) void refresh(); }
      return;
    }
    // Auto-lock still ticks locally. Live host events carry changes between slow safety checks.
    if (d.doc.visibilityState === "visible" && (!d.online() || now - lastCheck >= 60_000)) await refresh();
  };

  for (const e of ACTIVITY) d.target.addEventListener(e, active, { passive: true } as AddEventListenerOptions);
  d.target.addEventListener("message", active);
  d.target.addEventListener("focus", onFocus);
  d.target.addEventListener("blur", onBlur);
  d.target.addEventListener(SEALED_LOCKED_EVENT, onFocus);
  d.doc.addEventListener("visibilitychange", onVisible);
  const stopTimer = d.every(() => void tick(), TICK_MS);
  const unsubscribe = d.subscribe(() => { void refresh(); });
  void refresh();

  return () => {
    stopped = true;
    stopTimer();
    unsubscribe();
    for (const e of ACTIVITY) d.target.removeEventListener(e, active);
    d.target.removeEventListener("message", active);
    d.target.removeEventListener("focus", onFocus);
    d.target.removeEventListener("blur", onBlur);
    d.target.removeEventListener(SEALED_LOCKED_EVENT, onFocus);
    d.doc.removeEventListener("visibilitychange", onVisible);
  };
}
