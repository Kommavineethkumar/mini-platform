// "Share a file for this…": walk the workspace's folders and press one file. Nothing is shared here, the next dialog asks first.
// Also for choosing a file to add to something (pdfpages/), with words of its own and only the files that fit.
import { Button, Dialog, Field, Icon } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { api, explain } from "../api";
import { useRowKeys } from "../focus";
import { type FileEntry, fileIcon, fileTone, formatBytes, sortEntries } from "../core";
import { useSwapped } from "../motion";
import { holdsWords, shareProblem } from "./shelf";

/** More than this and a filter is quicker than looking; far more and drawing them all is slow. */
const FILTER_FROM = 12, DRAWN = 200;
const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));

export function ChooseFile({ name, what, title = `Choose a file for ${name}`, sub = `“${what}” Nothing is shared yet.`, only, start, onPick, onClose }: { /** Who asked, and for what. */ name?: string; what?: string; title?: string; sub?: string; /** Only files this says yes to are listed, and any of them can be chosen. */ only?: (file: FileEntry) => boolean; start: string; onPick: (path: string) => void; onClose: () => void }) {
  const [folder, setFolder] = useState(start);
  const [entries, setEntries] = useState<FileEntry[]>();
  const [query, setQuery] = useState("");
  const [failed, setFailed] = useState("");
  const list = useRef<HTMLElement>(null), box = useRef<HTMLDivElement>(null);
  const keys = useRowKeys(box, "button.shelf-choice");
  // The folder whose names are shown, once they were read.
  const read = useRef(start);
  if (entries) read.current = folder;
  useSwapped(list, read.current);
  useEffect(() => {
    let live = true;
    const workspace = mini.context?.workspace;
    setEntries(undefined);
    setFailed("");
    api.list(folder, false).then((reply) => {
      if (!live || workspace !== mini.context?.workspace) return;
      if (!Array.isArray(reply?.entries)) throw new Error("Files could not read this folder.");
      setEntries(sortEntries(reply.entries.filter((e) => !e.hidden && !(e.kind === "dir" && e.blocked) && (e.kind === "dir" || !only || only(e))), "name"));
    }).catch((e) => { if (live) { setEntries([]); setFailed(explain(e)); } });
    return () => { live = false; };
  }, [folder]);
  // The dialog opens before the folder is read: the list holds the keyboard until then, or Cancel would get it.
  useLayoutEffect(() => { list.current?.focus({ preventScroll: true }); }, []);
  // The folder pressed goes away with its list: the list holds focus while the next one is read, then its first row.
  const enter = (next: string) => { list.current?.focus({ preventScroll: true }); setQuery(""); setFolder(next); };
  useEffect(() => { if (entries && document.activeElement === list.current) list.current?.querySelector<HTMLElement>("button:not(:disabled)")?.focus({ preventScroll: true }); }, [entries]);
  const shown = useMemo(() => (entries ?? []).filter((e) => holdsWords(e.name, query)), [entries, query]);
  const here = folder ? folder.slice(folder.lastIndexOf("/") + 1) : "Workspace";
  return <Dialog title={title} sub={sub} width={460} onClose={onClose} footer={<Button onClick={onClose}>Cancel</Button>}>
    <div class="picker-where">{folder && <Button size="sm" icon="up" onClick={() => enter(parentOf(folder))}>Up</Button>}<strong aria-live="polite">In {here}</strong>{folder && <span class="muted">{folder}</span>}</div>
    <div ref={box} {...keys} style={{ display: "contents" }}>
    {(entries?.length ?? 0) > FILTER_FROM && <div class="shelf-find"><Field ariaLabel={`Find in ${here}`} icon="search" value={query} onInput={setQuery} placeholder="Part of a name" /></div>}
    <section ref={list} tabIndex={-1} class="picker-list" aria-label={`Folders and files in ${here}`}>
      {entries === undefined && <p class="muted" role="status">Reading this folder…</p>}
      {shown.slice(0, DRAWN).map((e) => {
        const dir = e.kind === "dir", refused = dir || only ? undefined : shareProblem(e.path, e);
        return <button key={e.path} type="button" class={`file-row shelf-choice${refused ? " refused" : ""}`} disabled={!!refused} onClick={() => dir ? enter(e.path) : onPick(e.path)}>
          <span class={`ficon tone-${fileTone(e)}`} aria-hidden="true"><Icon name={fileIcon(e)} size={14} /></span>
          <span class="shelf-choice-text"><span class="file-name">{e.name}</span>{refused && <small>{refused}</small>}</span>
          {!dir && !refused && <span class="row-meta">{formatBytes(e.size)}</span>}
        </button>;
      })}
      {shown.length > DRAWN && <p class="muted">{shown.length - DRAWN} more. Type part of a name to find one.</p>}
      {entries && !shown.length && !failed && <p class="muted" role="status">{query ? "No name here matches." : `Nothing in ${here}.`}</p>}
    </section>
    </div>
    {failed && <div class="error-note" role="alert"><Icon name="warn" size={13} />{failed}</div>}
  </Dialog>;
}
