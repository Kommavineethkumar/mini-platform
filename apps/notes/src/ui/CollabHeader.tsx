// The collaboration bar above the notes, in a workspace that has a scope: who is here, whether the notes are the team's or
// my own copy, and the way to the project brief.
import { mini } from "@mini/sdk";
import { Button, CollabStatusPill, Dialog, PresenceStack, type CollabRoomState } from "@mini/kit";
import type { CollabScope } from "@mini/types";
import type { NotesArrangement, NotesRoom } from "../collab";
import type { Note, NoteView } from "../core";
import type { Ref } from "./types";

type RoomState = CollabRoomState<Note, NotesArrangement, NotesRoom>;

export function CollabHeader({ scope, rs, room, width, shell, team, personalCopy, readOnly, teamRoom, openCopy, backToTeam, askFork, setAskFork, notes, pillOpen, setPillOpen, briefOpen, onBrief }: {
  scope: CollabScope; rs: RoomState; room: NotesRoom | null; width: number; shell: boolean; team: boolean; personalCopy: boolean; readOnly: boolean;
  teamRoom: Ref<NotesRoom | null>; openCopy: (fresh: boolean, sure?: boolean) => Promise<void>; backToTeam: () => Promise<void>;
  /** How many notes the person changed in the copy that a new one would replace; 0 asks nothing. */
  askFork: number; setAskFork: (n: number) => void;
  notes: NoteView[] | null; pillOpen: boolean; setPillOpen: (open: boolean) => void;
  briefOpen: boolean; onBrief: () => void;
}) {
  // Alone in a personal workspace there is nobody here, no copy to switch to and no brief: a bar with only "Personal" on it is no choice.
  if (!team && !personalCopy) return null;
  // In Mini's window the top bar already says whose notes these are and who may change them, so while all is well the pill here is its icon.
  return (
    <header class="notes-head" data-mini-region="collab-bar" data-mini-region-label="Collaboration bar">
      <CollabStatusPill scope={scope} peers={rs.peers} status={room ? rs.status : undefined} compact={width < 360 || (shell && !personalCopy && rs.status === "live")} personalCopy={personalCopy}
        readOnly={readOnly} workspaceLabel={shell ? "icon" : undefined}
        onPersonalCopy={team && (personalCopy || teamRoom.current) ? (on) => void (on ? openCopy(false) : backToTeam()) : undefined}
        onFork={team && !personalCopy && teamRoom.current ? () => void openCopy(true) : undefined}
        onWho={() => mini.collab.who?.()}
        editingLabel={(id) => notes?.find((n) => n.id === id)?.title}
        open={pillOpen} onOpenChange={setPillOpen} />
      {team && !personalCopy && rs.peers.length > 0 && <PresenceStack peers={rs.peers} onOverflow={() => setPillOpen(true)} />}
      {team && <Button size="sm" kind="ghost" icon="note" pressed={briefOpen} onClick={onBrief}>Project brief</Button>}
      {askFork > 0 && !personalCopy && (
        <Dialog title="Replace your personal copy?" width={420} onClose={() => setAskFork(0)}
          footer={<><Button onClick={() => void openCopy(false)}>Open my copy</Button><Button kind="danger" onClick={() => void openCopy(true, true)}>Replace it</Button></>}>
          <p>You changed {askFork === 1 ? "a note" : `${askFork} notes`} in it. A new copy starts from the team's notes as they are now, without those changes.</p>
        </Dialog>
      )}
    </header>
  );
}
