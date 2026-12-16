// The collaboration bar above the notes, in a workspace that has a scope: who is here, whether the notes are the team's or
// my own copy, the way to the project brief, and the two live regions every announcement in Notes is said through.
import { useLayoutEffect, useRef } from "preact/hooks";
import { Button, CollabStatusPill, PresenceStack, type CollabRoomState } from "@mini/kit";
import type { CollabScope } from "@mini/types";
import { askWhom, type NotesArrangement, type NotesRoom } from "../collab";
import type { Note, NoteView } from "../core";
import type { Ref } from "./types";

type RoomState = CollabRoomState<Note, NotesArrangement, NotesRoom>;

export function CollabHeader({ scope, rs, room, width, shell, team, personalCopy, readOnly, teamRoom, openCopy, backToTeam, notes, pillOpen, setPillOpen, briefOpen, onBrief, said }: {
  scope: CollabScope; rs: RoomState; room: NotesRoom | null; width: number; shell: boolean; team: boolean; personalCopy: boolean; readOnly: boolean;
  teamRoom: Ref<NotesRoom | null>; openCopy: (fresh: boolean) => Promise<void>; backToTeam: () => Promise<void>;
  notes: NoteView[] | null; pillOpen: boolean; setPillOpen: (open: boolean) => void;
  briefOpen: boolean; onBrief: () => void; said: { polite: string; assertive: string };
}) {
  const header = useRef<HTMLElement>(null);
  const closedFocus = useRef<NotesRoom>();
  useLayoutEffect(() => {
    closedFocus.current = undefined;
    return room?.subscribe("status", ({ status }) => {
      // Only the disappearing overflow owns this transfer; the pill handles its button and dialog.
      const focused = document.activeElement;
      if (status === "closed" && focused?.matches("button.presence-more") && header.current?.contains(focused)) {
        closedFocus.current = room;
      }
    });
  }, [room]);
  useLayoutEffect(() => {
    if (rs.status !== "closed" || closedFocus.current !== room) return;
    closedFocus.current = undefined;
    if (document.activeElement === document.body) header.current?.querySelector<HTMLElement>('[role="status"][data-state="closed"]')?.focus();
  }, [room, rs.status]);
  return (
    <header ref={header} class="notes-head" data-mini-region="collab-bar" data-mini-region-label="Collaboration bar">
      <CollabStatusPill scope={scope} peers={rs.peers} status={room ? rs.status : undefined} compact={width < 360} personalCopy={personalCopy}
        readOnly={readOnly} workspaceLabel={shell ? "icon" : undefined}
        onPersonalCopy={team && (personalCopy || teamRoom.current) ? (on) => void (on ? openCopy(false) : backToTeam()) : undefined}
        onFork={team && !personalCopy && teamRoom.current ? () => void openCopy(true) : undefined}
        askWhom={readOnly ? askWhom(scope) : undefined}
        editingLabel={(id) => notes?.find((n) => n.id === id)?.title}
        open={pillOpen} onOpenChange={setPillOpen} />
      {team && !personalCopy && rs.peers.length > 0 && <PresenceStack peers={rs.peers} onOverflow={() => setPillOpen(true)} />}
      {team && <Button size="sm" kind="ghost" icon="note" pressed={briefOpen} onClick={onBrief}>Project brief</Button>}
      <div class="sr-only" role="status" aria-live="polite">{said.polite}</div>
      <div class="sr-only" role="alert" aria-live="assertive">{said.assertive}</div>
    </header>
  );
}
