// Notes' rows in Mini's sidebar, the view's side: marking the note this view shows (openRow.ts) and answering a press on a row, its ×,
// Rename… and the plus. Notes saves by itself, so a press opens the note in this view; when this view holds something that cannot be
// left (two versions to choose from, words that would not save), it answers `{another: params}` and Mini opens a second view.
import { useEffect, useRef } from "preact/hooks";
import { mini } from "@mini/sdk";
import { APP_ID, titleSpan } from "../core";
import { ALL_NOTES_ROW, isOnlyOpen, markChanges, type ShownNote } from "../openRow";
import type { NotesRefs } from "./types";

const sidebarApi = () => { try { return mini.sidebar; } catch { return undefined; } };

export interface SideRows {
  press(id: string): Promise<unknown>;
  /** Rename… on a row: the note comes up with its title selected (a note's title is its first line). */
  rename(id: string): Promise<void>;
}

export function useSideRows(
  { selRef, shownSel, draftRef, taRef, conflictRef, readOnlyRef }: NotesRefs,
  { shown, workspace, composing, flush, openNote, startNew, showAll, back, write, denied }: {
    /** The note this view shows; null for none, one in Trash or one of a team space, which has no row. */
    shown: ShownNote | null; workspace: string | undefined;
    composing: () => boolean; flush: () => Promise<boolean>; startNew: () => Promise<boolean>;
    /** `byId`: also when it is older than the notes listed here (kinOpen.ts). */
    openNote: (id: string, byId?: boolean) => Promise<boolean>;
    /** Close the open note and list every note. */
    showAll: () => Promise<boolean>; back: () => Promise<boolean>;
    /** Make sure the note's text can be typed in (not the preview). */
    write: () => void; denied: () => void;
  },
): SideRows {
  const live = useRef(shown);
  live.current = shown;
  const line = useRef<Promise<unknown>>(Promise.resolve());
  const say = useRef((how: { take?: boolean; keep?: boolean } = {}) => {
    const sidebar = sidebarApi(), me = mini.view?.instance;
    if (!sidebar || !me) return;
    line.current = line.current.then(async () => {
      const { upsert, remove } = markChanges(await sidebar.list(), me, how.keep ? null : live.current, Date.now(), how);
      if (remove.length) await sidebar.remove(remove);
      if (upsert.length) await sidebar.upsert(upsert);
    }).catch(() => { /* the sidebar is a view, not the data: the next change says it again */ });
  }).current;
  // On start too: what a view of this name marked before a reload is set right.
  useEffect(() => { say({ take: true }); }, [shown?.id, workspace]);

  /** May this view show something else? The words on screen are saved first. */
  const free = async () => !conflictRef.current && !composing() && await flush();
  const showing = (id: string) => selRef.current.kind === "note" && selRef.current.id === id;
  /** The row of `id`, when it is there only because its note is open. */
  const onlyOpen = async (id: string) => {
    try { return !!(await sidebarApi()?.list())?.some((r) => r.id === id && isOnlyOpen(r)); } catch { return false; }
  };
  const close = async (id: string) => {
    if (showing(id) && !(await free() && await back())) { say(); return { closed: false }; }
    if (await onlyOpen(id)) await sidebarApi()?.remove([id]);
    return { closed: true };
  };
  const rows = {
    async press(id: string): Promise<unknown> {
      const all = id === ALL_NOTES_ROW.id;
      if (!await free()) return showing(id) ? { opened: true } : { another: all ? {} : { noteId: id } };
      return { opened: await (all ? showAll() : openNote(id, await onlyOpen(id))) };
    },
    async rename(id: string) {
      if (!showing(id)) {
        if (!await free()) { mini.ui.openView({ app: APP_ID, view: "main", newInstance: true, params: { noteId: id, rename: true } }); return; }
        if (!await openNote(id, await onlyOpen(id))) return;
      }
      if (readOnlyRef.current) { denied(); return; }
      write();
      // The note's text reaches the text box with the next render.
      const drawn = () => shownSel.current.kind === "note" && shownSel.current.id === id && taRef.current?.value === draftRef.current;
      for (let i = 0; i < 40 && !drawn(); i++) await new Promise((r) => setTimeout(r, 25));
      const ta = taRef.current;
      if (!ta || !drawn() || !showing(id)) return;
      const at = titleSpan(ta.value) ?? { start: 0, end: 0 };
      ta.focus();
      ta.setSelectionRange(at.start, at.end);
      ta.scrollTop = 0;
    },
    close,
    async create() { return await free() ? { ok: await startNew() } : { another: { fresh: true } }; },
  };
  const latest = useRef(rows);
  latest.current = rows;

  useEffect(() => {
    const sidebar = sidebarApi();
    const offs = [
      sidebar?.on("close", ({ id }) => latest.current.close(id)),
      sidebar?.on("create", () => latest.current.create()),
      // Back in front, this view is the one a press on its note goes to; let go to save memory, it leaves the row for the next one.
      mini.on("lifecycle", ({ state }) => { if (state === "active") say({ take: true }); else if (state === "discarding") say({ keep: true }); }),
    ];
    return () => { for (const off of offs) off?.(); };
  }, []);
  return useRef<SideRows>({ press: (id) => latest.current.press(id), rename: (id) => latest.current.rename(id) }).current;
}
