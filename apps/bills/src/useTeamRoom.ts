// The team workspace or project in front, and a room of it that is open while this app is (useTeamSubs.ts).
import { useCollabRoom } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { CollabRoom, CollabScope } from "@mini/sdk";
import { useEffect, useState } from "preact/hooks";
import { localDay } from "./days";
import { keepMe } from "@mini/sdk/teamCopy";

const readScope = (): CollabScope | undefined => { try { return mini.collab?.scope(); } catch { return undefined; } };

export const placeName = ({ label }: CollabScope): string => label.project || label.workspace || "your team";

/** Undefined in a personal workspace. */
export function useTeam(workspace: string | undefined): CollabScope | undefined {
  const [scope, setScope] = useState(readScope);
  useEffect(() => { setScope(readScope()); return mini.collab?.onScope(setScope); }, []);
  // The scope and the context come in two messages: until both name the same workspace there is nothing to open.
  return scope && scope.kind !== "personal" && scope.workspaceId === workspace ? scope : undefined;
}

/** The room `name` of `place`, opened again when it closed or could not be reached. Nothing is opened without a place. */
export function useTeamRoom<T>(name: string, place: string | undefined, validate: (id: string, value: unknown) => string | null) {
  const [room, setRoom] = useState<CollabRoom<T, never>>();
  const [unopened, setUnopened] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    setRoom(undefined);
    setUnopened(false);
    if (!place) return;
    let live = true, opened: CollabRoom<T, never> | undefined;
    // Told of the Portal's answer too: the next change of an entry names its number, and without that a second press in a row is refused.
    mini.collab.room<T, never>(name, { validate, presenceMs: 0, notifySetConfirmation: true }).then(
      (r) => {
        if (!live || r.scope.key !== place) { r.close(); return; }
        opened = r;
        setRoom(r);
        // For what is said of the list while it is not open. Not kept: that then says nothing about this team.
        if (r.scope.self) keepMe(mini.cap, r.scope.key, { id: r.scope.self.id, name: placeName(r.scope), looks: !r.scope.capabilities.canWrite }, localDay(Date.now())).catch(() => {});
      },
      () => { if (live) setUnopened(true); },
    );
    return () => { live = false; opened?.close(); };
  }, [place, attempt]);
  const rs = useCollabRoom<T, never>(room);
  // Mini closes a room when the workspace changes. Back in the same one before this page drew, it is opened again.
  const again = unopened || (!!room && rs.status === "closed");
  useEffect(() => {
    if (!again) return;
    const retry = () => setAttempt((n) => n + 1);
    if (!unopened) { retry(); return; }
    const offs = [mini.on("hello", retry), mini.on("visibility", (v: boolean) => { if (v) retry(); })];
    return () => { for (const off of offs) off(); };
  }, [again]);
  return { room, rs, unopened };
}
