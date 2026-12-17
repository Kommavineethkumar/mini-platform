// ONB-18: after the person picks a bookmarks file, show what is in it before anything is stored: its folder tree with how
// many new bookmarks each holds, every folder ticked. Unticking a folder leaves it out with everything inside it; Import
// brings in only what is still ticked, then the import button says what came in. The file was read on this device as
// text (core/bookmarkImport.ts); nothing in it is opened, loaded or sent anywhere.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog } from "@mini/kit";
import { IMPORT_MAX, LOOSE_KEY, flattenImportTree, importFolderTree, selectImport, type BookmarkImport, type ImportFolderNode } from "../core/bookmarkImport";
import { occlude } from "../shell";
import { ListFilterField } from "./ListFilterField";
import "./ImportPreview.css";

const n = (k: number, w: string) => `${k.toLocaleString()} ${w}${k === 1 ? "" : "s"}`;

const UNFILED = "Not in a folder";

/** Indentation shows parents visually. State the same context in the checkbox name only where folder names collide. */
function folderNameContext(rows: readonly ImportFolderNode[], hasLoose: boolean): ReadonlyMap<string, string> {
  const counts = new Map<string, number>();
  if (hasLoose) counts.set(UNFILED.toLocaleLowerCase(), 1);
  for (const { name } of rows) {
    const normalized = name.toLocaleLowerCase();
    counts.set(normalized, (counts.get(normalized) ?? 0) + 1);
  }
  // Use the flattened display order and the displayed names, not path keys from the import.
  const parents: string[] = [];
  const context = new Map<string, string>();
  for (const row of rows) {
    parents.length = row.depth;
    if ((counts.get(row.name.toLocaleLowerCase()) ?? 0) > 1) {
      context.set(row.key, parents.length ? `, in ${parents.slice().reverse().join(" in ")}` : ", top-level folder");
    }
    parents.push(row.name);
  }
  return context;
}

/** The line over the tree: how many new bookmarks, and what the file holds that will not come in whatever is ticked. */
export function importPreviewLine(imp: BookmarkImport): string {
  const parts = [`${n(imp.items.length, "new bookmark")}`];
  if (imp.skipped.duplicate) parts.push(`${imp.skipped.duplicate.toLocaleString()} already here`);
  if (imp.skipped.unsafe) parts.push(`${imp.skipped.unsafe.toLocaleString()} not web addresses, left out`);
  return parts.join(" · ");
}

/** What Import would bring in for the ticks, in words for the footer. */
export function importChoiceLine(chosen: BookmarkImport): string {
  if (!chosen.items.length) return "Nothing ticked";
  const over = chosen.skipped.overCap ? ` (the first ${IMPORT_MAX.toLocaleString()}; untick folders to choose which)` : "";
  return `Imports ${n(chosen.items.length, "bookmark")}${over}`;
}

/** The folder rows a search shows: each folder whose name holds the words, with the folders around it and inside it, so
 *  a match is seen in place. Hiding a row changes nothing about what is ticked. */
export function matchFolderRows(rows: readonly ImportFolderNode[], query: string): Set<string> {
  const q = query.trim().toLocaleLowerCase();
  if (!q) return new Set(rows.map((r) => r.key));
  const hits = rows.filter((r) => r.name.toLocaleLowerCase().includes(q)).map((r) => r.key);
  const related = (a: string, b: string) => a === b || a.startsWith(`${b}\u001f`) || b.startsWith(`${a}\u001f`);
  return new Set(rows.filter((r) => hits.some((k) => related(r.key, k))).map((r) => r.key));
}

