// Whether the portal answers now. The host knows from its own calls and its live feed, and answers from this computer, so asking
// it costs the portal nothing. The Portal app says it is offline by this, and reads again when the connection is back.
import { createContext } from "preact";
import { useContext, useEffect, useState } from "preact/hooks";
import { hostStatus, isSessionEnded, mini, toPortalError } from "./host";

/** How often the host is asked while the portal answers, and while it does not. */
const CALM_MS = 15_000, CUT_MS = 4_000, FEED_TRIED_MS = 3_000;
const CODES = new Set(["network_error", "upstream_error", "timeout"]);

/** The portal gave no answer: neither a refusal nor a sign-in that ended. */
export const notReached = (e: unknown): boolean => !isSessionEnded(e) && CODES.has(toPortalError(e).code);

const askers = new Set<() => void>();
/** A read failed for want of a connection: ask the host now, not at the next turn. */
export function lookAgain(): void { for (const ask of askers) ask(); }

/** True while the host cannot reach the account's portal. */
export function useOffline(account: string): boolean {
  const [cut, setCut] = useState(false);
  useEffect(() => setCut(false), [account]);
  useEffect(() => {
    let live = true;
    const ask = () => {
      hostStatus().then((s) => {
        const status = s?.portals?.find((p) => p.id === account)?.status;
        if (live && status) setCut(status === "offline");
      }, () => { /* the host itself does not answer: nothing new is known */ });
    };
    ask();
    askers.add(ask);
    // The host's live feed stopped or is open again. It knows a stopped one for a lost connection only once it has tried to open it again.
    let again: ReturnType<typeof setTimeout> | undefined;
    const offFeed = mini.on?.("portal.feed", () => { ask(); clearTimeout(again); again = setTimeout(ask, FEED_TRIED_MS); });
    const stop = mini.activeInterval?.(ask, cut ? CUT_MS : CALM_MS, { resume: "always" });
    return () => { live = false; askers.delete(ask); clearTimeout(again); offFeed?.(); stop?.(); };
  }, [account, cut]);
  return cut;
}

/** Whether the page stands under the line that says "You are offline" (app.tsx). */
export const UnderOfflineLine = createContext(false);
/** This read failed only because there is no connection, and the line over the page says so already. */
export const useSaidOver = (e: unknown): boolean => useContext(UnderOfflineLine) && !!e && notReached(e);
