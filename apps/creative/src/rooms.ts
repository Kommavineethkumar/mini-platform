// Opening a shared room and keeping it the room of the workspace the person is looking at.
import { createContext } from "preact";
import { useContext, useEffect, useRef, useState } from "preact/hooks";
import type { CollabPeerLike } from "@mini/kit";
import { CollabConflictError, mini, type CollabRoom, type MiniCollab } from "@mini/sdk";
import { followBox } from "./boxHere";
import { keepHuesApart } from "./huesApart";
import type { Person } from "./model";

/** The session header counts people, like LivePeople. Reopening can leave two heartbeats for one person
 * until the old connection expires. Omit the connection key so its expiry is not a Doorway departure. */
export function sessionPeople(peers: readonly CollabPeerLike[]): CollabPeerLike[] {
  const people = new Map<string, CollabPeerLike>();
  for (const { session, ...person } of peers) {
    if (person.id?.trim()) people.set(`user:${person.id}`, person);
    // Never merge unidentified peers by display name. Keep their connection key if one is available.
    else if (session?.trim()) people.set(`session:${session}`, { ...person, session });
  }
  return [...people.values()];
}

/** Who writes when the scope names nobody: a personal workspace, where everything stays on this device. */
export const ME: Person = { id: "me", name: "You" };

const collabApi = (): MiniCollab | undefined => (mini as { collab?: MiniCollab }).collab;

export const explain = (e: unknown): string =>
  e instanceof CollabConflictError ? "Someone else changed this a moment ago. Look at it again, then make your change." : e instanceof Error ? e.message : String(e);

export type Validate = (id: string, value: unknown) => string | null;
export type Room<T> = CollabRoom<T, unknown>;
export const SessionScope = createContext<string | null>(null);

/**
 * The room called `name` in the current workspace or project, or null while it opens (and while `name` is null).
 * When the person switches workspace the room is closed and the one of the new workspace is opened: a room never
 * follows a person across workspaces. `validate` must be the same function on every render.
 * `retry` is there once opening failed in a way that may pass: it opens the room again.
 */
export function useRoom<T>(name: string | null, validate: Validate, presenceMs?: number): { room: Room<T> | null; error: string | null; retry?: () => void } {
  const [room, setRoom] = useState<Room<T> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const again = useRef<(() => void) | undefined>(undefined);
  const pinned = useContext(SessionScope);

  useEffect(() => {
    setRoom(null);
    setError(null);
    again.current = undefined;
    if (name === null) return;
    const c = collabApi();
    if (!c) { setError("This version of Mini cannot open a shared session. Update Mini and try again."); return; }

    const held: { room: Room<T> | null; gen: number } = { room: null, gen: 0 };
    const open = async () => {
      const gen = ++held.gen;
      held.room?.close();
      held.room = null;
      setRoom(null);
      setError(null);
      try {
        if (pinned !== null && c.scope().key !== pinned) return;
        const r = await c.room<T, unknown>(name, presenceMs === undefined ? { validate } : { validate, presenceMs });
        // A newer open (or the unmount) overtook this one while it waited.
        if (gen !== held.gen || (pinned !== null && (r.scope.key !== pinned || c.scope().key !== pinned))) { r.close(); return; }
        held.room = keepHuesApart(r);
        setRoom(r);
      } catch (e) {
        if (gen === held.gen) setError(explain(e));
      }
    };
    again.current = () => { if (!held.room) void open(); };
    void open();
    const offBox = followBox(name, () => held.room);
    const off = c.onScope((s) => { if (!held.room || held.room.status === "closed" || s.key !== held.room.scope.key) void open(); });
    return () => { held.gen++; off(); offBox(); held.room?.close(); held.room = null; };
  }, [name, validate, pinned, presenceMs]);

  return { room, error, retry: error === null ? undefined : again.current };
}

/** Put text on the clipboard. Says whether it got there: an app's frame may be refused. */
export async function copyText(text: string, current: () => boolean): Promise<boolean> {
  if (!current()) return false;
  try {
    await navigator.clipboard.writeText(text);
    return current();
  } catch {
    // Never fall back after another Copy or after this room is left.
    if (!current()) return false;
    // A sandboxed frame without clipboard permission: fall back to copying a selection.
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0";
    document.body.appendChild(ta);
    const prev = document.activeElement as HTMLElement | null;
    ta.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch { ok = false; }
    ta.remove();
    prev?.focus?.();
    return ok;
  }
}
