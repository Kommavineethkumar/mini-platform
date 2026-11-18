import { useEffect, useRef } from "preact/hooks";
import { api, HostError } from "../../api/client";
import { useLoad } from "../common/hooks";
import type { RelaySnapshot } from "./model";

/** Serial polling, stopped permanently after a remote/unsupported shell refuses management. */
export function useRelayStatus(paused = false) {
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
  useEffect(() => {
    if (paused || unavailable || load.loading) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      await load.reload();
      if (live) timer = setTimeout(poll, 2000);
    };
    timer = setTimeout(poll, 2000);
    return () => { live = false; clearTimeout(timer); };
  }, [paused, unavailable, load.loading, load.reload]);
  return { ...load, unavailable };
}
