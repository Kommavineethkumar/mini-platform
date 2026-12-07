// BRW-16: ⌘D (or the star) on a page that is not saved yet asks for a name and a folder before anything is saved.
// Enter saves, Escape cancels; the toast says where the bookmark went.
import { useState } from "preact/hooks";
import { Button, Dialog, Field, Select } from "@mini/kit";
import type { BookmarkFolder } from "../core/types";
import { useOcclusion } from "../tabActions";

const NO_FOLDER = "";
const TOAST_NAME_MAX = 28;

export type BookmarkChoice = { title: string; folder: string | null };

/** The toast shown once a bookmark is saved, e.g. `Bookmarked “Ferry timetable” in Travel`. */
export function bookmarkedToast(title: string, folderName: string | null): string {
  const name = title.length > TOAST_NAME_MAX ? `${title.slice(0, TOAST_NAME_MAX)}…` : title;
  return folderName ? `Bookmarked “${name}” in ${folderName}` : `Bookmarked “${name}”`;
}

export function BookmarkDialog(props: { title: string; folders: BookmarkFolder[]; onSave: (choice: BookmarkChoice) => void; onClose: () => void }) {
  useOcclusion(true, "bookmark");
  const [name, setName] = useState(props.title);
  const [folder, setFolder] = useState<string>(NO_FOLDER);
  const save = () => {
    const title = name.trim() || props.title;
    props.onSave({ title, folder: folder === NO_FOLDER ? null : folder });
  };
  return (
    <Dialog title="Add bookmark" width={360} onClose={props.onClose}
      footer={<><Button onClick={props.onClose}>Cancel</Button><Button kind="primary" onClick={save}>Save</Button></>}>
      <Field label="Name" value={name} onInput={setName} onEnter={save} autoFocus />
      <Select label="Folder" value={folder} onChange={setFolder}
        options={[{ value: NO_FOLDER, label: "No folder" }, ...props.folders.map((f) => ({ value: f.id, label: f.name }))]} />
    </Dialog>
  );
}
