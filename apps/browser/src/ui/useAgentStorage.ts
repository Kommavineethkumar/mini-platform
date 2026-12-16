// Reads one site's agent storage for a screen and reads it again whenever it changes, whoever changed it: an agent writing
// through an action, the person removing an entry, or another Browser view. The host's `storage.changed` word names the key,
// never a value, so the value is read afresh each time.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { agentStorageKey, readSiteStorage, type AgentSiteStore } from "../agentStorage";
import { KV } from "../core/types";
import { mini } from "../mini";

/**
 * The command the shell sends when Settings > Privacy deleted agent storage (the same name as `AGENT_STORAGE_CLEARED_COMMAND` in
 * ui/shell/src/state/historyCleared.ts). The host also says so with one `storage.changed` word naming the prefix (handled below);
 * this command is the shell's own word to the Browser frames it holds, so an open Agent storage view, Site information and the
 * X-ray line learn that what they show is gone even when the host's word is late or was missed.
 */
export const AGENT_STORAGE_CLEARED_COMMAND = "agentStorage.cleared";

export interface AgentStorageRead {
  /** What is kept for the site; null until the first read, and while there is no site. */
  store: AgentSiteStore | null;
  /** The last read did not work, so what is shown (if anything) may be out of date. */
  failed: boolean;
  /** Read again now. */
  reload: (stillCurrent?: () => boolean) => Promise<void>;
}

/** What the last answer was and which site it was about, so an answer is never shown under another site's name. */
interface Answer { origin: string; store: AgentSiteStore | null; failed: boolean }

/** `origin` is the site's origin, or undefined when there is no site to read (a private tab, a page that is not on the web). */
export function useAgentStorage(origin: string | undefined): AgentStorageRead {
  const [answer, setAnswer] = useState<Answer | null>(null);
  // Only the newest read may answer, so a slow read of a site left behind never replaces the one now shown.
  const latest = useRef(0);
  // The site the screen is on right now. A `reload` held by an older render (a button pressed on the last site, whose write
  // finishes after the tab has moved on) must not read or answer for a site that is no longer shown.
  const originRef = useRef(origin);
  originRef.current = origin;
  const reload = useCallback(async (stillCurrent: () => boolean = () => true) => {
    if (!origin || originRef.current !== origin || !stillCurrent()) return;
    const n = ++latest.current;
    try {
      const next = await readSiteStorage(origin);
      if (latest.current === n && stillCurrent()) setAnswer({ origin, store: next, failed: false });
    } catch {
      if (latest.current === n && stillCurrent()) setAnswer((was) => ({ origin, store: was?.origin === origin ? was.store : null, failed: true }));
    }
  }, [origin]);
  useEffect(() => {
    latest.current++;
    setAnswer(null);
    if (!origin) return;
    void reload();
    if (typeof mini.on !== "function") return;
    const key = agentStorageKey(origin);
    const again = () => { void reload(); };
    const offChanged = mini.on("storage.changed", (event: { appId?: string; workspace?: string; key?: string; prefix?: string } | undefined) => {
      // The host's "delete agent storage" removes every site at once and names the prefix instead of each key.
      if (!event || (event.key !== key && event.prefix !== KV.agentStoragePrefix)) return;
      if (event.appId && mini.app?.id && event.appId !== mini.app.id) return;
      if (event.workspace && mini.context?.workspace && event.workspace !== mini.context.workspace) return;
      again();
    });
    // A view that missed words while it was away (asleep, or behind a busy host) reads again when it is back.
    const offHello = mini.on("hello", again);
    const offLagged = mini.on("events.lagged", again);
    const offCleared = mini.on("command", (cmd: { name?: string } | null | undefined) => {
      if (cmd?.name === AGENT_STORAGE_CLEARED_COMMAND) again();
    });
    return () => { latest.current++; offChanged?.(); offHello?.(); offLagged?.(); offCleared?.(); };
  }, [origin, reload]);
  // Answers about another site are not shown, even for the one render before the effect above clears them.
  const current = origin && answer?.origin === origin ? answer : null;
  return { store: current?.store ?? null, failed: current?.failed ?? false, reload };
}
