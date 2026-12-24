// The team room behind "In focus now" (inFocus.ts), followed while Focus is open, and this person's own entry in it kept true to
// their block. Everything follows events: the room's, the host's `storage.changed` for the block and for the choice, and one timer
// for the next moment a line changes by itself. In a personal workspace nothing is opened, read or listened for.
import { useCollabRoom } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { CollabRoom, CollabScope } from "@mini/sdk";
import { useEffect, useRef, useState } from "preact/hooks";
import { focusRows, nextChange, nextSpot, parseSharing, ROOM, runningUntil, shareIn, SHARING, spotProblem, type FocusRow, type Spot } from "./inFocus";
import { readKey } from "./store";
import { useKept } from "./useKept";

export interface InFocus {
  /** The people who can see and be seen: the project's or the workspace's name. */
  place: string;
  rows: FocusRow[];
  /** The person's own choice; undefined while it is read. */
  sharing: boolean | undefined;
  /** False for someone who may only look here. */
  mayShare: boolean;
  share: (on: boolean) => void;
  /** The choice could not be saved. */
  unsaved: boolean;
  /** The workspace cannot be reached, so what is shown, and what others see, may be behind. */
  behind: boolean;
  /** Look at the clock again. */
  look: () => void;
}

const readScope = (): CollabScope | undefined => { try { return mini.collab?.scope(); } catch { return undefined; } };
const newTag = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => (b % 36).toString(36)).join("");

/** Undefined in a personal workspace, and for someone whose access here was removed. */
export function useInFocus(workspace: string | undefined): InFocus | undefined {
  const [scope, setScope] = useState(readScope);
  useEffect(() => { setScope(readScope()); return mini.collab?.onScope(setScope); }, []);
  // The scope and the context come in two messages: until both name the same workspace there is nothing to open.
  const team = scope && scope.kind !== "personal" && scope.workspaceId === workspace ? scope : undefined;
  const place = team?.key, me = team?.self?.id, myName = team?.self?.name ?? "";

  const [room, setRoom] = useState<CollabRoom<Spot, never>>();
  const [unopened, setUnopened] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    setRoom(undefined);
    setUnopened(false);
    if (!place) return;
    let live = true, opened: CollabRoom<Spot, never> | undefined;
    mini.collab.room<Spot, never>(ROOM, { validate: spotProblem, presenceMs: 0 }).then(
      (r) => {
        if (!live || r.scope.key !== place) { r.close(); return; }
        opened = r;
        setRoom(r);
      },
      () => { if (live) setUnopened(true); },
    );
    return () => { live = false; opened?.close(); };
  }, [place, attempt]);
  const rs = useCollabRoom<Spot, never>(room);
  // Mini closes a room when the workspace changes. Back in the same one before this page drew, it is opened again.
  const again = unopened || (!!room && rs.status === "closed");
  useEffect(() => {
    if (!again) return;
    const retry = () => setAttempt((n) => n + 1);
    if (!unopened) { retry(); return; }
    const offs = [mini.on("hello", retry), mini.on("visibility", (v: boolean) => { if (v) retry(); })];
    return () => { for (const off of offs) off(); };
  }, [again]);

  const mayShare = !!me && (room ? !rs.readOnly : !!team?.capabilities.canWrite);
  const kept = useKept(!!team && mayShare, workspace, SHARING);
  const on = place && kept.value ? kept.value.places.includes(place) : undefined;
  const [unsaved, setUnsaved] = useState(false), [unsent, setUnsent] = useState(false);
  useEffect(() => { setUnsaved(false); setUnsent(false); }, [place]);

  // My own entry. Each run reads the choice and the block as they are stored now, so it does not matter which window, or the menu
  // bar, changed them; a change that comes while one runs makes it run once more.
  const sync = useRef<() => void>(() => {});
  const sharesHere = useRef(on);
  sharesHere.current = on;
  useEffect(() => {
    if (!room || !me || !place || !workspace) return;
    let live = true, running = false, more = false, refused = "";
    const once = async () => {
      const own = () => { const e = room.get(me); return e?.by === me ? e.value : undefined; };
      if (room.readOnly || (!sharesHere.current && !own())) { if (live) setUnsent(false); return; }
      const [stored, session] = await Promise.all([readKey(mini, SHARING.key, workspace), readKey(mini, "focus.session", workspace)]);
      if (!live || room.readOnly) return;
      const now = Date.now();
      const next = nextSpot({ sharing: parseSharing(stored), place, until: runningUntil(session, now), name: myName, mine: own(), now });
      if (!next) { setUnsent(false); return; }
      const asked = JSON.stringify(next);
      if (asked === refused) return;
      try {
        // No sequence is expected: the newest word on one's own entry is the right one, whichever window says it.
        await room.batch([next === "remove" ? { op: "del", id: me } : { op: "set", id: me, value: next }]);
        if (live) setUnsent(false);
      } catch {
        // Not tried again until something else changes, so a refusal cannot go round in circles.
        refused = asked;
        if (live) setUnsent(!room.readOnly);
      }
    };
    const run = (retry: boolean) => {
      if (retry) refused = "";
      more = true;
      if (running) return;
      running = true;
      void (async () => {
        while (more && live) { more = false; await once().catch(() => {}); }
        running = false;
      })();
    };
    const all = () => run(true);
    sync.current = all;
    all();
    const offs = [
      room.subscribe("change", (e) => { if (e.origin !== "local" && (e.removed.includes(me) || e.entries.some((x) => x.id === me))) run(false); }),
      room.subscribe("access", all),
      room.subscribe("status", (e) => { if (e.status === "live") all(); }),
      // Also while Mini has put this page aside: a block paused from the menu bar should not go on showing.
      mini.on("storage.changed", (e) => { if (e.appId === "dev.mini.focus" && e.workspace === workspace && (e.key === "focus.session" || e.key === SHARING.key)) all(); }),
      mini.on("hello", all),
      mini.on("events.lagged", all),
      mini.on("visibility", (v: boolean) => { if (v) all(); }),
    ];
    return () => { live = false; sync.current = () => {}; for (const off of offs) off(); };
  }, [room, me, place, workspace, myName]);
  useEffect(() => { if (on !== undefined) sync.current(); }, [on]);

  // The lines leave at their end by themselves, on every screen.
  const [, setLook] = useState(0);
  const look = () => setLook((n) => n + 1);
  const now = Date.now(), change = nextChange(rs.entries, now);
  useEffect(() => {
    if (change === null) return;
    const timer = setTimeout(look, Math.max(0, change - Date.now()) + 20);
    // A computer that slept wakes with its timers late.
    const off = mini.on("visibility", (v: boolean) => { if (v) look(); });
    document.addEventListener("visibilitychange", look);
    return () => { clearTimeout(timer); off(); document.removeEventListener("visibilitychange", look); };
  }, [change]);

  if (!team || !place || rs.status === "access-removed") return undefined;
  const rows = focusRows(rs.entries, me, now);
  return {
    place: team.label.project ?? team.label.workspace,
    rows,
    sharing: on,
    mayShare,
    share: (next) => {
      const tag = newTag();
      setUnsaved(false);
      void kept.change((s) => shareIn(s, place, next, tag)).then((saved) => { setUnsaved(!saved); sync.current(); });
    },
    unsaved,
    behind: (on === true || rows.length > 0) && (unopened || unsent || rs.status === "offline"),
    look,
  };
}
