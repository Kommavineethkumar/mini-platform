import { useEffect, useId, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Dialog, fileNameProblem, Icon, platformKind } from "@mini/kit";
import { api, explain } from "./api";
import { sortEntries } from "./core";
import { LikelyPlaces } from "./belongs/LikelyPlaces";
import { useFocusBack, useRowKeys } from "./focus";
import { joinPath, requireLeafName } from "./policy";

const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
const leafOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/**
 * Choose the folder a file or folder is copied or moved into, by walking the workspace's folders. `target` cannot be
 * moved into itself, so it is not offered as a place to go.
 */
export function FolderPicker({ verb, act, target, many, start, pending, error, onPick, onClose }: {
  verb: "Move" | "Copy"; /** What the button says, when nothing goes yet. */ act?: string; target: string; /** Several items at once (pick/): their paths and what to call them. */ many?: { title: string; paths: readonly string[] }; start: string; pending: boolean; error: string; onPick: (folder: string) => void; onClose: () => void;
}) {
  const [folder, setFolder] = useState(start);
  const [folders, setFolders] = useState<{ path: string; name: string }[]>();
  const [failed, setFailed] = useState("");
  const request = useRef(0);
  const live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);
  useEffect(() => {
    const mine = ++request.current, workspace = mini.context?.workspace;
    const current = () => live.current && mine === request.current && workspace === mini.context?.workspace;
    setFolders(undefined);
    setFailed("");
    api.list(folder, false).then((reply) => {
      if (!current()) return;
      if (!Array.isArray(reply?.entries)) throw new Error("Files could not read this folder.");
      setFolders(sortEntries(reply.entries.filter((e) => e.kind === "dir" && !e.blocked && !e.hidden && (many || e.path !== target)), "name").map((e) => ({ path: e.path, name: e.name })));
    }).catch((e) => { if (current()) { setFolders([]); setFailed(explain(e)); } });
  }, [folder, target]);
  // The folder pressed goes away with the list it was in: the list holds focus while the next one is read, then its first row.
  const list = useRef<HTMLElement>(null);
  const keys = useRowKeys(list, "button.file-row");
  useFocusBack(pending); // it could not be moved or copied: the chooser is still here
  const enter = (next: string, leaves: boolean) => { if (leaves) list.current?.focus({ preventScroll: true }); setFolder(next); };
  useEffect(() => {
    if (folders && list.current && document.activeElement === list.current) list.current.querySelector<HTMLElement>("button:not(:disabled)")?.focus({ preventScroll: true });
  }, [folders]);
  // A folder that is not there yet can be made here and is entered at once, so what was picked still goes into it in one go.
  const [naming, setNaming] = useState<{ error: string; making: boolean }>();
  const problemId = useId();
  const nameField = useRef<HTMLInputElement>(null);
  const addFolder = useRef<HTMLDivElement>(null);
  const making = !!naming?.making;
  const asking = !!naming;
  // Escape puts away the name being typed, not the chooser. Read as it is now: the dialog keeps the first function it is given.
  const askingNow = useRef(asking);
  askingNow.current = asking;
  useEffect(() => { if (asking) nameField.current?.focus(); }, [asking]);
  const stopNaming = () => {
    if (making) return;
    setNaming(undefined);
    addFolder.current?.focus({ preventScroll: true });
  };
  const make = async () => {
    if (!naming || making || pending) return;
    const workspace = mini.context?.workspace;
    const current = () => live.current && workspace === mini.context?.workspace;
    setNaming({ error: "", making: true });
    try {
      const name = requireLeafName(nameField.current?.value);
      const refused = fileNameProblem(name, platformKind());
      if (refused) throw new Error(refused);
      const path = joinPath(folder, name);
      const made = await api.createFolder(path);
      if (!current()) return;
      if (made?.path !== path) throw new Error("Files could not confirm the new folder. Check the list before trying again.");
      setNaming(undefined);
      enter(path, true);
    } catch (e) { if (current()) setNaming({ error: explain(e), making: false }); }
  };
  const here = folder ? leafOf(folder) : "Workspace";
  const samePlace = !act && verb === "Move" && (many?.paths ?? [target]).every((path) => folder === parentOf(path));
  // One of several picked folders is shown but cannot be entered: it can't go into itself.
  const itself = (path: string) => !!many?.paths.includes(path);
  return <Dialog title={many?.title ?? `${verb} ${leafOf(target)}`} sub={many && many.paths.length > 1 ? "Choose where they go. Nothing is replaced: a name that is taken there gets a number." : `Choose where it goes. Nothing is replaced: if the name is taken there, this one gets a number.`} onClose={() => { if (!pending && !making) onClose(); }} canEscape={() => !askingNow.current}
    footer={<><Button disabled={pending || making} onClick={onClose}>Cancel</Button><Button kind="primary" disabled={pending || asking || samePlace || folders === undefined} onClick={() => onPick(folder)}>{act ?? (verb === "Move" ? "Move here" : "Copy here")}</Button></>}>
    <div class="picker-where" ref={addFolder} tabIndex={-1}>{folder && <Button size="sm" icon="up" disabled={pending || asking} onClick={() => enter(parentOf(folder), !parentOf(folder))}>Up</Button>}<strong aria-live="polite">In {here}</strong>{folder.includes("/") && <span class="muted">{folder}</span>}<span class="toolbar-grow" />{!asking && <Button size="sm" icon="plus" disabled={pending || folders === undefined || !!failed} onClick={() => setNaming({ error: "", making: false })}>New folder</Button>}</div>
    {naming && <fieldset class="picker-new" aria-label={`New folder in ${here}`} onKeyDown={(e) => { if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); stopNaming(); } }}>
      <input ref={nameField} class="name-input" aria-label="Folder name" placeholder="Folder name" readOnly={making} aria-invalid={naming.error ? true : undefined} aria-describedby={naming.error ? problemId : undefined}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); if (!e.repeat) void make(); } }} />
      <Button size="sm" disabled={making} onClick={stopNaming}>Not now</Button>
      <Button size="sm" kind="primary" disabled={making} onClick={() => void make()}>Create</Button>
    </fieldset>}
    {naming?.error && <div id={problemId} class="error-note" role="alert"><Icon name="warn" size={13} />{naming.error}</div>}
    {verb === "Move" && !act && !asking && <LikelyPlaces paths={many?.paths ?? [target]} shown={folder === start} disabled={pending} onGo={(next) => enter(next, true)} />}
    <section ref={list} {...keys} tabIndex={-1} class="picker-list" aria-label={`Folders in ${here}`}>
      {folders === undefined && <p class="muted" role="status">Reading folders…</p>}
      {folders?.map((f) => <button key={f.path} type="button" class={`file-row${itself(f.path) ? " pick-itself" : ""}`} disabled={pending || asking || itself(f.path)} onClick={() => enter(f.path, true)}><span class="ficon tone-folder" aria-hidden="true"><Icon name="folder" size={14} /></span><span class="file-name">{f.name}</span>{itself(f.path) && <span class="row-meta">Can’t go into itself</span>}</button>)}
      {folders?.length === 0 && !failed && <p class="muted">No folders inside {here}.</p>}
    </section>
    {samePlace && <p class="muted" role="status">{many && many.paths.length > 1 ? "They are" : "It is"} already in this folder.</p>}
    {pending && <p class="muted" role="status">Waiting for Files to confirm…</p>}
    {(failed || error) && <div class="error-note" role="alert"><Icon name="warn" size={13} />{failed || error}</div>}
  </Dialog>;
}
