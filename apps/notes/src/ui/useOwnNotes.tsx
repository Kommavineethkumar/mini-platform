// In a team workspace or project Notes shows the team's notes. A note that is only this person's own, on this device (the
// notes of a meeting, taken from Schedule), is not among them. Asked to open one, this view shows the person's own notes
// instead, says so in one line, and has one button back to the team's. So does a new note asked for by somebody who may only look.
import { useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { mini } from "@mini/sdk";
import { Button, Icon } from "@mini/kit";
import { api } from "../api";
import { KEY_PREFIX } from "../core";
import { kinStoredNote } from "../kinOpen";
import type { CollabRefs } from "./useCollabSession";
import type { Announce, NotesRefs } from "./types";
import type { NotesRoom } from "../collab";

export interface OwnNotes {
  /** Show the notes `id` is among, the team's or the person's own, so that opening it finds it. */
  reach: (id: string) => Promise<void>;
  /** Show the person's own notes, for one they want to write where the team's are view only. False when they have gone elsewhere since. */
  mine: () => Promise<boolean>;
  bar: ComponentChildren;
}

export function useOwnNotes(
  { workspace, store }: Pick<NotesRefs, "workspace" | "store">,
  { roomRef, teamRoom, copyRef, connectGen }: CollabRefs,
  { own, setOwn, connecting, flush, load, connect, resetView, use, backToTeam, announce }: {
    /** Kept by App.tsx, since what the view may do follows from it. */
    own: boolean; setOwn: (on: boolean) => void;
    /** The team's room is being opened. */
    connecting: { current: boolean };
    flush: () => Promise<boolean>; load: () => Promise<void>; connect: () => Promise<void>; resetView: () => void;
    use: (r: NotesRoom | null) => void; backToTeam: () => Promise<void>; announce: Announce;
  },
): OwnNotes {
  const [busy, setBusy] = useState(false);
  const live = useRef({ own, backToTeam }); live.current = { own, backToTeam };

  const toTeam = async (): Promise<boolean> => {
    const gen = connectGen.current, ws = workspace.current;
    if (!await flush() || gen !== connectGen.current || ws !== workspace.current || ws !== mini.context?.workspace) return false;
    const room = teamRoom.current;
    resetView(); setOwn(false);
    if (room && room.status !== "closed") { use(room); await load(); } else await connect();
    return true;
  };

  const reach = async (id: string) => {
    const room = teamRoom.current;
    if (!room || room.status === "closed") return;
    if (live.current.own) { if (room.get(id)) await toTeam(); return; }
    if (roomRef.current?.get(id)) return;
    const gen = connectGen.current, ws = workspace.current;
    const same = () => gen === connectGen.current && ws === workspace.current && ws === mini.context?.workspace && teamRoom.current === room;
    // Read only: is it one of this person's own, and not in Trash? Anything else is answered as before.
    const kept = kinStoredNote(await mini.kv.get(`${KEY_PREFIX}${id}`, ws).catch(() => null), id);
    if (!kept || kept === "trash" || !same()) return;
    if (copyRef.current) await live.current.backToTeam();
    if (!same() || copyRef.current || store.current === api || !await flush() || !same()) return;
    await toMine(room);
  };

  const toMine = async (room: NotesRoom | null) => {
    try { room?.setPresence({ selection: [], editing: null }); } catch { /* the room is closing */ }
    resetView(); use(null); setOwn(true);
    await load();
    announce("Your own notes. Only you see them.");
  };

  const mine = async () => {
    // Asked as Notes opens: the team's room comes first, or it would take the place of what is shown here.
    for (let tries = 0; connecting.current && tries < 100; tries++) await new Promise((r) => setTimeout(r, 50));
    const gen = connectGen.current, ws = workspace.current;
    if (live.current.own) return true;
    if (connecting.current || !await flush() || gen !== connectGen.current || ws !== workspace.current || ws !== mini.context?.workspace) return false;
    await toMine(teamRoom.current);
    return gen === connectGen.current && ws === workspace.current;
  };

  const press = async () => { if (busy) return; setBusy(true); try { if (await toTeam()) announce("The team's notes."); } finally { setBusy(false); } };
  return {
    reach, mine,
    bar: own && (
      <header class="notes-head own-notes" data-mini-region="collab-bar" data-mini-region-label="Collaboration bar">
        <span class="own-words"><Icon name="lock" size={13} />Your own notes, on this device. Only you see them.</span>
        <Button size="sm" kind="ghost" disabled={busy} onClick={() => void press()}>Back to the team's notes</Button>
      </header>
    ),
  };
}
