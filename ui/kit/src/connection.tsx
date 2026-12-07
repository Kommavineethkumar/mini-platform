// ConnectionPill: one glyph, one word and one colour for a live link, a link coming back and a link that is down.
// The glyph has a different shape per state (filled disc, partial ring, struck ring) and the word is always written, so
// state is never colour alone. The pill is a polite live region: a change of state is read out without taking focus.
// CSS in flow.css; colours are the --conn-* tokens.
import "./flow.css";

/** Where writes queue while the link is down, `note` says so beside the word (not shown when live). */
export const OFFLINE_QUEUE_NOTE = "Saved on this device, will sync when you reconnect";

export type ConnectionState = "live" | "reconnecting" | "offline";

export const CONNECTION_WORD: Record<ConnectionState, string> = { live: "Live", reconnecting: "Reconnecting", offline: "Offline" };

/** The latency worth showing: only for a live link, rounded, never negative or NaN. */
export function latencyText(state: ConnectionState, latencyMs: number | undefined): string | null {
  if (state !== "live" || latencyMs === undefined || !Number.isFinite(latencyMs) || latencyMs < 0) return null;
  return `${Math.round(latencyMs)} ms`;
}

function Glyph({ state }: { state: ConnectionState }) {
  return (
    <svg class="conn-glyph" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
      {state === "live" && <circle cx="8" cy="8" r="5" fill="currentColor" stroke="none" />}
      {state === "reconnecting" && <path class="conn-spin" d="M8 2.5a5.5 5.5 0 1 1-5.5 5.5" />}
      {state === "offline" && (
        <>
          <circle cx="8" cy="8" r="5.5" />
          <path d="M4.2 11.8 11.8 4.2" />
        </>
      )}
    </svg>
  );
}

/**
 * `state` picks the word, glyph and colour. `latencyMs` is shown beside "Live" only. `label` names what is connected
 * and is read out with the state ("Studio Mac, Offline"); it is not drawn.
 */
export function ConnectionPill({ state, latencyMs, label, note }: { state: ConnectionState; latencyMs?: number; label?: string; note?: string }) {
  const lat = latencyText(state, latencyMs);
  return (
    <span class="conn-pill" data-state={state} role="status" aria-live="polite" aria-atomic="true">
      <Glyph state={state} />
      {label && <span class="sr-only">{label}, </span>}
      <span class="conn-word">{CONNECTION_WORD[state]}</span>
      {lat && <span class="conn-lat">{lat}</span>}
      {note && state !== "live" && <span class="conn-note">{note}</span>}
    </span>
  );
}
