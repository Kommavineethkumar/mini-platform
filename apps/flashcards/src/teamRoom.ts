// The team workspace or project in front, and a room of it that is open while Flashcards is. The same pieces as Focus's and
// Habits's (apps/focus/src/useTeamRoom.ts). In a personal workspace nothing is opened or read.
import { useCollabRoom } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { CollabRoom, CollabScope } from "@mini/sdk";
import { useEffect, useState } from "preact/hooks";

const BEAT_MS = 15_000;
const readScope = (): CollabScope | undefined => { try { return mini.collab?.scope(); } catch { return undefined; } };
/** A tag nobody else has. */
export const newTag = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => (b % 36).toString(36)).join("");

/** Undefined in a personal workspace. */
export function useTeam(): CollabScope | undefined {
  const [scope, setScope] = useState(readScope), [workspace, setWorkspace] = useState(mini.context?.workspace);
  useEffect(() => {
    setScope(readScope());
    setWorkspace(mini.context?.workspace);
    const offs = [mini.collab?.onScope(setScope), mini.on("context", () => setWorkspace(mini.context?.workspace))];
    return () => { for (const off of offs) off?.(); };
  }, []);
  // The scope and the context come in two messages: until both name the same workspace there is nothing to open.
  return scope && scope.kind !== "personal" && scope.workspaceId === workspace ? scope : undefined;
}

/** The room `name` of `place`, opened again when it closed or could not be reached. Nothing is opened without a place. With `live`
 *  others in it hear that this person is here, and what `live` says. */
export function useTeamRoom<T>(name: string, place: string | undefined, validate: (id: string, value: unknown) => string | null, live?: Record<string, unknown>) {
  const [room, setRoom] = useState<CollabRoom<T, never>>(), [unopened, setUnopened] = useState(false), [attempt, setAttempt] = useState(0);
  useEffect(() => {
    setRoom(undefined);
    setUnopened(false);
    if (!place) return;
    let wanted = true, opened: CollabRoom<T, never> | undefined;
    mini.collab.room<T, never>(name, { validate, presenceMs: live ? BEAT_MS : 0 }).then(
      (r) => {
        if (!wanted || r.scope.key !== place) { r.close(); return; }
        opened = r;
        if (live) {
          r.setPresence({ live });
          // Someone who comes in hears at once who is here, and not with the next beat.
          r.subscribe("presence", ({ joined }) => { if (joined.length) r.setPresence({ live }); });
        }
        setRoom(r);
      },
      () => { if (wanted) setUnopened(true); },
    );
    // Others hear at once that the person left, and not when they have been silent for a while.
    return () => { wanted = false; if (live) opened?.setPresence({ live: null }); opened?.close(); };
  }, [name, place, attempt]);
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
