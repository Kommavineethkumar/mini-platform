// The PDFs of the workspace folder that are not on Continue reading: the few newest, and on a press every other one, so a PDF whose name
// nobody remembers can be found by looking. The whole folder is walked only for that press (folderPdfs.ts keeps it bounded).
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Icon, LinkButton, Spinner } from "@mini/kit";
import { onRowKey } from "../labs/PanelShell";
import { FOLDER_LIMITS } from "../sample/start";
import { basename, byPath, newestFirst } from "../policy";
import type { FoundPdf } from "./folderPdfs";

/** Rows drawn at first, and with each "Show more". */
export const FOLDER_ROWS = 50;

export type ListFolder = (live: () => boolean) => Promise<{ pdfs: FoundPdf[]; cut: boolean }>;
/** What the list was left at, so that closing a PDF opened from it comes back to the same place. */
export interface FolderLeft { workspace?: string; open?: boolean; rows?: number; last?: number }

export function FolderList({ title, first, known, list, left, workspace, onOpen }: { title: string; /** The few that show unasked, which stay on top. */ first: readonly string[]; /** On Continue reading already. */ known: readonly string[]; list?: ListFolder; left: FolderLeft; workspace?: string; onOpen: (path: string) => void }) {
  if (left.workspace !== workspace) { left.workspace = workspace; left.open = false; left.rows = FOLDER_ROWS; left.last = undefined; }
  const [open, setOpen] = useState(!!left.open), [rows, setRows] = useState(left.rows ?? FOLDER_ROWS);
  const [read, setRead] = useState<{ paths: string[]; cut: boolean } | null>(null), [failed, setFailed] = useState(false), [tries, setTries] = useState(0);
  const box = useRef<HTMLUListElement>(null), goTo = useRef<number>(), back = useRef(left.last);
  const lister = useRef(list); lister.current = list;
  useEffect(() => {
    if (!open || !lister.current) return;
    let live = true;
    setFailed(false);
    lister.current(() => live).then(({ pdfs, cut }) => { if (live) setRead({ paths: [...pdfs].sort((a, b) => newestFirst(a, b) || byPath(a.path, b.path)).map((p) => p.path), cut }); }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [open, tries]);
  const seen = new Set(known), all = read ? [...first, ...read.paths.filter((p) => !first.includes(p) && !seen.has(p))] : [...first], shown = read ? all.slice(0, rows) : all;
  const button = (at: number) => box.current?.querySelectorAll<HTMLElement>(".ropen")[at];
  useLayoutEffect(() => {
    if (!read || !box.current) return;
    // The button goes with the press: the keyboard goes on at the first row it brought.
    if (goTo.current !== undefined) { const at = goTo.current; goTo.current = undefined; (button(at) ?? button(all.length - 1))?.focus({ preventScroll: true }); }
    // Back from a PDF opened here: at its row, or where it stood now that it is on Continue reading, unless the keyboard is somewhere by now.
    const row = back.current !== undefined ? button(Math.min(back.current, shown.length - 1)) : null, on = box.current?.ownerDocument.activeElement;
    back.current = undefined;
    if (row && (!on || on.contains(row))) { row.focus({ preventScroll: true }); row.scrollIntoView?.({ block: "center" }); }
  }, [read, rows, first.length > 0]);
  const go = useCallback((path: string, at: number) => { left.last = left.open ? at : undefined; onOpen(path); }, [onOpen]);
  if (!first.length) return null;
  const asked = open && !read && !failed;
  return (
    <section aria-label="In your workspace folder">
      <h2>{title}</h2>
      <ul class="recent" ref={box} onKeyDown={onRowKey}>{shown.map((file, i) => <li key={file}><button type="button" class="ropen" data-row="" title={file} onClick={() => go(file, i)}><span class="doc-badge" aria-hidden="true"><Icon name="doc" size={16} /></span><span class="rbody"><span class="rt">{basename(file).replace(/\.pdf$/i, "")}</span>{file.includes("/") && <span class="rm">{file.slice(0, file.lastIndexOf("/"))}</span>}</span></button></li>)}</ul>
      {/* Fewer than the few there is room for: those are all there are near the top of the folder, and the search looks in the rest. */}
      {list && !open && first.length >= FOLDER_LIMITS.shown && <LinkButton class="recent-more" expanded={false} onClick={() => { goTo.current = first.length; left.open = true; setOpen(true); }}>Show every PDF in your folder</LinkButton>}
      {asked && <p class="folder-line" role="status"><Spinner size={12} label="" />Looking in your folder…</p>}
      {failed && <p class="folder-line" role="alert">Couldn’t look in your folder. <Button size="sm" onClick={() => setTries((n) => n + 1)}>Try again</Button></p>}
      {read && all.length > shown.length && <LinkButton class="recent-more" expanded={false} onClick={() => { goTo.current = shown.length; left.rows = rows + FOLDER_ROWS; setRows(rows + FOLDER_ROWS); }}>Show {Math.min(FOLDER_ROWS, all.length - shown.length)} more</LinkButton>}
      {read && all.length === shown.length && <p class="folder-line" role="status">{read.cut ? "Your folder is very large, so not every PDF is listed." : all.length === first.length ? "There are no other PDFs in your folder." : `${all.length} PDFs, the newest first.`}</p>}
    </section>
  );
}
