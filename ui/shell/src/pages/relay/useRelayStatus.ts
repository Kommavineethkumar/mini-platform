import { useEffect, useRef } from "preact/hooks";
import { api, HostError } from "../../api/client";
import { eventTaps } from "../../state/store";
import { useLoad, useVisiblePoll } from "../common/hooks";
import type { RelaySnapshot } from "./model";

const ACTIVE_POLL_MS = 2000;

/**
 * Serial polling + instant WebSocket wakeup on `relay.status` / `relay.sessions.changed`,
 * stopped permanently after a remote/unsupported shell refuses management.
 * Callers like the ambient TopBand pass a longer `idlePollMs` when Relay is `stopped`.
 */
export function useRelayStatus(paused = false, opts?: { activePollMs?: number; idlePollMs?: number }) {
  // A refusal must block requests immediately, including a resume before the next render.
  const refused = useRef(false);
  const request = useRef<Promise<RelaySnapshot> | null>(null);
  const load = useLoad(async () => {
    if (paused || refused.current) return undefined;
    // Reuse an unfinished request if interest returns before it settles.
    if (!request.current) request.current = api.relay().catch((error: unknown) => {
      if (error instanceof HostError && [401, 403, 404].includes(error.status)) refused.current = true;
      throw error;
    }).finally(() => { request.current = null; });
    return request.current;
  }, [paused]);
  const unavailable = refused.current;
  const idleStopped = !load.error && load.data?.status.state === "stopped";
  const activeMs = opts?.activePollMs ?? ACTIVE_POLL_MS;
  const pollMs = idleStopped ? (opts?.idlePollMs ?? activeMs) : activeMs;
  useEffect(() => {
    if (paused || unavailable) return;
    const tap = (ev: { type?: string }) => {
      if (ev.type === "relay.status" || ev.type === "relay.sessions.changed") {
        void load.reload();
      }
    };
    eventTaps.add(tap);
    return () => { eventTaps.delete(tap); };
  }, [paused, unavailable, load.reload]);
  // Serial, and only while the window can be seen; the WebSocket wakeup above covers changes in between.
  useVisiblePoll(load.reload, pollMs, !paused && !unavailable && !load.loading);
  return { ...load, unavailable };
}