export function ImportPreviewDialog(props: { file: string; imp: BookmarkImport; onImport: (chosen: BookmarkImport) => void | Promise<void>; onClose: () => void }) {
  // The page underneath steps aside while the dialog is up (as BookmarkDialog does through useOcclusion).
  useEffect(() => occlude("bookmark-import"), []);
  const tree = useMemo(() => importFolderTree(props.imp), [props.imp]);
  const rows = useMemo(() => flattenImportTree(tree.folders), [tree]);
  const nameContext = useMemo(() => folderNameContext(rows, tree.loose > 0), [rows, tree.loose]);
  const [query, setQuery] = useState("");
  const shown = useMemo(() => matchFolderRows(rows, query), [rows, query]);
  const looseShown = !query.trim() || UNFILED.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
  const folderTotal = rows.length + (tree.loose > 0 ? 1 : 0);
  const shownTotal = rows.filter((r) => shown.has(r.key)).length + (tree.loose > 0 && looseShown ? 1 : 0);
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(new Set());
  const chosen = useMemo(() => selectImport(props.imp, unticked), [props.imp, unticked]);
  // Row counts describe the folder selection before the import cap; the footer reports what will actually fit.
  const includedByFolder = useMemo(() => {
    const counts = new Map<string, number>();
    const count = (folder: ImportFolderNode): number => {
      if (unticked.has(folder.key)) return 0;
      const included = folder.children.reduce((total, child) => total + count(child), folder.count);
      counts.set(folder.key, included);
      return included;
    };
    tree.folders.forEach(count);
    return counts;
  }, [tree, unticked]);
  const currentUnticked = useRef(unticked);
  const busy = useRef(false);
  const retired = useRef(false);
  useLayoutEffect(() => () => { retired.current = true; }, []);
  const [working, setWorking] = useState(false);
  const [importUnconfirmed, setImportUnconfirmed] = useState(false);
  const toggle = (key: string, on: boolean) => {
    if (retired.current || busy.current) return;
    const next = new Set(currentUnticked.current);
    if (on) next.delete(key); else next.add(key);
    currentUnticked.current = next;
    setUnticked(next);
  };
  // A folder inside an unticked one is left out with it: shown unticked and not tickable until its outer folder is.
  const parentOff = (r: ImportFolderNode, excluded = unticked) => rows.some((p) => p.depth < r.depth && excluded.has(p.key) && r.key.startsWith(`${p.key}\u001f`));
  const go = async () => {
    if (retired.current || busy.current) return;
    const selected = selectImport(props.imp, currentUnticked.current);
    if (!selected.items.length) return;
    busy.current = true;
    setWorking(true);
    setImportUnconfirmed(false);
    try {
      await props.onImport(selected);
    } catch {
      if (!retired.current) setImportUnconfirmed(true);
    } finally {
      busy.current = false;
      if (!retired.current) setWorking(false);
    }
  };
  const close = () => {
    if (retired.current || busy.current) return;
    retired.current = true;
    props.onClose();
  };
  return (
    <Dialog title={`Import from “${props.file}”`} sub="Read on this device. Untick a folder to leave it out." width={440} onClose={close}
      footer={<>
        <span class="imp-choice muted" role="status" aria-live="polite">{importChoiceLine(chosen)}</span>
        <Button onClick={close} disabled={working}>Cancel</Button>
        {/* Keep the deliberate retry target focused across an unconfirmed import. The synchronous busy guard prevents re-entry. */}
        <Button kind="primary" onClick={go} busy={working} disabled={!chosen.items.length}>{working ? "Importing…" : "Import"}</Button>
      </>}>
      <div class="imp-line">{importPreviewLine(props.imp)}</div>
      {importUnconfirmed && <p role="alert">Couldn’t confirm the bookmark import. Your folder selection is still here. Try Import again to check what’s saved and add only what’s missing.</p>}
      {folderTotal > 1 && (
        <div class="imp-find">
          <ListFilterField value={query} onInput={setQuery} label="Find a folder" placeholder="Find a folder"
            count={query.trim() ? `${shownTotal.toLocaleString()} of ${n(folderTotal, "folder")}` : n(folderTotal, "folder")} />
        </div>
      )}
      {query.trim() && shownTotal === 0 && <p class="imp-none muted">No folder named like “{query.trim()}”. Hidden folders keep their ticks.</p>}
      <ul class="imp-tree" aria-label="Folders in the file">
        {rows.filter((r) => shown.has(r.key)).map((r) => {
          const off = parentOff(r);
          const included = includedByFolder.get(r.key);
          const count = included !== undefined && included < r.total
            ? `${included.toLocaleString()} of ${r.total.toLocaleString()} selected` : r.total.toLocaleString();
          return (
            <li key={r.key} style={{ paddingLeft: `calc(${r.depth} * var(--sp-4))` }}>
              <Checkbox checked={!off && !unticked.has(r.key)} disabled={off || working} onChange={(on) => {
                // A retained child control must respect its parent's latest choice before paint.
                if (!parentOff(r, currentUnticked.current)) toggle(r.key, on);
              }}
                label={<>{r.name} <span class="muted imp-count">{count}</span>{nameContext.has(r.key) && <span class="sr-only">{nameContext.get(r.key)}</span>}</>} />
            </li>
          );
        })}
        {tree.loose > 0 && looseShown && (
          <li key="loose">
            <Checkbox checked={!unticked.has(LOOSE_KEY)} disabled={working} onChange={(on) => toggle(LOOSE_KEY, on)}
              label={<>{UNFILED} <span class="muted imp-count">{tree.loose.toLocaleString()}</span></>} />
          </li>
        )}
      </ul>
      {rows.length > 0 && <div class="hint">A browser's own folders, like Bookmarks bar, come in unfiled; a folder inside a folder joins its outer one.</div>}
    </Dialog>
  );
}
