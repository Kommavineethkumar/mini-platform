// The team workspace or project in front, and a room of it that is open while Cookbook is (useSharedList.ts,
// useDinners.ts), with what the person reads when it refuses.
import { useCollabRoom } from "@mini/kit";
import { mini, type CollabRoom, type CollabScope } from "@mini/sdk";
import { useEffect, useState } from "preact/hooks";
import { dayOf } from "./days";
import { same } from "./shared";
import { keepMe } from "@mini/sdk/teamCopy";

export const placeName = ({ label }: CollabScope): string => label.project || label.workspace || "your team";

export const problem = (message: string, code = "invalid_input"): Error => Object.assign(new Error(message), { code });
/** A room's own error says which it is in `collabCode`; any other error in `code`. */
export const codeOf = (e: unknown): string | undefined => { const { collabCode, code } = (e ?? {}) as { collabCode?: string; code?: string }; return collabCode ?? code; };
/** What went wrong with a shared `what`, for a person. The room's own errors speak of entries. */
export const roomError = (e: unknown, what: string): Error => {
  const code = codeOf(e);
  if (code === "collab_conflict") return problem("Someone else just changed this. Look at it again, then try once more.", "conflict");
  if (code === "collab_forbidden") return problem(`You can look at this ${what} but not change it.`);
  if (code === "collab_offline" || code === "network_error") return problem("Mini cannot reach your team just now. Try again when you are back online.");
  return e instanceof Error ? e : new Error("That did not work. Try again.");
};

/** What an Undo says that gives way to a teammate. */
export const CHANGED = "It was changed again since, so it was left as it is.";
/** The same of several things, when `kept` of `all` stay. */
export const stayed = (kept: number, all: number): Error => problem(all === 1 ? CHANGED : `${kept} of them ${kept === 1 ? "was" : "were"} changed since, so ${kept === 1 ? "it stays" : "they stay"}.`, "conflict");
/** For Undo: a change that lost to a teammate's is not to be tried again. */
export const undoError = (e: unknown): unknown => (codeOf(e) === "collab_conflict" ? problem(CHANGED, "conflict") : e);

type Room<T> = CollabRoom<T, never>;
/** For a change that takes something away: only as it reads here, so what a teammate wrote just then stays. What this person wrote
 *  and the Portal has not answered yet has no number to compare. */
export const asRead = <T,>(room: Room<T> | undefined, id: string): { ifSeq?: number } => { const e = room?.get(id); return e && !e.pending ? { ifSeq: e.seq } : {}; };
/** Writes these only over what reads here now. Without a connection the Portal may not have heard of what this person did last: the room
 *  itself then knows what comes after what, one entry at a time. */
export async function writeAsRead<T>(room: Room<T>, list: readonly { id: string; value: T }[]): Promise<void> {
  const sure = list.filter(({ id }) => { const e = room.get(id); return e ? !e.pending : room.status === "live" || !!room.removedBy?.(id); });
  if (sure.length) await room.batch(sure.map(({ id, value }) => ({ op: "set", id, value, ifSeq: room.get(id)?.seq ?? 0 })));
  for (const w of list) if (!sure.includes(w)) await room.update(w.id, w.value);
}
/** Puts back what this person took out, where nobody has put anything since. */
export async function putBack<T>(room: Room<T> | undefined, was: readonly { id: string; value: T }[]): Promise<void> {
  if (!room) return;
  const free = was.filter((w) => !room.get(w.id));
  try { await writeAsRead(room, free); } catch (e) { throw undoError(e); }
  if (was.some((w) => !free.includes(w) && !same(room.get(w.id)?.value, w.value))) throw problem(CHANGED, "conflict");
}
/** Longer than an Undo is offered, and than two clocks differ. */
const UNDO_MS = 10 * 60_000;
/** Whether an entry went so lately that Undo may still bring it back. What teammates said about it waits until then. */
export const justGone = <T,>(room: Room<T> | undefined, id: string): boolean => { const gone = room?.removedBy?.(id); return !!gone && Date.now() - gone.at < UNDO_MS; };

const readScope = (): CollabScope | undefined => { try { return mini.collab?.scope(); } catch { return undefined; } };

/** Undefined in a personal workspace. */
export function useTeam(workspace: string | undefined): CollabScope | undefined {
  const [scope, setScope] = useState(readScope);
  useEffect(() => { setScope(readScope()); return mini.collab?.onScope(setScope); }, []);
  // The scope and the context come in two messages: until both name the same workspace there is nothing to open.
  return scope && scope.kind !== "personal" && scope.self && scope.workspaceId === workspace ? scope : undefined;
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
    mini.collab.room<T, never>(name, { validate, presenceMs: 0 }).then(
      (r) => {
        if (!live || r.scope.key !== place) { r.close(); return; }
        opened = r;
        setRoom(r);
        // For what is said of it while Cookbook is not open. Not kept: that then says nothing about this team.
        if (r.scope.self) keepMe(mini.cap, r.scope.key, { id: r.scope.self.id, name: placeName(r.scope), looks: r.scope.capabilities?.canWrite === false }, dayOf(new Date())).catch(() => {});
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
