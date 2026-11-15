import { useEffect, useState } from "preact/hooks";
import { api, HostError } from "../../api/client";
import { useLoad } from "../common/hooks";

/** Serial polling, stopped permanently after a remote/unsupported shell refuses management. */
export function useRelayStatus(paused = false) {
  const [unavailable, setUnavailable] = useState(false);
  const load = useLoad(async () => {
    try { return await api.relay(); }
    catch (error) {
      if (error instanceof HostError && [401, 403, 404].includes(error.status)) setUnavailable(true);
      throw error;
    }
  }, []);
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
