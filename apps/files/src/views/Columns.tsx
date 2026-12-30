// Folder views (Labs): the folders on the way to the open one, each in a column of its own beside the list, and the folder the cursor is
// on in the next one. The open folder's column is the list itself, so everything the list does works there; a press here goes there.
import type { ComponentChildren, JSX } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Icon, rowRuns, measureRows, Spinner, useRowWindow } from "@mini/kit";
import { api, explain } from "../api";
import { fileIcon, fileTone, sortListing, type FileEntry, type Order } from "../core";
import { useRowKeys } from "../focus";
import { onOwn } from "../newhere/own";
import { splitName } from "../previews/pictures";
import { wayTo } from "./model";

export interface ColumnsHost {
  folder: string;
  workspace: string | undefined;
  /** Another reading of the open folder: the others may have changed as well. */
  entries: readonly FileEntry[];
  orderOf: (folder: string) => Order;
  enter: (folder: string) => void;
  file: (path: string) => void;
  /** What a folder needs to be dropped on (drag/). */
  drop: (folder: string) => { "data-drop-folder": string; class?: string; "data-opening"?: string };
  /** What a row needs to be dragged. */
  drag: (path: string) => JSX.HTMLAttributes<HTMLButtonElement>;
  marks: (entry: FileEntry) => ComponentChildren;
  /** The sign on a folder that sorts itself, for the corner of its icon, and the same in words (rules/). */
  sign: (folder: string) => ComponentChildren;
  signWords: (folder: string) => ComponentChildren;
  toList: () => void;
  /** The menu of one of `rows`, as in the list. */
  menu: (event: MouseEvent, rows: readonly FileEntry[]) => void;
}
type Read = { rows: FileEntry[] } | { failed: string } | undefined;
const leaf = (path: string) => path.slice(path.lastIndexOf("/") + 1) || "Workspace";
const measure = (box: HTMLElement) => measureRows(box, ".file-row");

/** What a folder holds, read again when `turn` changes and when Files itself changed something. */
function useListing(folder: string, turn: unknown): Read {
  const [read, setRead] = useState<Read>(), [own, setOwn] = useState(0);
  useEffect(() => { let timer: ReturnType<typeof setTimeout>; const off = onOwn(() => { clearTimeout(timer); timer = setTimeout(() => setOwn((n) => n + 1), 250); }); return () => { clearTimeout(timer); off(); }; }, []);
  useEffect(() => {
    let live = true;
    const at = mini.context?.workspace;
    api.list(folder, true).then((reply) => {
      if (!live || at !== mini.context?.workspace) return;
      if (!Array.isArray(reply?.entries)) throw new Error("Files could not read this folder.");
      setRead({ rows: reply.entries.filter((entry) => !entry.hidden || entry.blocked) });
    }).catch((e) => { if (live) setRead((had) => had && "rows" in had ? had : { failed: explain(e) }); });
    return () => { live = false; };
  }, [folder, turn, own]);
  return read;
}

function Column({ host, folder, chosen, last }: { host: ColumnsHost; folder: string; /** The way goes on through this one. */ chosen?: string; last?: boolean }) {
  const list = useRef<HTMLDivElement>(null), read = useListing(folder, host.entries), { by, back } = host.orderOf(folder);
  const rows = useMemo(() => read && "rows" in read ? sortListing(read.rows, by, back) : [], [read, by, back]);
  const at = rows.findIndex((row) => row.path === chosen), keys = useRowKeys(list, "button.file-row");
  const win = useRowWindow(list, { count: rows.length, guess: { pitch: 33, gap: 1 }, measure });
  const runs = win.long ? rowRuns(rows.length, win.from, win.to, [at]) : [{ key: "in", skip: 0, from: 0, to: rows.length }];
  useLayoutEffect(() => { if (at < 0) return; if (win.long) win.show(at); else list.current?.querySelector(".on-way")?.scrollIntoView?.({ block: "nearest", inline: "nearest" }); }, [at < 0, chosen]);
  const drop = host.drop(folder);
  return <section class={`views-column${last ? " ahead" : ""}`} aria-label={leaf(folder)}>
    <header {...drop} class={`views-column-head ${drop.class ?? ""}`}><span class="ficon tone-folder" aria-hidden="true"><Icon name="folder" size={14} />{host.sign(folder)}</span><button type="button" title={folder || "Workspace"} onClick={() => host.enter(folder)}>{leaf(folder)}{host.signWords(folder)}</button></header>
    <div ref={list} class="views-column-list mini-scroll-fade" data-drop-folder={folder} onContextMenu={(e) => host.menu(e, rows)} onKeyDown={(e) => {
      if (e.key === "ArrowRight" && !last) {
        if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey ||
            !(e.target instanceof HTMLButtonElement) || !e.target.matches("button.file-row:not(:disabled)")) return;
        e.preventDefault(); host.toList();
      } else keys.onKeyDown?.(e);
    }}>
      {!read ? <p class="views-column-note"><Spinner size={12} label="" /> Reading…</p> : "failed" in read ? <p class="views-column-note" role="status">{read.failed}</p> : !rows.length ? <p class="views-column-note">Empty</p>
        : runs.flatMap((run, n) => [win.long && <div key={`skip:${run.key}`} aria-hidden="true" style={{ height: `${win.room(run.skip, n > 0)}px` }} />, ...rows.slice(run.from, run.to).map((row) => {
          const dir = row.kind === "dir", [head, tail] = splitName(row.name), into = dir && !row.blocked ? host.drop(row.path) : undefined;
          return <button type="button" key={row.path} data-flip-key={row.path === chosen ? undefined : row.path} {...(row.blocked || row.path === chosen ? undefined : host.drag(row.path))} {...into} class={`file-row${row.path === chosen ? " on-way" : ""}${row.blocked ? " blocked" : ""}${into?.class ? " add-over" : ""}`} aria-current={row.path === chosen ? "true" : undefined} disabled={row.blocked} title={row.blocked ? row.blockReason : row.name}
            onClick={() => { if (dir) host.enter(row.path); else host.file(row.path); }}>
            <span class={`ficon tone-${row.blocked ? "blocked" : fileTone(row)}`} aria-hidden="true"><Icon name={row.blocked ? "lock" : fileIcon(row)} size={14} />{dir && host.sign(row.path)}</span>
            <bdi class="views-name"><span>{head}</span>{tail && <span>{tail}</span>}</bdi>{dir && host.signWords(row.path)}{host.marks(row)}
            {dir && <span class="views-more" aria-hidden="true"><Icon name="right" size={12} /></span>}
          </button>;
        })])}
    </div>
  </section>;
}

export function Columns({ host }: { host: ColumnsHost }) {
  const way = wayTo(host.folder), box = useRef<HTMLDivElement>(null);
  // The nearest folders stay in sight; the ones farther out are a scroll away.
  useLayoutEffect(() => { const el = box.current; if (el) el.scrollLeft = el.scrollWidth; }, [host.folder, host.workspace]);
  if (!way.length) return null;
  return <div ref={box} class="views-columns" data-mini-region="columns" data-mini-region-label="Folders on the way">
    {way.map((folder, i) => <Column key={`${host.workspace}:${folder}`} host={host} folder={folder} chosen={way[i + 1] ?? host.folder} />)}
  </div>;
}
/** What the folder under the cursor holds. */
export const Ahead = ({ host, folder }: { host: ColumnsHost; folder: string }) => <Column key={`${host.workspace}:${folder}`} host={host} folder={folder} last />;
