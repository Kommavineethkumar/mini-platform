// Crop and resize a picture (Labs, `labsPictureEdit`): "Edit picture…" in a picture's preview and its More menu, and the editor
// it opens. With the switch off none of it exists.
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { addFiles, leaf, type Added } from "../add/addFiles";
import { api, explain } from "../api";
import { formatBytes, isImage } from "../core";
import { useLabSwitch } from "../labSwitch";
import { lazyPanel } from "../lazyPanel";
import type { MoreRow } from "../MoreMenu";
import { wrote } from "../newhere/own";
import { parentPath, pathSafety, WORKSPACE } from "../policy";
import { noteMade } from "../story/note";

export const PICTURE_EDIT_KEY = "labsPictureEdit";
const Editor = lazyPanel(() => import("./Editor").then((m) => m.Editor));

export interface PictureEditNeeds {
  workspace: string | undefined;
  /** No other change is running and this render still shows what is open. */
  available: () => boolean;
  run: (work: (current: () => boolean) => Promise<void>, onError: (words: string) => void) => Promise<void>;
  /** The copy is there: said with an Undo, listed and chosen. */
  saved: (copy: Added, words: string) => void;
}

/** A drawing made of lines (SVG) has no pixels to cut, so it is not offered. */
export const canEdit = (path: string): boolean => isImage(path) && !/\.svg$/i.test(path) && !pathSafety(path).blocked;
const namesIn = async (folder: string) => (await api.list(folder, true)).entries.map((entry) => entry.name);

export function usePictureEdit(needs: PictureEditNeeds): { rows: (path: string) => MoreRow[]; /** Opens the editor for this picture, or nothing where there is none. */ edit: (path: string) => (() => void) | undefined; layer: ComponentChildren } {
  const on = useLabSwitch(PICTURE_EDIT_KEY);
  const now = useRef(needs);
  now.current = needs;
  const [open, setOpen] = useState<{ path: string; workspace: string | undefined }>();
  const mine = on && open && open.workspace === needs.workspace ? open : undefined;
  useEffect(() => { if (open && !mine) setOpen(undefined); }, [open, mine]);
  const edit = (path: string) => on && canEdit(path) ? () => setOpen({ path, workspace: needs.workspace }) : undefined;

  const save = async (path: string, copy: Blob, name: string): Promise<string | undefined> => {
    if (!now.current.available()) return "Files is busy with another change. Try again in a moment.";
    let why: string | undefined = "Nothing was saved. Try again.";
    await now.current.run(async (current) => {
      const { added: [added], failed: [failed] } = await addFiles([{ name, size: copy.size, bytes: () => copy.arrayBuffer() }], parentPath(path), {
        names: namesIn, create: async (to, content) => { await mini.cap("host.fs", "create", { path: `${WORKSPACE}/${to}`, content, encoding: "base64" }); wrote(to); }, words: explain,
      }, current, () => {});
      if (!added) { why = failed ? `Nothing was saved. ${failed.why}` : why; return; }
      why = undefined;
      void noteMade("edit", [{ path: added.path, of: [path] }]);
      if (!current()) return;
      setOpen(undefined);
      now.current.saved(added, `Saved ${leaf(added.path)}, ${formatBytes(copy.size)}`);
    }, (words) => { why = words; });
    return why;
  };
  return {
    edit,
    rows: (path) => { const go = edit(path); return go ? [{ key: "edit-picture", label: "Edit picture…", icon: "image", onSelect: go }] : []; },
    layer: mine && <Editor key={mine.path} path={mine.path} names={() => namesIn(parentPath(mine.path))} onSave={(copy, name) => save(mine.path, copy, name)} onClose={() => setOpen(undefined)} />,
  };
}
