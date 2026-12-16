// Folders in the Notes view (the rules are folders.ts, the actions worker.ts). One quiet row above the list: where you are,
// the way back up, and the folders inside as chips (the first few; the rest behind "+N more"). Everything else is a
// question asked in a dialog: a new folder, a rename, a move, a delete, and "Move to folder…" from the note's More menu.
//
// Folders are for this device's own notes. In a shared space, or a view-only one, none of this is drawn and every write
// here refuses before it calls anything: a shared note is never half filed.
import { mini } from "@mini/sdk";
import { Button, Chip, Dialog, ErrorNote, Field, Icon, IconButton, MenuItem, MenuSep, Popover, Select } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { explain } from "../api";
import type { NoteView } from "../core";
import { MAX_FOLDER_NAME, childFolders, folderCounts, folderOf, withDescendants, type FolderView } from "../folders";
import { folderApi } from "./folderApi";
import type { Announce, Ref } from "./types";

/** The folder chips shown before "+N more". */
export const FOLDER_LIMIT = 6;
/** `api.list` reads this many notes at most, so a count taken from the list is exact only below it. */
const LIST_CAP = 200;
const NO_COUNTS: Map<string, number> = new Map();

type Ask =
  | { kind: "new"; parent: string | null; thenMove?: NoteView }
  | { kind: "rename"; folder: FolderView }
  | { kind: "moveFolder"; folder: FolderView }
  | { kind: "delete"; folder: FolderView }
  | { kind: "moveNote"; note: NoteView };

export interface FoldersUi {
  /** Folders apply here: this device's own notes, not view only. */
  on: boolean;
  list: FolderView[];
  /** The folder the list is showing, or null for all notes. */
  current: string | null;
  /** `current` with the folders inside it: the notes the list shows are the ones filed in any of these. Null for all notes. */
  within: ReadonlySet<string> | null;
  /** The open folder's name, for the list's words. */
  currentName: string | undefined;
  pick: (id: string | null) => void;
  /** Ask for a new folder, inside the one the list is showing. */
  askNew: () => void;
  /** Ask where the note should go. */
  askMoveNote: (note: NoteView) => void;
  /** A note just written while a folder is open is filed there. Answers the note as it then is; a failure says so and leaves it unfiled. */
  fileNew: (note: NoteView, ws: string | undefined) => Promise<NoteView>;
  /** Where a note is, as a path, when that is not the folder on screen. */
  whereOf: (note: NoteView) => string | undefined;
  /** The row above the list. */
  bar: ComponentChildren;
  /** The dialogs; drawn once, by the app's root. */
  view: ComponentChildren;
}

