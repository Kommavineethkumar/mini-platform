import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Dialog, Icon } from "@mini/kit";
import { api, explain } from "./api";
import { sortEntries } from "./core";

const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
const leafOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/**
 * Choose the folder a file or folder is copied or moved into, by walking the workspace's folders. `target` cannot be
 * moved into itself, so it is not offered as a place to go.
 */
export function FolderPicker({ verb, target, many, start, pending, error, onPick, onClose }: {
  verb: "Move" | "Copy"; target: string; /** Several items at once (pick/): their paths and what to call them. */ many?: { title: string; paths: readonly string[] }; start: string; pending: boolean; error: string; onPick: (folder: string) => void; onClose: () => void;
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
  const enter = (next: string, leaves: boolean) => { if (leaves) list.current?.focus({ preventScroll: true }); setFolder(next); };
  useEffect(() => {
    if (folders && list.current && document.activeElement === list.current) list.current.querySelector<HTMLElement>("button:not(:disabled)")?.focus({ preventScroll: true });
  }, [folders]);
  const here = folder ? leafOf(folder) : "Workspace";
  const samePlace = verb === "Move" && (many?.paths ?? [target]).every((path) => folder === parentOf(path));
  // One of several picked folders is shown but cannot be entered: it can't go into itself.
  const itself = (path: string) => !!many?.paths.includes(path);
  return <Dialog title={many?.title ?? `${verb} ${leafOf(target)}`} sub={many && many.paths.length > 1 ? "Choose where they go. Nothing is replaced: a name that is taken there gets a number." : `Choose where it goes. Nothing is replaced: if the name is taken there, this one gets a number.`} onClose={() => { if (!pending) onClose(); }}
    footer={<><Button disabled={pending} onClick={onClose}>Cancel</Button><Button kind="primary" disabled={pending || samePlace || folders === undefined} onClick={() => onPick(folder)}>{verb === "Move" ? "Move here" : "Copy here"}</Button></>}>
    <div class="picker-where">{folder && <Button size="sm" icon="up" disabled={pending} onClick={() => enter(parentOf(folder), !parentOf(folder))}>Up</Button>}<strong aria-live="polite">In {here}</strong>{folder && <span class="muted">{folder}</span>}</div>
    <section ref={list} tabIndex={-1} class="picker-list" aria-label={`Folders in ${here}`}>
      {folders === undefined && <p class="muted" role="status">Reading folders…</p>}
      {folders?.map((f) => <button key={f.path} type="button" class={`file-row${itself(f.path) ? " pick-itself" : ""}`} disabled={pending || itself(f.path)} onClick={() => enter(f.path, true)}><span class="ficon tone-folder" aria-hidden="true"><Icon name="folder" size={14} /></span><span class="file-name">{f.name}</span>{itself(f.path) && <span class="row-meta">Can’t go into itself</span>}</button>)}
      {folders?.length === 0 && !failed && <p class="muted">No folders inside {here}.</p>}
    </section>
    {samePlace && <p class="muted" role="status">{many && many.paths.length > 1 ? "They are" : "It is"} already in this folder.</p>}
    {pending && <p class="muted" role="status">Waiting for Files to confirm…</p>}
    {(failed || error) && <div class="error-note" role="alert"><Icon name="warn" size={13} />{failed || error}</div>}
  </Dialog>;
}
