// BRW-16: ⌘D (or the star) on a page that is not saved yet asks for a name and a folder before anything is saved.
// Enter saves, Escape cancels; the toast says where the bookmark went. On a page that is already bookmarked the same sheet
// edits it (its name, address and folder filled in) and offers Remove. The name opens selected, so typing replaces it.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Field, Select } from "@mini/kit";
import type { BookmarkFolder } from "../core/types";
import { suggestFolder } from "../core/bookmarkFolderHint";
import { FOLDER_NAME_MAX } from "../core/bookmarks";
import { displayHost, normalizeWebUrl } from "../core/url";
import { useOcclusion } from "../tabActions";
import { useFocusBack } from "./focusFell";

const NO_FOLDER = "";
/** The last choice in the folder list: a folder that is made as the bookmark is saved. No folder has this id. */
const NEW_FOLDER = "+";

/** `url` only when the address of a saved bookmark was changed; `newFolder` only when it goes in a folder that is not there yet. */
export type BookmarkChoice = { title: string; folder: string | null; url?: string; newFolder?: string };
export type BookmarkSaveProblem = "folder-missing" | "address-taken" | "bookmark-changed" | "context-changed";
export type BookmarkRemoveProblem = "bookmark-changed";

export { bookmarkedToast } from "../core/bookmarks";

