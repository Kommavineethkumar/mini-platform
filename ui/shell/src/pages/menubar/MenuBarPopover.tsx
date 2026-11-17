// Native Menu Bar Extra popover UI (?menubar=1). Strict lock redaction when locked (Item 11).
import { useEffect } from "preact/hooks";
import { Button, Icon, Kbd } from "@mini/kit";
import {
  closeMenubarPopover,
  menubarSession,
  requestMenubarReady,
  sendMenubarAction,
} from "../../state/desktopBridge";
import "./menubar.css";

function pauseSummary(pausedUntil: number | null): string {
  if (!pausedUntil) return "Active";
  const mins = Math.max(1, Math.ceil((pausedUntil - Date.now()) / 60_000));
  return `Paused (${mins}m)`;
}

export function MenuBarPopover() {
  useEffect(() => {
    requestMenubarReady();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeMenubarPopover();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const snap = menubarSession.value.snapshot;
  const paused = !snap.locked && snap.pausedUntil !== null && snap.pausedUntil > Date.now();

  return (
    <div class="mb-pop" role="dialog" aria-label="Mini menu bar status">
      <div class="mb-head">
        <div class="mb-title">
          <span class={`mb-dot${snap.locked ? " locked" : paused ? " paused" : ""}`} aria-hidden="true" />
          <span>Mini</span>
          <span class="muted" style={{ fontSize: "var(--fs-sm)", fontWeight: 400 }}>
            {snap.locked ? "Locked" : pauseSummary(snap.pausedUntil)}
          </span>
        </div>
        {!snap.locked && (
          <Button
            size="sm"
            icon={paused ? "play" : "pause"}
            aria-label={paused ? "Resume background activity" : "Pause background activity for 15 minutes"}
            onClick={() => sendMenubarAction(paused ? "resume" : "pause")}
          >
            {paused ? "Resume" : "Pause"}
          </Button>
        )}
      </div>

      {snap.locked ? (
        <div class="mb-locked-card" role="status">
          <Icon name="lock" size={22} color="var(--muted)" />
          <div class="ttl">Mini is locked</div>
          <div class="sub">Background activity, approvals, and clipboard history are hidden until you unlock Mini.</div>
        </div>
      ) : (
        <>
          <div class="mb-metrics">
            <button
              type="button"
              class={`mb-stat${snap.pendingApprovals > 0 ? " attn" : ""}`}
              aria-label={`Pending approvals: ${snap.pendingApprovals}`}
              onClick={() => sendMenubarAction("open")}
            >
              <span class="v">{snap.pendingApprovals}</span>
              <span class="k">Approvals</span>
            </button>
            <button
              type="button"
              class="mb-stat"
              aria-label={`Running services: ${snap.services}`}
              onClick={() => sendMenubarAction("running")}
            >
              <span class="v">{snap.services}</span>
              <span class="k">Services</span>
            </button>
            <button
              type="button"
              class="mb-stat"
              aria-label={`Scheduled routines: ${snap.routines}`}
              onClick={() => sendMenubarAction("running")}
            >
              <span class="v">{snap.routines}</span>
              <span class="k">Routines</span>
            </button>
          </div>

          <div class="mb-list" role="group" aria-label="Quick actions">
            <button type="button" class="mb-row" onClick={() => sendMenubarAction("palette")}>
              <Icon name="zap" size={15} color="var(--muted)" />
              <span class="lbl">Global Command Palette</span>
              <Kbd>⇧⌘K</Kbd>
            </button>
            <button type="button" class="mb-row" onClick={() => sendMenubarAction("voice")}>
              <Icon name="mic" size={15} color="var(--muted)" />
              <span class="lbl">Start Voice</span>
            </button>
            <button type="button" class="mb-row" onClick={() => sendMenubarAction("running")}>
              <Icon name="server" size={15} color="var(--muted)" />
              <span class="lbl">Running & Background…</span>
            </button>
            <button type="button" class="mb-row" onClick={() => sendMenubarAction("settings")}>
              <Icon name="gear" size={15} color="var(--muted)" />
              <span class="lbl">Settings…</span>
              <Kbd>⌘,</Kbd>
            </button>
          </div>
        </>
      )}

      <div class="mb-foot">
        <Button kind="primary" size="sm" style={{ flex: 1 }} onClick={() => sendMenubarAction("open")}>
          {snap.locked ? "Open & Unlock Mini" : "Open Mini"}
        </Button>
        <Button kind="ghost" size="sm" onClick={() => sendMenubarAction("quit")}>
          Quit Mini
        </Button>
      </div>
    </div>
  );
}
