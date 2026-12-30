// Welcome home (Labs): a session with no time counts as "just started" for its first minutes, and the list alone cannot say
// that it is over already. While there are such sessions, their rooms are read for the one thing that says so, the live
// session's end. Presence is off, so nobody is shown as being there, and nothing is written.
import { useEffect, useState } from "preact/hooks";
import { LIVE_KEY, mini, parseLiveState, type MiniCollab } from "@mini/sdk";
import { roomOf, validItem } from "./model";

const NONE: ReadonlySet<string> = new Set();

/** Those of `sessions` whose live session has ended, followed while they are asked about. */
export function useEndedRooms(sessions: readonly string[]): ReadonlySet<string> {
  const [ended, setEnded] = useState(NONE);
  const key = [...sessions].sort().join(" ");
  useEffect(() => {
    const c = (mini as { collab?: MiniCollab }).collab;
    if (!key || !c?.room) return;
    const rooms: { close(): void }[] = [];
    let gone = false;
    for (const session of key.split(" ")) void (async () => {
      try {
        const room = await c.room<unknown, unknown>(roomOf(session), { validate: validItem, presenceMs: 0 });
        if (gone) { room.close(); return; }
        rooms.push(room);
        const read = () => {
          const over = parseLiveState(room.arrangement()[LIVE_KEY])?.endedAt != null;
          setEnded((was) => {
            if (was.has(session) === over) return was;
            const next = new Set(was);
            if (over) next.add(session); else next.delete(session);
            return next;
          });
        };
        room.subscribe("arrange", read);
        room.subscribe("status", read);
        read();
      } catch { /* a room that cannot be read stays as the list has it */ }
    })();
    return () => { gone = true; for (const r of rooms) r.close(); };
  }, [key]);
  return ended;
}
