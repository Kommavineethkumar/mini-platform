// A folder's own notes (Labs, `labsFolderNote`): while no file is chosen, the empty preview shows the folder's README laid out as a
// page, or quietly offers to make one. With the switch off nothing is read and nothing is drawn.
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, EmptyPanel, Icon } from "@mini/kit";
import { api, explain } from "../api";
import { useLabSwitch } from "../labSwitch";
import type { MoreRow } from "../MoreMenu";
import { joinPath } from "../policy";
import { PageView } from "../previews/PageView";
import { elsewhere, findNote, nameTaken, NEW_NOTE, noteText, type NoteEntry } from "./note";
import "./foldernote.css";

export const NOTE_KEY = "labsFolderNote";

export interface NoteHost {
  folder: string;
  workspace: string | undefined;
  entries: readonly NoteEntry[];
  /** The listing on screen is whole and is this folder's. */
  ready: boolean;
  /** The open file, if any. */
  selection: string | null;
  /** Files opened that file by itself when it started. */
  unchosen: boolean;
  narrow: boolean;
  /** No other change is running and this render still shows what is open. */
  available: () => boolean;
  run: (work: (current: () => boolean) => Promise<void>) => Promise<void>;
  open: (path: string) => void;
  /** Read the folder again, then open this new file for editing. */
  write: (path: string) => Promise<void>;
  /** Close the open file, unless it is being edited or saved. */
  letGo: () => void;
}

type Read = { workspace: string | undefined; key: string; path: string } & ({ text: string; size: number; markdown: boolean } | { failed: string } | { none: true });

export function useFolderNote(host: NoteHost): { /** Instead of "Choose a file to preview". */ page: ComponentChildren; /** Under it. */ offer: ComponentChildren; rows: MoreRow[] } {
  const on = useLabSwitch(NOTE_KEY);
  const { folder, workspace, selection } = host;
  const note = on && host.ready ? findNote(host.entries) : undefined;
  const [turn, setTurn] = useState(0);
  const [read, setRead] = useState<Read>();
  const now = useRef(host);
  now.current = host;

  // Coming to a folder that has a note, a file left open from another folder gives way to it.
  const been = useRef<string>();
  const here = JSON.stringify([workspace, folder]);
  useEffect(() => {
    if (!host.ready) return;
    const came = been.current !== undefined && been.current !== here;
    been.current = here;
    if (came && note && selection && !host.narrow && elsewhere(selection, folder)) now.current.letGo();
  }, [here, host.ready]);

  // Turned on while Files is open: the file that Files opened by itself gives way as well.
  const was = useRef(on);
  useEffect(() => {
    if (on && !was.current && host.unchosen && !host.narrow) now.current.letGo();
    was.current = on;
  }, [on]);

  // It is read again when the listing says that it changed.
  const key = note && JSON.stringify([workspace, note.path, note.size, note.mtime, turn]);
  const wanted = !!note && !selection && !host.narrow;
  useEffect(() => {
    if (!wanted || !note || !key || read?.key === key) return;
    let live = true;
    const { path } = note;
    api.read(path, { trackRecent: false }).then((value) => {
      if (!live || workspace !== mini.context?.workspace) return;
      const preview = value?.preview;
      if (!preview || (value.path !== undefined && value.path !== path)) throw new Error("Files could not read this note.");
      setRead(preview.kind === "markdown" || preview.kind === "text" ? { workspace, key, path, text: preview.content ?? "", size: preview.size, markdown: preview.kind === "markdown" } : { workspace, key, path, none: true });
    }).catch((e) => { if (live) setRead({ workspace, key, path, failed: explain(e) }); });
    return () => { live = false; };
  }, [key, wanted]);

  const add = () => {
    if (!host.available() || workspace !== mini.context?.workspace) return;
    void host.run(async (current) => {
      const path = joinPath(folder, NEW_NOTE);
      const made = await api.create(path, noteText(folder));
      if (!current()) return;
      if (made?.path !== path) throw new Error("Files could not confirm the new note. Check the folder before trying again.");
      mini.ui.toast(`Created ${NEW_NOTE}`);
      if (now.current.folder === folder) await now.current.write(path);
    });
  };
  const offered = on && host.ready && !note && !nameTaken(host.entries);
  const offer = offered && <Button size="sm" kind="ghost" icon="plus" onClick={add}>Add a note about this folder</Button>;
  const rows: MoreRow[] = offered && (host.narrow || selection) ? [{ key: "folder-note", label: "Add a note about this folder", icon: "note", onSelect: add }] : [];

  if (!wanted || !note) return { page: null, offer, rows };
  const shown = read?.path === note.path && read.workspace === workspace ? read : undefined;
  if (shown && "none" in shown) return { page: null, offer: null, rows };
  if (shown && "failed" in shown) return { page: <EmptyPanel fill kind="error" title={`Could not read ${note.name}`} body={shown.failed} action={{ label: "Try again", icon: "refresh", onClick: () => setTurn((n) => n + 1) }} />, offer: null, rows };
  const bar = <div class="preview-meta note-bar"><Icon name="file" size={13} /><strong>{note.name}</strong><span class="note-of">About {folder ? folder.slice(folder.lastIndexOf("/") + 1) : "this workspace"}</span><Button size="sm" onClick={() => host.open(note.path)}>Open</Button></div>;
  return {
    offer: null, rows,
    page: <section class="note" aria-label="About this folder" aria-busy={!shown || undefined}>
      {!shown ? bar : shown.markdown
        ? <PageView key={note.path} path={note.path} text={shown.text} size={shown.size} openFile={host.open} bar={bar} />
        : <>{bar}<div class="note-plain">{shown.text.trim() ? shown.text : <span class="muted">This file is empty.</span>}</div></>}
    </section>,
  };
}
