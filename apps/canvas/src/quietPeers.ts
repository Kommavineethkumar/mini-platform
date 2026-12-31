// A timer, a dot vote and the dots in it travel in presence (timer.ts, vote.ts), and a view that is out of sight sends none: whoever
// looked something up in another app for most of a minute took their timer off everyone's board with them, their dots out of the
// count, and, if the vote was theirs, everybody's dots. Somebody who went quiet is not somebody who left, which their view says at once.
import { COLLAB_LIMITS, type CollabPeer } from "@mini/types";
import { liveTimer } from "./timer";
import { liveBallot, liveVote } from "./vote";

/** Two heartbeats missed. Who leaves says so, and has been heard more recently than this. */
const silentMs = () => 2 * COLLAB_LIMITS.presenceMs;
/** After this long they are taken to be gone: their computer may be off, and nobody else can end their vote. */
export const QUIET_MAX_MS = 10 * 60_000;

type Peer = Pick<CollabPeer, "id" | "live"> & { session?: string; at?: number };

/** The people on the board, and after them those who only went quiet while a timer, a vote or dots of theirs are up. Asked again whenever who is here changes. */
export function quietPeers(): <P extends Peer>(room: unknown, here: readonly P[], now: number) => readonly P[] {
  let of: unknown;
  const heard = new Map<string, { peer: Peer; at: number }>(), quiet = new Map<string, { peer: Peer; since: number }>();
  return <P extends Peer>(room: unknown, here: readonly P[], now: number): readonly P[] => {
    if (room !== of) { of = room; heard.clear(); quiet.clear(); }
    const sessions = new Set(here.map((p) => p.session));
    for (const [session, was] of heard) {
      if (sessions.has(session)) continue;
      heard.delete(session);
      if (now - was.at >= silentMs() && (liveTimer(was.peer) || liveVote(was.peer) || liveBallot(was.peer))) quiet.set(session, { peer: was.peer, since: now });
    }
    for (const p of here) {
      if (!p.session) continue;
      const was = heard.get(p.session);
      // Back, by this view or another one of theirs: what that one says counts.
      if (!was) for (const [session, q] of quiet) if (q.peer.id === p.id) quiet.delete(session);
      if (!was || was.peer.at !== p.at) heard.set(p.session, { peer: p, at: now }); else was.peer = p;
    }
    for (const [session, q] of quiet) if (now - q.since > QUIET_MAX_MS) quiet.delete(session);
    return quiet.size ? [...here, ...[...quiet.values()].map((q) => q.peer as P)] : here;
  };
}
