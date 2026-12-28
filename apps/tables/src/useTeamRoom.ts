// The team workspace or project in front, and a room of it that is open while its page is, with what the person reads when it
// refuses. In a personal workspace there is no team, and nothing is opened.
import { useCollabRoom } from "@mini/kit";
import { mini, type CollabRoom, type CollabScope } from "@mini/sdk";
import { useEffect, useState } from "preact/hooks";

export const placeName = ({ label }: CollabScope): string => label.project || label.workspace || "your team";

/** A room's own error says which it is in `collabCode`; any other error in `code`. */
export const codeOf = (e: unknown): string | undefined => { const { collabCode, code } = (e ?? {}) as { collabCode?: string; code?: string }; return collabCode ?? code; };
/** The same error as a room that cannot be reached gives, for one that is not open. */
export const notReached = (): Error => Object.assign(new Error("not reached"), { code: "collab_offline" });
/** What went wrong with a change to a team's table, for a person. The room's own errors speak of entries. */
export function roomWords(e: unknown): string {
  const code = codeOf(e);
  if (code === "collab_conflict") return "Somebody else changed this at the same time.";
  if (code === "collab_forbidden") return "You can look at this table but not change it.";
  if (code === "collab_too_large") return "This table is full. Take some rows out, or keep the rest in a table of its own.";
  if (code === "collab_offline" || code === "network_error") return "Mini cannot reach your team just now.";
  return "That did not get to your team.";
}

const readScope = (): CollabScope | undefined => { try { return mini.collab?.scope(); } catch { return undefined; } };
/** Undefined in a personal workspace. */
export function useTeam(workspace: string | undefined): CollabScope | undefined {
  const [scope, setScope] = useState(readScope);
  useEffect(() => { setScope(readScope()); return mini.collab?.onScope(setScope); }, []);
  // The scope and the context come in two messages: until both name the same workspace there is nothing to open.
  return scope && scope.kind !== "personal" && scope.self && scope.workspaceId === workspace ? scope : undefined;
}

type Check = (id: string, value: unknown) => string | null;
/** The room `name` of `place`, opened again when it closed or could not be reached. Nothing is opened without a place. */
export function useTeamRoom<T>(name: string, place: string | undefined, validate: Check, faces = false) {
  const [room, setRoom] = useState<CollabRoom<T, never>>();
  const [unopened, setUnopened] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    setRoom(undefined);
    setUnopened(false);
    if (!place) return;
    let live = true, opened: CollabRoom<T, never> | undefined;
    mini.collab.room<T, never>(name, { validate, ...(faces ? {} : { presenceMs: 0 }) }).then(
      (r) => { if (!live || r.scope.key !== place) { r.close(); return; } opened = r; setRoom(r); },
      () => { if (live) setUnopened(true); },
    );
    return () => { live = false; opened?.close(); };
  }, [name, place, attempt]);
  const rs = useCollabRoom<T, never>(room);
  // Mini closes a room when the workspace changes. Back in the same one before this page drew, it is opened again.
  const again = unopened || (!!room && rs.status === "closed"), retry = () => setAttempt((n) => n + 1);
  useEffect(() => {
    if (!again) return;
    if (!unopened) { retry(); return; }
    const offs = [mini.on("hello", retry), mini.on("visibility", (v: boolean) => { if (v) retry(); })];
    return () => { for (const off of offs) off(); };
  }, [again]);
  return { room, rs, unopened, retry };
}

/** Does something in a room that is not on screen: opens it, waits until it knows what is in it, and closes it after. */
export async function inRoom<T, R>(name: string, validate: Check, work: (room: CollabRoom<T, never>) => Promise<R>): Promise<R> {
  const room = await mini.collab.room<T, never>(name, { validate, presenceMs: 0 });
  try {
    if (room.status === "loading") await new Promise<void>((done) => {
      const timer = setTimeout(done, 10_000), off = room.subscribe("status", () => { if (room.status !== "loading") { clearTimeout(timer); off(); done(); } });
    });
    if (room.status !== "live") throw Object.assign(new Error("not reached"), { code: room.status === "access-removed" ? "collab_forbidden" : "collab_offline" });
    return await work(room);
  } finally { room.close(); }
}
