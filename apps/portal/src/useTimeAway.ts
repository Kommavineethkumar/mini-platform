// Who is away, for every place that shows or picks a person. It is read when it is shown and again when the Portal says that something
// changed (`time_away.changed` says no more than that). Nothing waits for it: until it is there, and where it cannot be read, nothing
// is said. A guest does not ask, and a Portal without it answers null.
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "./host";
import { useResource, type Resource } from "./kitx";
import * as api from "./portal";
import type { Session } from "./session";
import type { AwayRead } from "./timeAway";
import { readAway } from "./timeAwayApi";
import { bare } from "./util";

/** A morning or a day may have ended since it was drawn. */
const LOOK_MS = 60_000;
const heard = new Set<() => void>();
/** This page changed something: every place that shows it reads it again. */
export function tellAway() { for (const read of [...heard]) read(); }

export function useTimeAway(s: Session, on = true): Resource<AwayRead | null> & { now: Date } {
  const org = bare(s.org.id), reads = on && s.role !== "guest";
  const res = useResource<AwayRead | null>(() => api.orMissing(readAway(org)), [s.account, org, s.me.user.id], !reads, []);
  const again = useRef(res.reload);
  again.current = res.reload;
  const [, tick] = useState(0);
  useEffect(() => {
    if (!reads) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = () => { timer ??= setTimeout(() => { timer = undefined; void again.current(); }, 250); };
    const now = () => { void again.current(); };
    heard.add(now);
    const offs: ((() => void) | undefined)[] = [];
    try {
      // After a lost connection what was missed is not told one by one: `portal.resync` says to read again.
      for (const kind of ["portal.event", "portal.resync"] as const) offs.push(mini.on?.(kind as string, (raw) => {
        const e = raw as { action?: unknown; account?: unknown; orgId?: unknown } | null;
        if ((kind === "portal.resync" || e?.action === "time_away.changed") && e?.account === s.account && typeof e.orgId === "string" && bare(e.orgId) === org) read();
      }));
    } catch { /* outside the shell nothing says so */ }
    return () => { heard.delete(now); clearTimeout(timer); for (const off of offs) off?.(); };
  }, [reads, s.account, org]);
  const shows = !!res.data?.away.length;
  useEffect(() => {
    if (!shows) return;
    try { return mini.activeInterval?.(() => tick((n) => n + 1), LOOK_MS); } catch { return; /* it is right again when it is next drawn */ }
  }, [shows]);
  return { ...res, now: new Date() };
}
