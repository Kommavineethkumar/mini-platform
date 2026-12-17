// Native Menu Bar Extra popover UI (?menubar=1). It draws the glance model the main shell publishes (state/glanceModel.ts)
// and falls back to the background snapshot's counts until one arrives. Strict lock redaction when locked (Item 11).
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Icon, IconButton, Kbd, platformKind } from "@mini/kit";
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

const FOCUSABLE = "button:not(:disabled), a[href], [tabindex='0']";

/** The head's one line under the name: what Mini is doing right now, in a few plain words. */
export function headLine(o: { locked: boolean; pausedUntil: number | null; now: number; waiting: number; running: number }): string {
  if (o.locked) return "Locked";
  if (o.pausedUntil && o.pausedUntil > o.now) {
    const mins = Math.max(1, Math.ceil((o.pausedUntil - o.now) / 60_000));
    return `Paused · ${mins} min left`;
  }
  const parts = [o.waiting > 0 && `${o.waiting} waiting for you`, o.running > 0 && `${o.running} running`].filter(Boolean);
  return parts.length ? parts.join(" · ") : "Up to date";
}

/** How much of the pause is left, 0 to 1, for the thin line under the head. */
const pauseLeft = (pausedUntil: number, now: number) => Math.min(1, Math.max(0, (pausedUntil - now) / (PAUSE_MINUTES * 60_000)));

/** The three places a person jumps to from here. One press each; the palette shows its system-wide key. */
function Launcher({ compact }: { compact?: boolean }) {
  return (
    <div class={`mb-list${compact ? " compact" : ""}`} role="group" aria-label="Shortcuts">
      <button type="button" class="mb-tile" onClick={() => sendMenubarAction("palette")}>
        <span class="mb-tile-ico"><Icon name="zap" size={16} /></span>
        <span class="mb-tile-t">Command palette</span>
        <Kbd>{formatChord(GLOBAL_PALETTE_CHORD, os)}</Kbd>
      </button>
      <button type="button" class="mb-tile" onClick={() => sendMenubarAction("voice")}>
        <span class="mb-tile-ico"><Icon name="mic" size={16} /></span>
        <span class="mb-tile-t">Start voice</span>
      </button>
      <button type="button" class="mb-tile" onClick={() => sendMenubarAction("running")}>
        <span class="mb-tile-ico"><Icon name="server" size={16} /></span>
        <span class="mb-tile-t">Background tasks</span>
      </button>
    </div>
  );
}

export function MenuBarPopover() {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    requestMenubarReady();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeMenubarPopover();
        return;
      }
      // Up and Down walk every control in order, Home and End jump to the ends: the whole popover works from the keyboard.
      if (e.altKey || e.metaKey || e.ctrlKey) return;
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End") return;
      const all = [...(root.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])];
      if (!all.length) return;
      e.preventDefault();
      const at = all.indexOf(document.activeElement as HTMLElement);
      const next = e.key === "Home" ? 0 : e.key === "End" ? all.length - 1
        : e.key === "ArrowDown" ? (at + 1) % all.length : (at <= 0 ? all.length - 1 : at - 1);
      all[next]?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const { shown, snapshot: snap } = menubarSession.value;
  // The pause countdown moves while the popover is up, and only then.
  const [now, setNow] = useState(() => Date.now());
  const pausing = shown && !snap.locked && snap.pausedUntil !== null;
  useEffect(() => {
    if (!pausing) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(t);
  }, [pausing, snap.pausedUntil]);
  const paused = !snap.locked && snap.pausedUntil !== null && snap.pausedUntil > Math.max(now, Date.now());
  // The desktop learns of a lock before the main shell republishes: a model made for an unlocked session is not drawn then.
  const model = glance.value && (!snap.locked || glance.value.audience === "locked") ? glance.value : null;
  const locked = snap.locked || model?.audience === "locked";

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

  const waiting = model ? model.counts.requests : snap.pendingApprovals;
  const running = model ? model.counts.activities : 0;
  const line = headLine({ locked, pausedUntil: snap.pausedUntil, now: Date.now(), waiting, running });
  const mood = locked ? "locked" : paused ? "paused" : waiting > 0 ? "attn" : running > 0 ? "busy" : "calm";

  return (
    // `is-open` is on only while the window is up, so the open motion plays again each time the popover appears.
    <div class={`mb-pop${shown ? " is-open" : ""}`} data-mood={mood} role="dialog" aria-label="Mini menu bar status" ref={root}>
      <div class="sr-only" role="status" aria-live="polite" aria-atomic="true">{said}</div>
      <div class="mb-head">
        <span class={`mb-dot${locked ? " locked" : paused ? " paused" : ""}`} aria-hidden="true" />
        <div class="mb-title">
          <span class="mb-name">Mini</span>
          <span class="mb-line" key={line}>{line}</span>
        </div>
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
        {!locked && <IconButton icon="gear" label="Settings" onClick={() => sendMenubarAction("settings")} />}
      </div>
      {paused && snap.pausedUntil !== null && (
        <div class="mb-pause" aria-hidden="true"><span style={{ transform: `scaleX(${pauseLeft(snap.pausedUntil, Date.now())})` }} /></div>
      )}

      {locked ? (
        <div class="mb-locked-card" role="status">
          <span class="mb-locked-ico"><Icon name="lock" size={20} color="var(--muted)" /></span>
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
          {glanceIsQuiet(model) ? (
            <div class="mb-calm">
              <span class="mb-calm-orb" aria-hidden="true"><Icon name="check" size={18} /></span>
              <div class="mb-quiet">All quiet</div>
              <div class="mb-calm-sub">Nothing needs you right now.</div>
            </div>
          ) : (
            <>
              <NeedsYou model={model} />
              <NowList model={model} />
              <StatusRow model={model} />
              <QuickActions model={model} />
            </>
          )}
        </div>
      ) : (
        <div class="mb-body">
          {/* A count shows only when it is above 0 (a tile that says 0 needs nothing); with all three at 0 the row is left out.
              Open Mini below and Background tasks still reach the same places. Settings is the gear in the head. */}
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
        </div>
      )}
      {/* The launcher sits outside the scrolling body, so it is always in reach; it is smaller when the body has things to show. */}
      {!locked && <Launcher compact={!!model && !glanceIsQuiet(model)} />}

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
