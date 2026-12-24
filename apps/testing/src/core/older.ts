// A Mini from before saved keys could be sent would ignore `attach` and send the request without the key: the person would test
// something else than they think. `minHost` cannot tell the two apart (both are 0.1.1-beta.2), so the host is asked, once.
import type { Cap } from "./store";
import type { Wire } from "./types";

/**
 * Can this Mini add a saved key? It is given a time limit below the smallest it takes, which a Mini that knows about limits, and
 * so about keys, refuses before it does anything. An older one tries port 1 of this computer, where nothing listens.
 */
async function addsKeys(cap: Cap): Promise<boolean> {
  try { await cap("net.fetch", "request", { method: "GET", url: "http://127.0.0.1:1/", timeoutMs: 1 }); return false; } catch (e) { return (e as { code?: unknown } | null)?.code === "invalid_input"; }
}

/** Sends through Mini, and never with a key this Mini would leave out. */
export function sender(cap: Cap): <T>(w: Wire) => Promise<T> {
  let known: Promise<boolean> | undefined;
  return async <T>(w: Wire): Promise<T> => {
    if (w.attach) {
      known ??= addsKeys(cap);
      if (!(await known)) { known = undefined; throw Object.assign(new Error("This Mini is too old to add a key from Vault to a request, so nothing was sent."), { code: "unsupported", detail: { reason: "older_mini" } }); }
    }
    return cap<T>("net.fetch", "request", w);
  };
}
