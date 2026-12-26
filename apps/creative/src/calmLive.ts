// Keep the room calm (Labs, calm.ts): a paused person's reactions stop reaching everyone else's screen. The live session
// hears reactions through presence, so it is given the room with those reactions left out of what it hears; everything
// else (hands, focus, other apps' presence) passes through untouched. Reactions stream's own files are not changed.
import { LIVE_KEY, type LiveRoom } from "@mini/sdk";

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

/** `room` as a live session sees it, with the reactions of the people `quiet()` names left out. */
export function calmLiveRoom(room: LiveRoom, quiet: () => ReadonlySet<string>): LiveRoom {
  return {
    get scope() { return room.scope; },
    get capabilities() { return room.capabilities; },
    arrangement: () => room.arrangement(),
    arrange: (patch) => room.arrange(patch),
    presence: () => {
      const peers = room.presence();
      const q = quiet();
      if (q.size === 0) return peers;
      return peers.map((p) => {
        const signal = p.live?.[LIVE_KEY];
        if (!q.has(p.id) || !isRecord(signal) || !("reaction" in signal)) return p;
        const { reaction: _paused, ...rest } = signal;
        return { ...p, live: { ...p.live, [LIVE_KEY]: rest } };
      });
    },
    setPresence: (p) => room.setPresence(p),
    subscribe: (type, cb) => room.subscribe(type, cb),
  };
}
