// ONB-18: after the person picks a bookmarks file, show what is in it before anything is stored: its folder tree with how
// many new bookmarks each holds, every folder ticked. Unticking a folder leaves it out with everything inside it; Import
// brings in only what is still ticked, then the import button says what came in. The file was read on this device as
// text (core/bookmarkImport.ts); nothing in it is opened, loaded or sent anywhere.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog } from "@mini/kit";
import { IMPORT_MAX, LOOSE_KEY, flattenImportTree, importFolderTree, selectImport, type BookmarkImport, type ImportFolderNode } from "../core/bookmarkImport";
import { selectTabs, tabImportLine, type TabImport } from "../core/tabImport";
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
  // One press for "none of these, then the two I want", and back. It covers every folder, not only the ones a search shows.
  const anyTicked = rows.some((r) => r.depth === 0 && !unticked.has(r.key)) || (tree.loose > 0 && !unticked.has(LOOSE_KEY));
  const toggleAll = (on: boolean) => {
    if (retired.current || busy.current) return;
    const next = new Set(on ? [] : [...rows.filter((r) => r.depth === 0).map((r) => r.key), LOOSE_KEY]);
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
          <Button size="sm" kind="ghost" disabled={working} onClick={() => toggleAll(!anyTicked)}>{anyTicked ? "Untick all" : "Tick all"}</Button>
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
            <li key={r.key} style={{ paddingLeft: `calc(var(--sp-3) + ${r.depth} * var(--sp-5))` }}>
              <Checkbox checked={!off && !unticked.has(r.key)} disabled={off || working} onChange={(on) => {
                // A retained child control must respect its parent's latest choice before paint.
                if (!parentOff(r, currentUnticked.current)) toggle(r.key, on);
              }}
                label={<span class="imp-row"><span>{r.name}</span> <span class="muted imp-count">{count}</span>{nameContext.has(r.key) && <span class="sr-only">{nameContext.get(r.key)}</span>}</span>} />
            </li>
          );
        })}
        {tree.loose > 0 && looseShown && (
          <li key="loose">
            <Checkbox checked={!unticked.has(LOOSE_KEY)} disabled={working} onChange={(on) => toggle(LOOSE_KEY, on)}
              label={<span class="imp-row"><span>{UNFILED}</span> <span class="muted imp-count">{tree.loose.toLocaleString()}</span></span>} />
          </li>
        )}
      </ul>
      {rows.length > 0 && <div class="hint">Bookmarks kept outside your own folders, as on the bookmarks bar, go to Unfiled. A folder inside another folder is merged into it.</div>}
    </Dialog>
  );
}

/** What the file held, in words: how many tabs can open and what was left out. */
export function tabPreviewLine(imp: TabImport): string {
  const parts = [`${n(imp.tabs.length, "tab")} to open`];
  if (imp.skipped.duplicate) parts.push(`${imp.skipped.duplicate.toLocaleString()} already open or listed twice`);
  if (imp.skipped.unsafe) parts.push(`${n(imp.skipped.unsafe, "address")} left out (not web pages)`);
  return parts.join(" · ");
}

/**
 * The same window for a file of open tabs (Arc's sidebar file, a tab list, a list of addresses): pinned tabs ticked, the rest
 * left for the person to include. The file was read on this device as text; nothing in it is opened until Import.
 */
export function ImportTabsDialog(props: { file: string; imp: TabImport; onImport: (pick: { pinned: boolean; other: boolean }) => void | Promise<void>; onClose: () => void }) {
  useEffect(() => occlude("bookmark-import"), []);
  const pinnedCount = useMemo(() => props.imp.tabs.filter((t) => t.pinned).length, [props.imp]);
  const otherCount = props.imp.tabs.length - pinnedCount;
  // With no pinned tabs in the file there is nothing else to weigh, so the one row starts ticked.
  const [pinned, setPinned] = useState(pinnedCount > 0);
  const [other, setOther] = useState(pinnedCount === 0 && otherCount > 0);
  const current = useRef({ pinned, other });
  const busy = useRef(false);
  const retired = useRef(false);
  useLayoutEffect(() => () => { retired.current = true; }, []);
  const [working, setWorking] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const chosen = selectTabs(props.imp, { pinned, other });
  const set = (next: { pinned: boolean; other: boolean }) => {
    if (retired.current || busy.current) return;
    current.current = next;
    setPinned(next.pinned);
    setOther(next.other);
  };
  const go = async () => {
    if (retired.current || busy.current) return;
    const pick = current.current;
    if (!selectTabs(props.imp, pick).tabs.length) return;
    busy.current = true;
    setWorking(true);
    setUnconfirmed(false);
    try {
      await props.onImport(pick);
    } catch {
      if (!retired.current) setUnconfirmed(true);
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
    <Dialog title={`Import from “${props.file}”`} sub="Read on this device. Tabs open asleep, so nothing loads until you click one." width={440} onClose={close}
      footer={<>
        <span class="imp-choice muted" role="status" aria-live="polite">{tabImportLine(props.imp, pinned, other)}</span>
        <Button onClick={close} disabled={working}>Cancel</Button>
        <Button kind="primary" onClick={go} busy={working} disabled={!chosen.tabs.length}>{working ? "Importing…" : "Import"}</Button>
      </>}>
      <div class="imp-line">{tabPreviewLine(props.imp)}</div>
      {unconfirmed && <p role="alert">Could not confirm the tabs opened. Check your tab strip before trying Import again.</p>}
      <ul class="imp-tree" aria-label="Tabs in the file">
        {pinnedCount > 0 && (
          <li>
            <Checkbox checked={pinned} disabled={working} onChange={(on) => set({ pinned: on, other: current.current.other })}
              label={<>Pinned tabs <span class="muted imp-count">({pinnedCount.toLocaleString()})</span></>} />
          </li>
        )}
        {otherCount > 0 && (
          <li>
            <Checkbox checked={other} disabled={working} onChange={(on) => set({ pinned: current.current.pinned, other: on })}
              label={<>Other open tabs <span class="muted imp-count">({otherCount.toLocaleString()})</span></>} />
          </li>
        )}
      </ul>
    </Dialog>
  );
}
