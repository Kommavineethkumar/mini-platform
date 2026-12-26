// Carry on from last time (lastTime.ts): the one line over a new session's empty board, and what finds it.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, IconButton } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { CollabScope } from "@mini/types";
import { taskPlace, useBoardReads } from "./cardTasks";
import type { Kind, Opening, SessionInfo } from "./model";
import { earlierSessions, lastTimeText, putAway, putAwayNow, readLastTime, type LastTime } from "./lastTime";
import { BOARD_WAIT_MS, sinceThen, tasksIn } from "./lastTimeTasks";

/**
 * What the last session of this kind left to do, for the line; null while there is nothing to offer. `open`: this board can take
 * it now (empty when it was opened, live, not ended, nothing brought in yet) and `team` is the scope, null for a personal one.
 * Where some of it became tasks, the line waits a short moment for what the Board says of them, and changes when that comes later.
 */
export function useLastTime({ team, opening, kind, sessions, open, onFound }: {
  team: CollabScope | null; opening: Opening; kind: Kind; sessions: readonly { id: string; value: SessionInfo }[]; open: boolean; onFound: (text: string) => void;
}): { offer: LastTime | null; close: () => void } {
  const [away, setAway] = useState(() => putAway(opening.session));
  const [found, setFound] = useState<LastTime | null>(null);
  const scope = team?.key ?? null;
  const look = open && !away && scope !== null;
  const earlier = useMemo(() => (look ? earlierSessions(sessions, opening, kind) : []), [look, sessions, opening, kind]);
  // The list says the same again on every write to it: only other sessions to look at read them again.
  const key = earlier.map((e) => e.session).join(" ");
  const now = useRef({ earlier, sessions });
  now.current = { earlier, sessions };
  useEffect(() => {
    if (!key || scope === null) { setFound(null); return; }
    let live = true;
    const listed = (s: string) => now.current.sessions.some((e) => e.id === s);
    void readLastTime(mini.collab, scope, now.current.earlier, opening.session, listed).then((l) => { if (live) setFound(l); });
    return () => { live = false; };
  }, [key, scope, opening.session]);
  const place = useMemo(() => taskPlace(team ?? undefined), [scope, team?.account]);
  const tasks = useMemo(() => (found ? tasksIn(found) : []), [found]);
  const asked = tasks.length > 0 ? place : undefined, reads = useBoardReads(asked, tasks);
  const told = !asked || tasks.every((t) => reads.tried.has(t));
  const [waited, setWaited] = useState<LastTime | null>(null);
  useEffect(() => {
    if (!found || told) return;
    const timer = setTimeout(() => setWaited(found), BOARD_WAIT_MS);
    return () => clearTimeout(timer);
  }, [found, told]);
  const shows = look && found !== null && (told || waited === found) && earlier.some((e) => e.session === found.session);
  const offer = useMemo(() => (shows && found ? sinceThen(found, reads.installed ? reads.read : null) : null), [shows, found, reads]);
  // Heard when it shows, and again when the Board changes what it says.
  useEffect(() => { if (offer) onFound(lastTimeText(offer, opening.title)); }, [offer?.session, offer?.cards.length, offer?.done]);
  return { offer, close: () => { putAwayNow(opening.session); setAway(true); } };
}

export function LastTimeLine({ last, title, onBring, onClose }: { last: LastTime; title: string; onBring: () => void; onClose: () => void }) {
  return (
    <section class="catch-up last-time" aria-label="From last time">
      <span class="catch-text">{lastTimeText(last, title)}</span>
      <span class="catch-actions">
        {last.cards.length > 0 && <Button size="sm" onClick={onBring}>{last.cards.length === 1 ? "Bring it in" : "Bring them in"}</Button>}
        <IconButton icon="x" label="Dismiss" size={14} onClick={onClose} />
      </span>
    </section>
  );
}