export function BookmarkDialog(props: {
  title: string;
  /** The page being saved: its site shows under the name. When editing, the bookmark's address, which can be changed. */
  url?: string;
  folders: BookmarkFolder[]; onSave: (choice: BookmarkChoice) => undefined | Promise<undefined | BookmarkSaveProblem>; onClose: () => void;
  /** Editing a saved bookmark: its folder now, and Remove. */
  editing?: { folder: string | null; onRemove: () => unknown };
}) {
  useOcclusion(true, "bookmark");
  const site = props.url && !props.editing ? displayHost(props.url) : "";
  const savedUrl = props.editing ? props.url : undefined;
  const startFolder = props.editing?.folder ?? NO_FOLDER;
  const [name, setName] = useState(props.title);
  const draft = useRef({ name: props.title, folder: startFolder, address: savedUrl ?? "", newFolder: "" });
  const [address, setAddress] = useState(savedUrl ?? "");
  const [addressError, setAddressError] = useState("");
  const addressBox = useRef<HTMLDivElement>(null);
  const [folder, setFolder] = useState<string>(startFolder);
  const [newFolder, setNewFolder] = useState("");
  const [newFolderError, setNewFolderError] = useState("");
  const newFolderBox = useRef<HTMLDivElement>(null);
  const updateNewFolder = (next: string) => { draft.current.newFolder = next; setNewFolder(next); setNewFolderError(""); };
  // Choosing "New folder…" opens its name field, and the keyboard goes there.
  useLayoutEffect(() => { if (folder === NEW_FOLDER) newFolderBox.current?.querySelector("input")?.focus(); }, [folder]);
  const nameBox = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { const el = nameBox.current?.querySelector("input"); if (el) { el.focus(); el.select(); } }, []);
  // A new bookmark with no folder yet: offer the folder its title names, one press to take it.
  const suggested = !props.editing && folder === NO_FOLDER ? suggestFolder(name || props.title, props.folders) : undefined;
  const folderMissing = folder !== NO_FOLDER && folder !== NEW_FOLDER && !props.folders.some((f) => f.id === folder);
  const saving = useRef(false);
  const composing = useRef(false);
  const updateAddress = (next: string) => { draft.current.address = next; setAddress(next); setAddressError(""); };
  const updateName = (next: string) => { draft.current.name = next; setName(next); };
  const [busy, setBusy] = useState(false);
  useFocusBack(busy);
  const [error, setError] = useState("");
  const retired = useRef(false);
  const saveRetired = useRef(false);
  const [saveReview, setSaveReview] = useState("");
  const removeRetired = useRef(false);
  const [removeNeedsReview, setRemoveNeedsReview] = useState(false);
  useLayoutEffect(() => () => { retired.current = true; }, []);
  const close = () => {
    if (retired.current || saving.current || composing.current) return;
    retired.current = true;
    props.onClose();
  };
  const save = async () => {
    const { name, folder, address } = draft.current;
    const making = folder === NEW_FOLDER;
    if (retired.current || saveRetired.current || saving.current || composing.current || (folder !== NO_FOLDER && !making && !props.folders.some((f) => f.id === folder))) return;
    // An address left as it was is not checked again: it opened the page it was saved from.
    const url = savedUrl === undefined || address.trim() === savedUrl ? undefined : normalizeWebUrl(address);
    if (url === null) {
      setAddressError("This is not a web address. Type one like example.com.");
      addressBox.current?.querySelector("input")?.focus();
      return;
    }
    const named = draft.current.newFolder.trim().slice(0, FOLDER_NAME_MAX).trim();
    if (making && !named) {
      setNewFolderError("Give the new folder a name.");
      newFolderBox.current?.querySelector("input")?.focus();
      return;
    }
    saving.current = true;
    setBusy(true);
    setError("");
    const title = name.trim() || props.title;
    try {
      const result = await props.onSave({ title, folder: folder === NO_FOLDER || making ? null : folder, ...(making ? { newFolder: named } : {}), ...(url === undefined || url === savedUrl ? {} : { url }) });
      if (retired.current) return;
      if (result === "context-changed" || result === "bookmark-changed") {
        saveRetired.current = true;
        setSaveReview(result === "context-changed"
          ? "The active account, workspace, or project changed. Reopen the bookmark dialog to review your save."
          : "This bookmark changed in another view. Reopen the bookmark dialog to review what’s saved.");
      } else if (result === "address-taken") {
        setAddressError("Another bookmark already has this address.");
      } else if (result === "folder-missing") {
        setError("That bookmark folder no longer exists. Choose a current folder.");
      }
    } catch {
      if (!retired.current) setError("Could not confirm this bookmark. Check Bookmarks before trying again.");
    } finally {
      saving.current = false;
      if (!retired.current) setBusy(false);
    }
  };
  const remove = async () => {
    if (retired.current || removeRetired.current || saving.current || composing.current || !props.editing) return;
    saving.current = true;
    setBusy(true);
    setError("");
    try {
      if (await props.editing.onRemove() === "bookmark-changed" && !retired.current) {
        removeRetired.current = true;
        setRemoveNeedsReview(true);
      }
    } catch {
      if (!retired.current) setError("Could not remove this bookmark. Check Bookmarks before trying again.");
    } finally {
      saving.current = false;
      if (!retired.current) setBusy(false);
    }
  };
  return (
    <Dialog title={props.editing ? "Edit bookmark" : "Add bookmark"} width={360} typed={[name, address, folder, newFolder]} onClose={close}
      footer={<>{props.editing && <button type="button" class="btn danger" onClick={remove} disabled={busy} aria-disabled={removeNeedsReview || undefined}>Remove</button>}<span style={{ flex: 1 }} /><Button onClick={close} disabled={busy}>Cancel</Button><button type="button" class="btn primary" onClick={save} disabled={busy || folderMissing} aria-disabled={!!saveReview || undefined}>{busy ? "Saving…" : "Save"}</button></>}>
      <div ref={nameBox}>
        <Field label="Name" value={name} onInput={updateName} onCompositionStart={() => { composing.current = true; }}
          onCompositionEnd={(next) => { updateName(next); composing.current = false; }} onEnter={save} disabled={busy} />
        {site && <div class="bm-site muted" title={site}><span class="sr-only">Site: </span>{site}</div>}
      </div>
      {savedUrl !== undefined && <div ref={addressBox}>
        <Field label="Address" type="url" value={address} onInput={updateAddress} error={addressError || undefined} onCompositionStart={() => { composing.current = true; }}
          onCompositionEnd={(next) => { updateAddress(next); composing.current = false; }} onEnter={save} disabled={busy} />
      </div>}
      <Select label="Folder" value={folder} onChange={(next) => { draft.current.folder = next; setFolder(next); setError(""); }} disabled={busy}
        options={[{ value: NO_FOLDER, label: "Unfiled" }, ...(folderMissing ? [{ value: folder, label: "Previous folder unavailable" }] : []), ...props.folders.map((f) => ({ value: f.id, label: f.name })), { value: NEW_FOLDER, label: "New folder…" }]} />
      {folder === NEW_FOLDER && <div ref={newFolderBox}>
        <Field label="New folder" value={newFolder} onInput={updateNewFolder} error={newFolderError || undefined} onCompositionStart={() => { composing.current = true; }}
          onCompositionEnd={(next) => { updateNewFolder(next); composing.current = false; }} onEnter={save} disabled={busy} />
      </div>}
      {suggested && <div class="bm-suggest">
        <span class="muted">Suggested</span>
        <button type="button" class="bm-suggest-chip" disabled={busy} aria-label={`Put it in ${suggested.name}`}
          onClick={(e) => {
            // The chip disappears on selection. Keep keyboard control on the folder it just picked.
            const chip = e.currentTarget;
            if (e.detail === 0 && chip.ownerDocument.hasFocus() && chip === chip.ownerDocument.activeElement) {
              chip.closest('[role="dialog"]')?.querySelector("select")?.focus();
            }
            draft.current.folder = suggested.id; setFolder(suggested.id); setError("");
          }}>{suggested.name}</button>
      </div>}
      {saveReview && <ErrorNote error={saveReview} />}
      {(error || removeNeedsReview) && <ErrorNote error={error || "This bookmark or workspace changed. Reopen the bookmark dialog to review what’s saved."} />}
    </Dialog>
  );
}
