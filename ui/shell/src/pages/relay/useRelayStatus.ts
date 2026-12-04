import { useEffect, useRef } from "preact/hooks";
import { api, HostError } from "../../api/client";
import { eventTaps } from "../../state/store";
import { useLoad } from "../common/hooks";
import type { RelaySnapshot } from "./model";

const ACTIVE_POLL_MS = 2000;

/**
 * Serial polling + instant WebSocket wakeup on `relay.status` / `relay.sessions.changed`,
 * stopped permanently after a remote/unsupported shell refuses management.
 * Callers like the ambient TopBand pass a longer `idlePollMs` when Relay is `stopped`.
 */
export function useRelayStatus(paused = false, opts?: { idlePollMs?: number }) {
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
  const pollMs = idleStopped ? (opts?.idlePollMs ?? ACTIVE_POLL_MS) : ACTIVE_POLL_MS;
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
  useEffect(() => {
    if (paused || unavailable || load.loading) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      await load.reload();
      if (live) timer = setTimeout(poll, pollMs);
    };
    timer = setTimeout(poll, pollMs);
    return () => { live = false; clearTimeout(timer); };
  }, [paused, unavailable, load.loading, load.reload, pollMs]);
  return { ...load, unavailable };
}
