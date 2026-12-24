// The team workspace or project in front, a room of it that is open while Habits is, and one `storage.kv` key followed live.
// The same pieces as Focus's (apps/focus/src/useTeamRoom.ts and useKept.ts). In a personal workspace nothing is opened or read.
import { useCollabRoom } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { CollabRoom, CollabScope } from "@mini/sdk";
import { useEffect, useRef, useState } from "preact/hooks";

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

/** The room `name` of `place`, opened again when it closed or could not be reached. Nothing is opened without a place. */
export function useTeamRoom<T>(name: string, place: string | undefined, validate: (id: string, value: unknown) => string | null) {
  const [room, setRoom] = useState<CollabRoom<T, never>>(), [unopened, setUnopened] = useState(false), [attempt, setAttempt] = useState(0);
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

// ---------------------------------------------------------------- a kept value

const field = (v: unknown, name: string): unknown => (typeof v === "object" && v !== null ? (v as Record<string, unknown>)[name] : undefined);
const slot = (v: unknown) => (v === undefined ? { present: false } : { present: true, value: v });
// Every call carries the workspace it was meant for, so one that lands after a switch is refused instead of touching the other.
const readKey = async (key: string, workspace: string): Promise<unknown> => field(await mini.cap("storage.kv", "getGuarded", { key, expectedWorkspace: workspace }), "value") ?? undefined;

/** How a key is read and written. `parse` takes anything, `pack` answers what to store. Constant. */
export interface KeptKey<T> { key: string; parse: (stored: unknown) => T; pack: (value: T) => unknown }

/** What is kept (undefined until it has been read), and a change to it: `fn` is pure and may run more than once. */
export function useKept<T>(workspace: string | undefined, kept: KeptKey<T>): { value: T | undefined; change: (fn: (value: T) => T) => Promise<void> } {
  const [held, setHeld] = useState<{ workspace: string; value: T }>();
  const at = useRef<string>();
  at.current = workspace;
  const put = (ws: string, stored: unknown) => { if (at.current === ws) setHeld({ workspace: ws, value: kept.parse(stored) }); };
  useEffect(() => {
    setHeld(undefined);
    if (!workspace) return;
    // One that could not be read shows nothing: the person's own habits work without it.
    const load = () => void readKey(kept.key, workspace).then((v) => put(workspace, v), () => {});
    load();
    const offs = [
      mini.on("storage.changed", (e) => { if ((!e.appId || e.appId === mini.app.id) && (!e.workspace || e.workspace === workspace) && (!e.key || e.key === kept.key)) load(); }),
      mini.on("visibility", (v: boolean) => { if (v) load(); }),
    ];
    return () => { for (const off of offs) off(); };
  }, [workspace]);
  useEffect(() => () => { at.current = undefined; }, []);
  return {
    value: held && held.workspace === workspace ? held.value : undefined,
    change: async (fn) => {
      const ws = at.current;
      if (!ws) return;
      for (let tries = 0; tries < 5; tries++) {
        const stored = await readKey(kept.key, ws), value = kept.parse(stored), next = fn(value);
        if (next === value) { put(ws, stored); return; }
        const store = kept.pack(next);
        if (field(await mini.cap("storage.kv", "compareExchange", { key: kept.key, expected: slot(stored), replacement: slot(store), expectedWorkspace: ws }), "swapped") === true) { put(ws, store); return; }
      }
      throw new Error("Habits's saved list kept changing. Try again.");
    },
  };
}
