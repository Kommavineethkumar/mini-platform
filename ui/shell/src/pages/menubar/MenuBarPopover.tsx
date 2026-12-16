// Native Menu Bar Extra popover UI (?menubar=1). It draws the glance model the main shell publishes (state/glanceModel.ts)
// and falls back to the background snapshot's counts until one arrives. Strict lock redaction when locked (Item 11).
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Icon, IconButton, Kbd, ListRow, platformKind } from "@mini/kit";
import {
  closeMenubarPopover,
  menubarSession,
  requestMenubarReady,
  sendMenubarAction,
} from "../../state/desktopBridge";
import { glance, sendGlanceAct } from "../../state/glancePresenter";
import { formatChord, osOf } from "../../state/shortcutsModel";
import { glanceIsQuiet, NeedsYou, NowList, QuickActions, StatusRow } from "./GlanceSections";
import "./menubar.css";

/** How long Pause pauses background work: crates/mini-desktop/src/background.rs `PAUSE_MINUTES`, which the op runs. */
export const PAUSE_MINUTES = 60;
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const pauseSpan = (m: number) => (m % 60 === 0 ? plural(m / 60, "hour") : plural(m, "minute"));
/** The same words as the tray menu's items (background.rs), so the two never disagree about what Pause does. */
export const PAUSE_LABEL = `Pause background work for ${pauseSpan(PAUSE_MINUTES)}`;
export const RESUME_LABEL = "Resume background work";
/**
 * The system-wide palette key the desktop app registers (crates/mini-desktop/src/app.rs: Super+Shift+K on a Mac,
 * Control+Shift+K elsewhere). It is a fixed OS hotkey, not one of the person's shortcuts, so it is never rebound.
 */
