// The shared rooms behind Shared files, kept to the workspace the person is looking at. Team workspaces and projects only.
import { type CollabRoom, type CollabScope, mini, type MiniCollab } from "@mini/sdk";
import { useEffect, useState } from "preact/hooks";
import type { CopyRoom, OpenRoom } from "./copy";

/** Missing in an older Mini, where there is simply nothing to share with. */
const collab = (): MiniCollab | undefined => (mini as { collab?: MiniCollab }).collab;
export const scopeNow = (): CollabScope | undefined => { try { return collab()?.scope(); } catch { return undefined; } };
/** Hears every change of the team or of what the person may do in it. */
export const watchScope = (cb: (scope: CollabScope) => void): (() => void) | undefined => collab()?.onScope(cb);
type Check = (id: string, value: unknown) => string | null;

export const openRoom: OpenRoom = async (name, check) => {
  const c = collab();
  if (!c) throw new Error("no shared rooms here");
  return await c.room(name, { validate: check, presenceMs: 0, notifySetConfirmation: true }) as unknown as CopyRoom;
};

/** The team the person is with now, or undefined in a personal workspace and while the switch is off. */
export function useTeam(on: boolean): CollabScope | undefined {
  const [scope, setScope] = useState(scopeNow);
  useEffect(() => {
    if (!on) return;
    setScope(scopeNow());
    return watchScope(setScope);
  }, [on]);
  return on && scope && scope.kind !== "personal" && scope.capabilities.canRead ? scope : undefined;
}

/** The team's plain name, for a sentence. */
export const teamName = (scope: CollabScope): string => (scope.label.project || scope.label.workspace || "this workspace").trim();

export interface OpenedRoom { room: CollabRoom<unknown, unknown> | null; failed: boolean; retry: () => void }
/**
 * The room `name` of the team `scopeKey`, opened while both are given. It is closed with the component and when the team changes:
 * a room never follows a person into another workspace. `check` must be the same function on every render.
 */
export function useRoom(name: string | null, scopeKey: string | undefined, check: Check): OpenedRoom {
  const [state, setState] = useState<{ room: CollabRoom<unknown, unknown> | null; failed: boolean; of: string }>({ room: null, failed: false, of: "" });
  const [turn, setTurn] = useState(0);
  const of = name !== null && scopeKey !== undefined ? `${scopeKey}\n${name}` : "";
  useEffect(() => {
    if (name === null || scopeKey === undefined) return;
    let live = true, held: CollabRoom<unknown, unknown> | null = null;
    setState({ room: null, failed: false, of });
    void (async () => {
      try {
        const room = await openRoom(name, check) as unknown as CollabRoom<unknown, unknown>;
        if (!live || room.scope.key !== scopeKey) { room.close(); return; }
        held = room;
        setState({ room, failed: false, of });
      } catch { if (live) setState({ room: null, failed: true, of }); }
    })();
    return () => { live = false; held?.close(); };
  }, [name, scopeKey, check, turn]);
  const mine = state.of === of && of !== "";
  return { room: mine ? state.room : null, failed: mine && state.failed, retry: () => setTurn((n) => n + 1) };
}
