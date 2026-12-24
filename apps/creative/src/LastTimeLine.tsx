// Carry on from last time (lastTime.ts): the one line over a new session's empty board, and what finds it.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, IconButton } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { Kind, Opening, SessionInfo } from "./model";
import { earlierSessions, lastTimeText, putAway, putAwayNow, readLastTime, type LastTime } from "./lastTime";

/**
 * What the last session of this kind left to do, for the line; null while there is nothing to offer. `open`: this board can take
 * it now (empty when it was opened, live, not ended, nothing brought in yet) and `scope` is the team's, null for a personal one.
 */
export function useLastTime({ scope, opening, kind, sessions, open, onFound }: {
  scope: string | null; opening: Opening; kind: Kind; sessions: readonly { id: string; value: SessionInfo }[]; open: boolean; onFound: (text: string) => void;
}): { offer: LastTime | null; close: () => void } {
  const [away, setAway] = useState(() => putAway(opening.session));
  const [found, setFound] = useState<LastTime | null>(null);
  const look = open && !away && scope !== null;
  const earlier = useMemo(() => (look ? earlierSessions(sessions, opening, kind) : []), [look, sessions, opening, kind]);
  // The list says the same again on every write to it: only other sessions to look at read them again.
  const key = earlier.map((e) => e.session).join(" ");
  const now = useRef({ earlier, sessions, onFound });
  now.current = { earlier, sessions, onFound };
  useEffect(() => {
    if (!key || scope === null) { setFound(null); return; }
    let live = true;
    const listed = (s: string) => now.current.sessions.some((e) => e.id === s);
    void readLastTime(mini.collab, scope, now.current.earlier, opening.session, listed).then((l) => {
      if (!live) return;
      setFound(l);
      if (l) now.current.onFound(lastTimeText(l, opening.title));
    });
    return () => { live = false; };
  }, [key, scope, opening.session]);
  return { offer: look && found && earlier.some((e) => e.session === found.session) ? found : null, close: () => { putAwayNow(opening.session); setAway(true); } };
}

export function LastTimeLine({ last, title, onBring, onClose }: { last: LastTime; title: string; onBring: () => void; onClose: () => void }) {
  return (
    <section class="catch-up last-time" aria-label="From last time">
      <span class="catch-text">{lastTimeText(last, title)}</span>
      <span class="catch-actions">
        <Button size="sm" onClick={onBring}>{last.cards.length === 1 ? "Bring it in" : "Bring them in"}</Button>
        <IconButton icon="x" label="Dismiss" size={14} onClick={onClose} />
      </span>
    </section>
  );
}
