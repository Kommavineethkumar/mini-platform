// The three questions Notes asks before it acts: delete the open note, delete from Trash for good, create a [[linked]] note.
import { Button, Dialog } from "@mini/kit";
import type { CollabScope } from "@mini/types";
import { scopeName, type NotesRoom } from "../collab";
import type { NoteView } from "../core";
import type { Surface } from "../labs/useSurface";
import { deleteWords } from "../surface";
import type { LinkReview, PurgeChoice } from "./types";

export function NoteDialogs({ deleteShown, current, setConfirmDelete, remove, room, team, personalCopy, scope, openLink, confirmPurge, setConfirmPurge, purge, createLink, cancelLinked, createLinked, keeps }: {
  /** A copy of the team's note is kept, to bring it back. */
  keeps: boolean;
  /** The delete question is up, still about the note open, and may be answered. */
  deleteShown: boolean; current: NoteView | undefined; setConfirmDelete: (review: null) => void; remove: () => Promise<void>;
  room: NotesRoom | null; team: boolean; personalCopy: boolean; scope: CollabScope | null; openLink: Surface["openLink"];
  confirmPurge: PurgeChoice | null; setConfirmPurge: (choice: PurgeChoice | null) => void; purge: (target: PurgeChoice) => Promise<void>;
  createLink: LinkReview | null; cancelLinked: (review: LinkReview) => void; createLinked: (review: LinkReview) => Promise<void>;
}) {
  return (
    <>
      {deleteShown && current && (
        <Dialog title="Delete this note?" sub={current.title} width={380} onClose={() => setConfirmDelete(null)}
          footer={<><Button onClick={() => setConfirmDelete(null)}>Cancel</Button><Button kind="danger" icon="trash" onClick={remove}>Delete</Button></>}>
          <span class="muted">{room ? (team && !personalCopy && scope ? `It will be removed for everyone in ${scopeName(scope)}${keeps ? ". For 30 days it can be brought back from Recently deleted." : " and cannot be recovered."}` : "It will be removed from this device and cannot be recovered.") : "It moves to Trash, where you can restore it or delete it for good."}</span>
          {openLink && openLink.elsewhere.length > 0 && <p class="muted surface-delete">{deleteWords(openLink.elsewhere.map((e) => e.where))}</p>}
        </Dialog>
      )}
      {confirmPurge && (
        <Dialog title={confirmPurge.kind === "all" ? "Empty Trash?" : "Delete permanently?"} sub={confirmPurge.kind === "all" ? `${confirmPurge.reviewed.length} ${confirmPurge.reviewed.length === 1 ? "note" : "notes"}` : confirmPurge.title} width={380} onClose={() => setConfirmPurge(null)}
          footer={<><Button onClick={() => setConfirmPurge(null)}>Cancel</Button><Button kind="danger" icon="trash" onClick={() => void purge(confirmPurge)}>{confirmPurge.kind === "all" ? "Empty Trash" : "Delete permanently"}</Button></>}>
          <span class="muted">{confirmPurge.kind === "all" && confirmPurge.reviewed.length !== 1 ? "These notes and their history" : "This note and its history"} will be removed from this device and cannot be recovered.</span>
        </Dialog>
      )}
      {createLink && (
        <Dialog title="Create this note?" sub={createLink.title} width={380} onClose={() => cancelLinked(createLink)}
          footer={<><Button onClick={() => cancelLinked(createLink)}>Cancel</Button><Button kind="primary" icon="plus" onClick={() => void createLinked(createLink)}>Create note</Button></>}>
          <span class="muted">No note is titled “{createLink.title}” yet.</span>
        </Dialog>
      )}
    </>
  );
}
