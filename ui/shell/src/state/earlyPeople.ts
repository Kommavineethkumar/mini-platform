// Who is here, heard before anything in this window listened. The host says it once, as the window's socket opens (crates/mini-host/src/ws.rs
// `people_heard`), and on a slow start that is before the top bar is there to hear it. It is kept until it is too old to count, and handed to
// each reader as it starts to listen. Without it a big team fills in one by one, as each teammate is heard again (every 20 seconds).
import { batch } from "@preact/signals";
import type { MiniEvent } from "@mini/types";
import { PRESENCE_TTL_MS, type PresenceEvent } from "./inboxLogic";
import { eventTaps } from "./store";

const KEPT_MAX = 2000;
let kept: { ev: MiniEvent; at: number }[] = [];

function keep(ev: MiniEvent): void {
  if (ev.type !== "portal.collab.presence") return;
  const at = Date.now(), first = kept[0]?.at ?? at;
  if (at - first > PRESENCE_TTL_MS || kept.length >= KEPT_MAX) { eventTaps.delete(keep); kept = []; return; }
  kept.push({ ev, at });
}
eventTaps.add(keep);

/** Listen to the host's events from now on, after what was said of people before. */
export function tapPeople(tap: (ev: MiniEvent) => void): void {
  const now = Date.now();
  batch(() => {
    for (const { ev, at } of kept) {
      const data = (ev as unknown as PresenceEvent).data, ago = typeof data?.ago === "number" ? data.ago : 0;
      if (now - at <= PRESENCE_TTL_MS) tap({ ...ev, data: { ...data, ago: ago + now - at } } as MiniEvent);
    }
  });
  eventTaps.add(tap);
}

/** Tests: as a window that just opened. */
export function __resetEarlyPeopleForTests(): void { kept = []; eventTaps.add(keep); }
