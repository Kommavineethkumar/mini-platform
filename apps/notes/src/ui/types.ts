// Shared shapes of the Notes view: what App.tsx (the composition root) hands to the pieces in ui/ and labs/.
import type { NotesRoom, NotesStore } from "../collab";
import type { NoteView } from "../core";
import type { ConflictView } from "../ConflictBanner";

/** `trash` is a note in Trash, shown read-only until it is restored. */
export type PurgeChoice = { kind: "all"; reviewed: Pick<NoteView, "id" | "trashedAt">[] } | ({ kind: "one"; title: string } & Pick<NoteView, "id" | "trashedAt">);
export type Sel = { kind: "none" } | { kind: "new" } | { kind: "note"; id: string } | { kind: "trash"; id: string };
export type Mode = "write" | "split" | "preview";
export const MODES: { value: Mode; label: string }[] = [{ value: "write", label: "Write" }, { value: "split", label: "Split" }, { value: "preview", label: "Preview" }];
export const WS_CHANGED = "Workspace changed; return to the original workspace to save.";
export type SaveState = "idle" | "stored" | "unsaved" | "saving" | "saved" | "error";
export type DeleteReview = { id: string; workspace: string | undefined; room: NotesRoom | null; navigation: number };
export type LinkReview = {
  title: string; workspace: string | undefined; navigation: number;
  shared?: { room: NotesRoom; scope: string; actor?: string; context: string };
};
/** Two versions of the open note that disagree, both texts held until a button settles it. */
export type NoteConflict = ConflictView & { mine: string; theirsSeq?: number };
export type Announce = (text: string, assertive?: boolean) => void;

export type Ref<T> = { current: T };
/** A place inside a note a teammate's link leads to (notices/notice.ts `partKey`): `t.<id>`, a comment on its text; `read`, a request to read it. */
export interface NoteJump { note: string; part: string }
/** The refs App.tsx owns and the labs read: they mirror state so that handlers always see the latest values. */
export interface NotesRefs {
  selRef: Ref<Sel>;
  /** The note the last render drew (selRef runs ahead of it while a note opens). */
  shownSel: Ref<Sel>;
  draftRef: Ref<string>;
  notesRef: Ref<NoteView[] | null>;
  taRef: Ref<HTMLTextAreaElement | null>;
  previewRef: Ref<HTMLDivElement | null>;
  workspace: Ref<string | undefined>;
  store: Ref<NotesStore>;
  readOnlyRef: Ref<boolean>;
  conflictRef: Ref<NoteConflict | null>;
  deletingRef: Ref<{ id: string; ws: string | undefined } | null>;
  pending: Ref<string | null>;
  saving: Ref<boolean>;
  timer: Ref<number | undefined>;
  navigation: Ref<number>;
  listVersion: Ref<number>;
}
