// The shared space of the team in front, open while its owner is drawn (TeamMarks.tsx for team highlights; looks/ for who has
// looked at a review), which is once for each workspace or project. It says nothing about the person: no presence, and no name
// that tells what is being read.
import { useEffect, useState } from "preact/hooks";
import { useCollabRoom, type CollabRoomState } from "@mini/kit";
import { mini, type CollabRoom } from "@mini/sdk";
import { SPACE } from "./model";

export type Space = CollabRoom<unknown, unknown>;

/** `scopeKey` is "" while nothing is to be open. `failed`: it could not be opened, and is tried again by itself. */
export function useSpace(scopeKey: string, name = SPACE): { space: Space | undefined; at: CollabRoomState<unknown, unknown, Space>; failed: boolean } {
  const [space, setSpace] = useState<Space>();
  const [failed, setFailed] = useState(false);
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    setSpace(undefined);
    setFailed(false);
    if (!scopeKey) return;
    let live = true, held: Space | undefined;
    mini.collab.room<unknown, unknown>(name, { presenceMs: 0, notifySetConfirmation: true }).then(
      (r) => {
        if (!live || r.scope.key !== scopeKey) { r.close(); return; }
        held = r;
        setSpace(r);
      },
      () => { if (live) setFailed(true); },
    );
    return () => { live = false; held?.close(); };
  }, [scopeKey, name, turn]);
  const at = useCollabRoom<unknown, unknown, Space>(space);
  // Mini closes it when the workspace changes. Back in the same one before this was taken down, it is opened again.
  const closed = !!space && at.status === "closed";
  useEffect(() => { if (closed) setTurn((n) => n + 1); }, [closed]);
  // One that could not be opened is tried again when Mini is reached again, or looked at again.
  useEffect(() => {
    if (!failed) return;
    const again = () => setTurn((n) => n + 1);
    const offs = [mini.on("hello", again), mini.on("visibility", (v: boolean) => { if (v) again(); })];
    return () => { for (const off of offs) off(); };
  }, [failed]);
  return { space: closed ? undefined : space, at, failed };
}