/** The folder chips to draw and how many wait behind "+N more" (as the tag chips fold: one hidden chip is not worth a fold). */
export function visibleFolders<T>(folders: T[], expanded: boolean): { shown: T[]; hidden: number } {
  if (expanded || folders.length <= FOLDER_LIMIT + 1) return { shown: folders, hidden: 0 };
  return { shown: folders.slice(0, FOLDER_LIMIT), hidden: folders.length - FOLDER_LIMIT };
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function useFolders({ enabled, inTrash, notes, workspace, refile, load, loadTrash, leave, announce }: {
  enabled: boolean; inTrash: boolean; notes: NoteView[] | null; workspace: Ref<string | undefined>;
  /** Show note `id` as filed in `folder` (or in none) in the list this view holds. */
  refile: (id: string, folder: string | undefined) => void;
  load: () => Promise<void>; loadTrash: () => Promise<void>;
  /** Before a folder is deleted: save what is being typed and close the open note if it is filed in one of `within`. False stops the delete. */
  leave: (within: ReadonlySet<string>) => Promise<boolean>;
  announce: Announce;
}): FoldersUi {
  const [list, setList] = useState<FolderView[]>([]);
  const [current, setCurrent] = useState<string | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [name, setName] = useState("");
  const [target, setTarget] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const busy = useRef(false);
  const request = useRef(0);
  const on = useRef(enabled); on.current = enabled;
  const currentRef = useRef(current); currentRef.current = current;
  const here = () => workspace.current === mini.context?.workspace;

  const reload = useCallback(async () => {
    const req = ++request.current, ws = workspace.current;
    if (!on.current) { setList([]); return; }
    try {
      const next = await folderApi.list();
      if (req !== request.current || ws !== workspace.current || !on.current || !Array.isArray(next)) return;
      setList(next);
      setCurrent((cur) => (cur && !next.some((f) => f.id === cur) ? null : cur));
    } catch { /* Folders are an extra over the list: when they cannot be read the notes still show, all of them. */ }
  }, []);

  // Another workspace, or a space where folders do not apply: start from nothing and read again.
  const wsKey = workspace.current;
  const started = useRef(false);
  useEffect(() => {
    // Not on the first run: a folder the view was opened on (its params) is already picked by then.
    if (started.current) { setList([]); setCurrent(null); setAsk(null); }
    started.current = true;
    void reload();
  }, [enabled, wsKey, reload]);

  // A note filed in a folder this view has not heard of (an agent made it meanwhile): read the folders again, once per such set.
  const unknown = useRef("");
  useEffect(() => {
    if (!enabled || !notes) return;
    const ids = new Set(list.map((f) => f.id));
    const missing = [...new Set(notes.flatMap((n) => (typeof n.folder === "string" && !ids.has(n.folder) ? [n.folder] : [])))].sort().join(",");
    if (missing && missing !== unknown.current) { unknown.current = missing; void reload(); }
  }, [enabled, notes, list, reload]);

  const counts = useMemo(() => folderCounts(notes ?? [], list), [notes, list]);
  // The list holds the newest notes only; at its cap the older ones are not counted here, so no number is claimed.
  const exact = (notes?.length ?? 0) < LIST_CAP;
  const within = useMemo(() => (current ? withDescendants(list, current) : null), [list, current]);
  const cur = current ? list.find((f) => f.id === current) : undefined;

  const open = (next: Ask, startName = "", startTarget = "") => { if (!on.current) return; setErr(null); setName(startName); setTarget(startTarget); setAsk(next); };
  const close = () => { if (!busy.current) setAsk(null); };
  /** One change at a time; what went wrong is said in the dialog, which stays up. */
  const run = async (work: (ws: string | undefined) => Promise<void>) => {
    if (busy.current || !on.current || !here()) return;
    busy.current = true; setWorking(true); setErr(null);
    try { await work(workspace.current); setAsk(null); }
    catch (e) { setErr(explain(e)); }
    finally { busy.current = false; setWorking(false); }
  };

  const moveNote = async (note: NoteView, to: FolderView | null, ws: string | undefined) => {
    const moved = await folderApi.moveNote(note.id, to ? to.id : null, ws);
    if (ws !== workspace.current) return;
    refile(note.id, typeof moved?.folder === "string" ? moved.folder : undefined);
    const said = to ? `Moved to ${to.path}` : "Moved out of its folder";
    announce(said); void mini.ui.toast(said);
  };

  const submit = () => {
    const a = ask;
    if (!a) return;
    if (a.kind === "new") void run(async (ws) => {
      const made = await folderApi.create(name, a.parent ?? undefined, ws);
      await reload();
      if (a.thenMove) await moveNote(a.thenMove, made, ws);
      else announce(`Created the folder ${made.name}`);
    });
    else if (a.kind === "rename") void run(async (ws) => {
      const f = await folderApi.change(a.folder.id, { name }, ws);
      await reload();
      announce(`Renamed to ${f.name}`);
    });
    else if (a.kind === "moveFolder") void run(async (ws) => {
      const f = await folderApi.change(a.folder.id, { parent: target || null }, ws);
      await reload();
      const said = `Moved to ${f.path}`;
      announce(said); void mini.ui.toast(said);
    });
    else if (a.kind === "moveNote") void run(async (ws) => { await moveNote(a.note, list.find((f) => f.id === target) ?? null, ws); });
    else void run(async (ws) => {
      const inside = withDescendants(list, a.folder.id);
      if (!await leave(inside) || ws !== workspace.current || !here()) throw new Error("The folder was kept: the open note could not be saved first.");
      let out: Awaited<ReturnType<typeof folderApi.remove>>;
      try { out = await folderApi.remove(a.folder.id, ws); }
      // Some notes may have moved to Trash before it stopped: show the list and Trash as they now are.
      catch (e) { await Promise.all([load(), loadTrash()]); throw e; }
      if (currentRef.current && inside.has(currentRef.current)) setCurrent(a.folder.parent ?? null);
      await Promise.all([reload(), load(), loadTrash()]);
      const said = out.trashed ? `Deleted the folder ${a.folder.name}. ${count(out.trashed, "note", "notes")} moved to Trash.` : `Deleted the folder ${a.folder.name}`;
      announce(said); void mini.ui.toast(said);
    });
  };

  const fileNew = async (note: NoteView, ws: string | undefined): Promise<NoteView> => {
    const to = currentRef.current;
    if (!on.current || !to || note.folder === to) return note;
    try { return await folderApi.moveNote(note.id, to, ws); }
    catch (e) { mini.ui.toastError(`The note is saved, but could not be put in this folder: ${explain(e)}`); return note; }
  };

  const whereOf = (note: NoteView) => {
    const id = folderOf(note, list);
    return id && id !== current ? list.find((f) => f.id === id)?.path : undefined;
  };

  const askNew = () => open({ kind: "new", parent: currentRef.current });
  const askMoveNote = (note: NoteView) => {
    // With no folder yet there is nothing to choose from: the first one is made here, and the note goes into it.
    if (!list.length) open({ kind: "new", parent: null, thenMove: note });
    else open({ kind: "moveNote", note }, "", folderOf(note, list) ?? "");
  };

  const shown = enabled && !inTrash && list.length > 0;
  const bar = shown ? (
    <FolderBar list={list} cur={cur} counts={exact ? counts : NO_COUNTS} pick={setCurrent}
      onNewInside={() => open({ kind: "new", parent: cur?.id ?? null })}
      onRename={() => cur && open({ kind: "rename", folder: cur }, cur.name)}
      onMove={() => cur && open({ kind: "moveFolder", folder: cur }, "", cur.parent ?? "")}
      onDelete={() => cur && open({ kind: "delete", folder: cur })} />
  ) : null;

  let view: ComponentChildren = null;
  if (ask && enabled) {
    const cancel = <Button onClick={close} disabled={working}>Cancel</Button>;
    if (ask.kind === "new" || ask.kind === "rename") {
      const parent = ask.kind === "new" ? list.find((f) => f.id === ask.parent) : undefined;
      view = (
        <Dialog title={ask.kind === "new" ? "New folder" : "Rename folder"} sub={ask.kind === "rename" ? ask.folder.path : ask.thenMove ? `“${ask.thenMove.title}” moves into it` : parent ? `Inside ${parent.path}` : undefined} width={380} onClose={close}
          footer={<>{cancel}<Button kind="primary" disabled={working || !name.trim()} onClick={submit}>{ask.kind === "new" ? "Create folder" : "Rename"}</Button></>}>
          <Field label="Name" value={name} onInput={(v) => setName(v.slice(0, MAX_FOLDER_NAME))} onEnter={submit} error={err ?? undefined} autoFocus />
        </Dialog>
      );
    } else if (ask.kind === "moveFolder") {
      const inside = withDescendants(list, ask.folder.id);
      view = (
        <Dialog title="Move folder" sub={ask.folder.path} width={380} onClose={close}
          footer={<>{cancel}<Button kind="primary" disabled={working || target === (ask.folder.parent ?? "")} onClick={submit}>Move</Button></>}>
          <Select label="Move into" value={target} onChange={setTarget} options={[{ value: "", label: "No folder (top level)" }, ...list.filter((f) => !inside.has(f.id)).map((f) => ({ value: f.id, label: f.path }))]} />
          <p class="muted folder-note">Its notes and the folders inside it move with it.</p>
          {err && <ErrorNote error={err} />}
        </Dialog>
      );
    } else if (ask.kind === "moveNote") {
      const note = ask.note;
      view = (
        <Dialog title="Move to folder" sub={note.title} width={380} onClose={close}
          footer={<><Button icon="plus" disabled={working} onClick={() => open({ kind: "new", parent: null, thenMove: note })}>New folder…</Button>{cancel}<Button kind="primary" disabled={working || target === (folderOf(note, list) ?? "")} onClick={submit}>Move</Button></>}>
          <Select label="Folder" value={target} onChange={setTarget} options={[{ value: "", label: "No folder" }, ...list.map((f) => ({ value: f.id, label: f.path }))]} />
          {err && <ErrorNote error={err} />}
        </Dialog>
      );
    } else {
      const inside = withDescendants(list, ask.folder.id);
      const notesIn = counts.get(ask.folder.id) ?? 0;
      view = (
        <Dialog alert title="Delete this folder?" sub={ask.folder.path} width={400} onClose={close}
          footer={<>{cancel}<Button kind="danger" icon="trash" disabled={working} onClick={submit}>Delete folder</Button></>}>
          <span class="muted">
            {!exact ? "Every note in it moves to Trash" : notesIn ? `${notesIn === 1 ? "The 1 note" : `The ${notesIn} notes`} in it ${notesIn === 1 ? "moves" : "move"} to Trash` : "It has no notes"}
            {exact && !notesIn ? "." : ", where you can restore them or delete them for good."}
            {inside.size > 1 ? ` ${inside.size === 2 ? "The folder inside it is" : `The ${inside.size - 1} folders inside it are`} deleted too.` : ""}
            {exact && !notesIn ? "" : " A restored note comes back in no folder."}
          </span>
          {err && <ErrorNote error={err} />}
        </Dialog>
      );
    }
  }

  return { on: enabled, list, current, within, currentName: cur?.name, pick: (id) => { if (on.current || id === null) setCurrent(id); }, askNew, askMoveNote, fileNew, whereOf, bar, view };
}

const MENU_WIDTH = 220;

/** The row above the list: the way up, the folder that is open with its menu, and the folders inside it. */
function FolderBar({ list, cur, counts, pick, onNewInside, onRename, onMove, onDelete }: {
  list: FolderView[]; cur: FolderView | undefined; counts: Map<string, number>; pick: (id: string | null) => void;
  onNewInside: () => void; onRename: () => void; onMove: () => void; onDelete: () => void;
}) {
  const [all, setAll] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const kids = childFolders(list, cur?.id) as FolderView[];
  const { shown, hidden } = visibleFolders(kids, all);
  const up = cur?.parent ? list.find((f) => f.id === cur.parent) : undefined;
  const act = (fn: () => void) => () => { setMenu(null); fn(); };
  return (
    // biome-ignore lint/a11y/useSemanticElements: the same labelled group as the tag and kind filters; a fieldset would restyle the chips
    <div class="tags folders" role="group" aria-label="Folders" data-mini-region="note-list/folders" data-mini-region-label="Folders">
      {cur && <Chip icon="left" title={up ? `Back to the folder ${up.name}` : "Back to all notes"} onClick={() => { setAll(false); pick(up ? up.id : null); }}>{up ? up.name : "All notes"}</Chip>}
      {cur && <span class="folder-here" title={cur.path}><Icon name="folder" size={12} /><span class="folder-here-name">{cur.name}</span></span>}
      {cur && <IconButton icon="more" label="Folder options" haspopup="menu" expanded={!!menu} onClick={(e: MouseEvent) => { const b = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu(menu ? null : { x: Math.max(8, b.left), y: b.bottom + 4 }); }} />}
      {shown.map((f) => (
        <Chip key={f.id} icon="folder" title={f.path} count={counts.get(f.id) || undefined} onClick={() => { setAll(false); pick(f.id); }}>{f.name}</Chip>
      ))}
      {hidden > 0 && <Chip expanded={false} title={`Show all ${kids.length} folders`} onClick={() => setAll(true)}>+{hidden} more</Chip>}
      {all && kids.length > FOLDER_LIMIT + 1 && <Chip expanded onClick={() => setAll(false)}>Show fewer</Chip>}
      {menu && cur && (
        <Popover x={menu.x} y={menu.y} width={MENU_WIDTH} label="Folder options" onClose={() => setMenu(null)}>
          <MenuItem icon="plus" onClick={act(onNewInside)}>New folder inside…</MenuItem>
          <MenuItem icon="edit" onClick={act(onRename)}>Rename…</MenuItem>
          <MenuItem icon="folder" onClick={act(onMove)}>Move…</MenuItem>
          <MenuSep />
          <MenuItem icon="trash" danger onClick={act(onDelete)}>Delete folder…</MenuItem>
        </Popover>
      )}
    </div>
  );
}
