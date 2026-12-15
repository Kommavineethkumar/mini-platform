// The lock screen (data-protection.md DP9): covers the whole shell whenever the host reports `locked`, with unlock by
// passphrase or recovery key. It is rendered into its own element on `document.body` and everything else is made inert,
// so no key press or click reaches the shell underneath; the host also refuses sealed reads while locked.
import { render } from "preact";
import { effect } from "@preact/signals";
import { useEffect, useState } from "preact/hooks";
import { Icon, useOverlayHold } from "@mini/kit";
import type { DataProtectionStatus } from "../api/client";
import { LockedPanel } from "../pages/onboarding/Recovery";
import { protection, showsLock, startLockWatch } from "../state/lock";
import { LockWidgets } from "./LockWidgets";
import { BootDrag } from "./WindowCaption";
import { connection, eventTaps } from "../state/store";
import type { MiniEvent } from "@mini/types";

export function LockScreen({ st, onUnlocked }: { st: DataProtectionStatus; onUnlocked: (st: DataProtectionStatus) => void }) {
  // Native pages (Browser tabs) are taken off the screen while it is up.
  useOverlayHold("lock");
  return (
    <div role="dialog" aria-modal="true" aria-label="Mini is locked" data-testid="lock-screen"
      style={{ position: "fixed", inset: 0, zIndex: 1000, background: "var(--ground-solid)", display: "flex", alignItems: "center", justifyContent: "center", padding: "var(--sp-6)", overflow: "auto" }}>
      {/* Only the shell under this host is inert, so the strip and the window buttons stay live while locked. */}
      <BootDrag />
      <div style={{ width: "min(440px, 100%)", display: "flex", flexDirection: "column", gap: "var(--sp-4)" }}>
        <div style={{ display: "flex", justifyContent: "center", color: "var(--muted)" }}><Icon name="lock" size={30} /></div>
        <div class="card" style={{ padding: 18 }}>
          <LockedPanel st={st} onUnlocked={onUnlocked} allowErase={st.reason !== "user_locked"} />
        </div>
        <LockWidgets />
      </div>
    </div>
  );
}

const HOST_ID = "mini-lock-screen";

/**
 * The one hook App.tsx calls. Watches the host's lock state (and runs the auto-lock when `autoLock`), and while locked
 * puts the lock screen over everything. `active` is false until the host answers and during first run, which has its own
 * recovery-key step.
 */
export function useLockScreen(active: boolean, autoLock = true): void {
  useEffect(() => (active ? startLockWatch({ autoLock }, {
    online: () => connection.value === "online",
    subscribe: (refresh) => {
      const tap = (ev: MiniEvent) => {
        if (["dataProtection.changed", "hello", "events.lagged"].includes(ev.type)) refresh();
      };
      eventTaps.add(tap);
      return () => { eventTaps.delete(tap); };
    },
  }) : undefined), [active, autoLock]);
  // Only the yes/no reaches Preact state: the status object changes on every poll and App must not re-render for that.
  const [locked, setLocked] = useState(false);
  useEffect(() => effect(() => { setLocked(active && showsLock(protection.value)); }), [active]);
  useEffect(() => {
    if (!locked) return;
    const host = document.createElement("div");
    host.id = HOST_ID;
    document.body.appendChild(host);
    const inerted: Element[] = [];
    for (const el of Array.from(document.body.children)) {
      if (el !== host && !el.hasAttribute("inert")) { el.setAttribute("inert", ""); inerted.push(el); }
    }
    (document.activeElement as HTMLElement | null)?.blur?.();
    // The screen follows each new status (the reason can change while it is up).
    const stop = effect(() => {
      const st = protection.value;
      if (st && showsLock(st)) render(<LockScreen st={st} onUnlocked={(s) => { protection.value = s; }} />, host);
    });
    return () => {
      stop();
      render(null, host);
      host.remove();
      for (const el of inerted) el.removeAttribute("inert");
    };
  }, [locked]);
}
