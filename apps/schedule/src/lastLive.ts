// When this computer's copy of a team's schedule was last known to be up to date. Other apps are answered from that copy
// (`schedule.events.list.v1`), and it moves only while Schedule is open there: an answer that is days old says so (`asOf`).
import { mini } from "@mini/sdk";
import { useEffect } from "preact/hooks";
import { liveKey } from "./liveKey";

const EVERY_MS = 30 * 60_000;

/** Keeps the time while the schedule is live, on opening, now and then, and on leaving. `scopeKey` null: nothing to keep, as in a personal workspace. */
export function useLastLive(scopeKey: string | null, live: boolean): void {
  useEffect(() => {
    if (!scopeKey || !live) return;
    const keep = () => { void mini.cap("storage.kv", "set", { key: liveKey(scopeKey), value: Date.now() }).catch(() => { /* not kept: the answer then says nothing of its age */ }); };
    keep();
    // Also while it is out of sight, as the room goes on there: only this one time is written.
    const timer = setInterval(keep, EVERY_MS);
    return () => { clearInterval(timer); keep(); };
  }, [scopeKey, live]);
}
