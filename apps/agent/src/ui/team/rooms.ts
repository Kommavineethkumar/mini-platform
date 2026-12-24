// The shared rooms behind Shared chats, kept to the workspace the person is looking at. Team workspaces and projects only: a
// room is asked for when the page or the dialog is open, never while the person only chats.
import type { CollabRoom, CollabScope, Mini, MiniCollab } from "@mini/sdk";
import { useEffect, useMemo, useState } from "preact/hooks";
import type { CopyRoom, OpenRoom } from "../../core/team/copy";

/** Missing in an older Mini, where there is simply no one to share with. */
const collabOf = (mini: Mini): MiniCollab | undefined => (mini as { collab?: MiniCollab }).collab;
const scopeOf = (mini: Mini): CollabScope | undefined => { try { return collabOf(mini)?.scope?.(); } catch { return undefined; } };
type Check = (id: string, value: unknown) => string | null;

export const opener = (mini: Mini): OpenRoom => async (name, check) => {
  const collab = collabOf(mini);
  if (!collab) throw new Error("no shared rooms here");
  return await collab.room(name, { validate: check, presenceMs: 0, notifySetConfirmation: true }) as unknown as CopyRoom;
};

const asTeam = (scope: CollabScope | undefined) => scope && scope.kind !== "personal" && scope.capabilities?.canRead ? scope : undefined;
/** The team the window is with at this moment, asked again each time. */
export const teamOf = (mini: Mini): CollabScope | undefined => asTeam(scopeOf(mini));
/** The team the person is with now, or undefined in a personal workspace. */
export function useTeam(mini: Mini): CollabScope | undefined {
  const [scope, setScope] = useState(() => scopeOf(mini));
  useEffect(() => {
    setScope(scopeOf(mini));
    return collabOf(mini)?.onScope?.((next) => setScope(next));
  }, [mini]);
  return asTeam(scope);
}

/** The team's plain name, for a sentence. */
export const teamName = (scope: CollabScope): string => (scope.label.project || scope.label.workspace || "this workspace").trim();

export interface OpenedRoom { room: CollabRoom<unknown, unknown> | null; failed: boolean; retry: () => void }
/**
 * The room `name` of the team `scopeKey`, opened while both are given. It is closed with the component and when the team changes:
 * a room never follows a person into another workspace. `check` must be the same function on every render.
 */
export function useRoom(mini: Mini, name: string | null, scopeKey: string | undefined, check: Check): OpenedRoom {
  const [state, setState] = useState<{ room: CollabRoom<unknown, unknown> | null; failed: boolean; of: string }>({ room: null, failed: false, of: "" });
  const [turn, setTurn] = useState(0);
  const open = useMemo(() => opener(mini), [mini]);
  const of = name !== null && scopeKey !== undefined ? `${scopeKey}\n${name}` : "";
  useEffect(() => {
    if (name === null || scopeKey === undefined) return;
    let live = true, held: CollabRoom<unknown, unknown> | null = null;
    setState({ room: null, failed: false, of });
    void (async () => {
      try {
        const room = await open(name, check) as unknown as CollabRoom<unknown, unknown>;
        if (!live || room.scope.key !== scopeKey) { room.close(); return; }
        held = room;
        setState({ room, failed: false, of });
      } catch { if (live) setState({ room: null, failed: true, of }); }
    })();
    return () => { live = false; held?.close(); };
  }, [open, name, scopeKey, check, turn]);
  const mine = state.of === of && of !== "";
  return { room: mine ? state.room : null, failed: mine && state.failed, retry: () => setTurn((n) => n + 1) };
}