export const GLOBAL_PALETTE_CHORD = "Mod+Shift+K";
const os = osOf(platformKind());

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

  const { shown, snapshot: snap } = menubarSession.value;
  const paused = !snap.locked && snap.pausedUntil !== null && snap.pausedUntil > Date.now();
  // The desktop learns of a lock before the main shell republishes: a model made for an unlocked session is not drawn then.
  const model = glance.value && (!snap.locked || glance.value.audience === "locked") ? glance.value : null;
  const locked = snap.locked || model?.audience === "locked";
  const root = useRef<HTMLDivElement>(null);

  // Opening puts the keyboard on the first thing that needs the person.
  useEffect(() => {
    if (shown) root.current?.querySelector<HTMLElement>("[data-needs]")?.focus();
  }, [shown]);

  // One polite announcement when a request arrives while the popover is up.
  const [said, setSaid] = useState("");
  const seen = useRef<number | null>(null);
  const pending = model?.counts.requests ?? null;
  useEffect(() => {
    if (pending !== null && seen.current !== null && pending > seen.current) {
      const first = model?.requests[0];
      setSaid(first && !locked ? `New request from ${first.appName}` : "A new request is waiting");
    }
    seen.current = pending;
  }, [pending]);

  return (
    <div class="mb-pop" role="dialog" aria-label="Mini menu bar status" ref={root}>
      <div class="sr-only" role="status" aria-live="polite" aria-atomic="true">{said}</div>
      <div class="mb-head">
        <div class="mb-title">
          <span class={`mb-dot${locked ? " locked" : paused ? " paused" : ""}`} aria-hidden="true" />
          <span>Mini</span>
          <span class="muted" style={{ fontSize: "var(--fs-sm)", fontWeight: "var(--fw-regular)" }}>
            {locked ? "Locked" : pauseSummary(snap.pausedUntil)}
          </span>
        </div>
        {!locked && <IconButton icon="zap" label="Command palette" onClick={() => sendMenubarAction("palette")} />}
        {!locked && <IconButton icon="gear" label="Settings" onClick={() => sendMenubarAction("settings")} />}
        {!locked && (
          <Button
            size="sm"
            icon={paused ? "play" : "pause"}
            label={paused ? RESUME_LABEL : PAUSE_LABEL}
            title={paused ? RESUME_LABEL : PAUSE_LABEL}
            onClick={() => sendMenubarAction(paused ? "resume" : "pause")}
          >
            {paused ? "Resume" : "Pause"}
          </Button>
        )}
      </div>

      {locked ? (
        <div class="mb-locked-card" role="status">
          <Icon name="lock" size={22} color="var(--muted)" />
          <div class="ttl">Mini is locked</div>
          <div class="sub">Background activity, approvals, and clipboard history are hidden until you unlock Mini.</div>
          {model && (model.counts.requests > 0 || model.counts.activities > 0) && (
            <div class="mb-locked-counts">
              {[model.counts.requests > 0 && `${model.counts.requests} waiting for you`, model.counts.activities > 0 && `${model.counts.activities} running`].filter(Boolean).join(" · ")}
            </div>
          )}
        </div>
      ) : model ? (
        <div class="mb-body">
          {glanceIsQuiet(model) ? <div class="mb-quiet">All quiet</div> : (
            <>
              <NeedsYou model={model} />
              <NowList model={model} />
              <StatusRow model={model} />
              <QuickActions model={model} />
            </>
          )}
          <div class="mb-shortcuts" role="group" aria-label="Shortcuts">
            <ListRow icon="mic" title="Start voice" onClick={() => sendMenubarAction("voice")} />
            <ListRow icon="server" title="Background tasks" onClick={() => sendMenubarAction("running")} />
          </div>
        </div>
      ) : (
        <>
          {/* A count shows only when it is above 0 (a tile that says 0 needs nothing); with all three at 0 the row is left out.
              Open Mini below and Background tasks still reach the same places. */}
          {(snap.pendingApprovals > 0 || snap.services > 0 || snap.routines > 0) && <div class="mb-metrics">
            {snap.pendingApprovals > 0 && <button
              type="button"
              class="mb-stat attn"
              aria-label={`Pending approvals: ${snap.pendingApprovals}`}
              onClick={() => sendMenubarAction("open")}
            >
              <span class="v">{snap.pendingApprovals}</span>
              <span class="k">Approvals</span>
            </button>}
            {snap.services > 0 && <button
              type="button"
              class="mb-stat"
              aria-label={`Running services: ${snap.services}`}
              onClick={() => sendMenubarAction("running")}
            >
              <span class="v">{snap.services}</span>
              <span class="k">Services</span>
            </button>}
            {snap.routines > 0 && <button
              type="button"
              class="mb-stat"
              aria-label={`Scheduled routines: ${snap.routines}`}
              onClick={() => sendMenubarAction("running")}
            >
              <span class="v">{snap.routines}</span>
              <span class="k">Routines</span>
            </button>}
          </div>}

          <div class="mb-list" role="group" aria-label="Quick actions">
            <ListRow icon="zap" title="Command palette" meta={<Kbd>{formatChord(GLOBAL_PALETTE_CHORD, os)}</Kbd>} onClick={() => sendMenubarAction("palette")} />
            <ListRow icon="mic" title="Start voice" onClick={() => sendMenubarAction("voice")} />
            <ListRow icon="server" title="Background tasks" onClick={() => sendMenubarAction("running")} />
            {/* Settings is the gear in the head above; a row here would say it twice. */}
          </div>
        </>
      )}

      <div class="mb-foot">
        <Button kind="primary" size="sm" style={{ flex: 1 }} onClick={() => sendMenubarAction("open")}>
          {locked ? "Open & Unlock Mini" : "Open Mini"}
        </Button>
        {model && !locked && (
          <Button kind="ghost" size="sm" onClick={() => { void sendGlanceAct({ kind: "open", target: "customize" }); }}>
            Customize…
          </Button>
        )}
        <Button kind="ghost" size="sm" onClick={() => sendMenubarAction("quit")}>
          Quit Mini
        </Button>
      </div>
    </div>
  );
}
