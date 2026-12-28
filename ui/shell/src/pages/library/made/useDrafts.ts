// The apps still in the making, live while the page that lists them is open: read from Builder's room of the workspace or project on screen,
// again when a teammate shows one or takes one back, and when the Portal is back in reach.
import { useEffect, useRef, useState } from "preact/hooks";
import type { CollabScope, MiniEvent } from "@mini/types";
import { BUILDER_APP } from "../../../state/builderHook";
import { readTeamRoom, roomClosed } from "../../../state/coreRooms";
import { eventIn } from "../../../state/itemDiscussions";
import { eventTaps } from "../../../state/store";
import { reachable } from "../../../state/teamShelf";
import { madeDrafts, type MadeDraft } from "./model";

/** Builder's room for them (apps/builder/src/core/teamApps.ts `APPS_ROOM`). */
export const DRAFTS_ROOM = "team-apps";
/** `failed`: the Portal did not answer; `list` is what was known before. */
export interface Drafts { status: "loading" | "ready" | "failed"; list: readonly MadeDraft[] }
const NONE: Drafts = { status: "loading", list: [] };

export function useDrafts(scope: CollabScope | null): Drafts {
  const [got, setGot] = useState<{ key: string; drafts: Drafts }>();
  const now = useRef(scope);
  now.current = scope;
  const up = scope ? reachable(scope) : false;
  useEffect(() => {
    const at = now.current;
    if (!at) return;
    let gone = false, reading = false, again = false;
    const put = (next: (was: Drafts) => Drafts) => { if (!gone) setGot((g) => ({ key: at.key, drafts: next(g?.key === at.key ? g.drafts : NONE) })); };
    const read = async () => {
      if (reading) { again = true; return; }
      reading = true;
      do {
        again = false;
        try { const entries = await readTeamRoom(at, BUILDER_APP, DRAFTS_ROOM); put(() => ({ status: "ready", list: madeDrafts(entries, at.self?.id) })); }
        // Not this person's to see, or nobody has shown one here yet: there are none. Anything else is a Portal that did not answer.
        catch (e) { put((was) => (roomClosed(e) ? { status: "ready", list: [] } : { ...was, status: "failed" })); }
      } while (again && !gone);
      reading = false;
    };
    const heard = (ev: MiniEvent) => {
      const missed = (ev.type === "portal.resync" && (!ev.account || ev.account === at.account)) || ev.type === "events.lagged";
      if (missed || (ev.type === "portal.collab.ops" && (ev.target as { id?: unknown } | undefined)?.id === `${BUILDER_APP}/${DRAFTS_ROOM}` && eventIn(ev, at))) void read();
    };
    eventTaps.add(heard);
    void read();
    return () => { gone = true; eventTaps.delete(heard); };
  }, [scope?.key, up]);
  return got && got.key === scope?.key ? got.drafts : NONE;
}
