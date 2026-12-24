// Questions a search put to the apps, let go when nobody waits for the answers any more.
//
// The window has six connections to Mini, for everything: the search, opening a view, saving. A question an app is slow to
// answer holds one until the host gives up on the app (30 seconds), so an app that hangs, asked again at each pause in the
// typing, would soon hold them all and nothing else in Mini would answer. Only for actions that change nothing.
import type { InvokeRequest, InvokeResponse } from "@mini/types";
import { SEARCH_SOURCE_TIMEOUT_MS } from "./crossSearch";

export type StoppableInvoke = (r: InvokeRequest, init?: { signal: AbortSignal }) => Promise<InvokeResponse>;

/** `invoke` for one search: `stop` ends what is still out, and a question the search has stopped waiting for ends by itself. */
export function lettingGo(invoke: StoppableInvoke, after = SEARCH_SOURCE_TIMEOUT_MS): { invoke: (r: InvokeRequest) => Promise<InvokeResponse>; stop: () => void } {
  const out = new Set<AbortController>();
  return {
    invoke: async (r) => {
      const c = new AbortController(), t = setTimeout(() => c.abort(), after);
      out.add(c);
      try { return await invoke(r, { signal: c.signal }); } finally { clearTimeout(t); out.delete(c); }
    },
    stop: () => { for (const c of out) c.abort(); },
  };
}
