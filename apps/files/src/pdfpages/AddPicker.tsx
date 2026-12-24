// Join and split PDFs (Labs): choose the PDFs and pictures whose pages come in, by walking the workspace's folders, and where they go.
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Dialog, Icon, Segmented } from "@mini/kit";
import { api, explain } from "../api";
import { fileIcon, fileTone, formatBytes, sortEntries } from "../core";
import { parentPath } from "../policy";
import { canJoin } from "./model";

const leaf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
interface Row { path: string; name: string; kind: string; size: number }

export type Where = "after" | "start" | "end";
export function AddPicker({ start, after, onAdd, onClose }: {
  start: string;
  /** The page the new ones can go after, in words: "page 4". */
  after: string | undefined;
  onAdd: (paths: string[], where: Where) => void; onClose: () => void;
}) {
  const [folder, setFolder] = useState(start), [rows, setRows] = useState<Row[]>(), [failed, setFailed] = useState(""), [chosen, setChosen] = useState<readonly string[]>([]), [where, setWhere] = useState<Where>(after ? "after" : "end");
  const list = useRef<HTMLElement>(null);
  useEffect(() => {
    const workspace = mini.context?.workspace;
    let live = true;
    setRows(undefined); setFailed("");
    api.list(folder, false).then((reply) => {
      if (!live || workspace !== mini.context?.workspace) return;
      if (!Array.isArray(reply?.entries)) throw new Error("Files could not read this folder.");
      setRows(sortEntries(reply.entries.filter((e) => !e.blocked && !e.hidden && (e.kind === "dir" || (e.kind === "file" && canJoin(e.name)))), "name").map(({ path, name, kind, size }) => ({ path, name, kind, size })));
    }).catch((e) => { if (live) { setRows([]); setFailed(explain(e)); } });
    return () => { live = false; };
  }, [folder]);
  // The row pressed goes away with its list: the list keeps the keyboard until the next one is there.
  useEffect(() => { if (rows && document.activeElement === list.current) list.current?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true }); }, [rows]);
  const enter = (next: string) => { list.current?.focus({ preventScroll: true }); setFolder(next); };
  const step = (event: KeyboardEvent) => {
    if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) return;
    const all = [...list.current?.querySelectorAll<HTMLElement>("button") ?? []], at = all.indexOf(event.currentTarget as HTMLElement);
    event.preventDefault();
    all[Math.max(0, Math.min(all.length - 1, at + (event.key === "ArrowDown" ? 1 : -1)))]?.focus();
  };
  const here = folder ? leaf(folder) : "Workspace", elsewhere = chosen.filter((path) => parentPath(path) !== folder).length;
  return <Dialog title="Add pages" sub="All pages of a file come in. Take out the ones you do not need afterwards." width={520} first=".picker-list button" onClose={onClose}
    footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!chosen.length} onClick={() => onAdd([...chosen], where)}>{chosen.length > 1 ? `Add ${chosen.length} files` : "Add pages"}</Button></>}>
    <div class="picker-where">{folder && <Button size="sm" icon="up" onClick={() => enter(parentPath(folder))}>Up</Button>}<strong aria-live="polite">In {here}</strong>{parentPath(folder) && <span class="muted">{folder}</span>}</div>
    <section ref={list} tabIndex={-1} class="picker-list pp-choose" aria-label={`PDFs and pictures in ${here}`}>
      {rows === undefined && <p class="muted" role="status">Reading {here}…</p>}
      {rows?.map((row) => {
        const picked = chosen.includes(row.path), dir = row.kind === "dir";
        return <button key={row.path} type="button" class={`file-row${picked ? " picked" : ""}`} aria-pressed={dir ? undefined : picked} title={row.name} onKeyDown={step} onClick={() => dir ? enter(row.path) : setChosen((all) => picked ? all.filter((path) => path !== row.path) : [...all, row.path])}>
          <span class={`ficon tone-${dir ? "folder" : fileTone({ kind: "file", name: row.name })}`} aria-hidden="true"><Icon name={dir ? "folder" : fileIcon({ kind: "file", name: row.name })} size={14} /></span>
          <span class="file-name">{row.name}</span>
          {dir ? <Icon name="right" size={12} /> : <span class="row-meta mono">{formatBytes(row.size)}</span>}
          {!dir && <span class="pp-pick" aria-hidden="true">{picked && <Icon name="check" size={14} />}</span>}
        </button>;
      })}
      {rows?.length === 0 && !failed && <p class="muted">No PDFs, pictures or folders in {here}.</p>}
    </section>
    {failed && <div class="error-note" role="alert"><Icon name="warn" size={13} />{failed}</div>}
    {elsewhere > 0 && <p class="muted pp-else" role="status">{`${elsewhere} more chosen in another folder.`}</p>}
    <div class="pp-where"><span id="pp-where">Put them</span><Segmented kind="choice" label="Where the pages go" items={[{ value: "start", label: "At the start" }, ...(after ? [{ value: "after" as const, label: `After ${after}` }] : []), { value: "end", label: "At the end" }]} value={where} onChange={(next) => setWhere(next as Where)} /></div>
  </Dialog>;
}
