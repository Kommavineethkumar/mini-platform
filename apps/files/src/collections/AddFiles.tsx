// Collections (Labs): “Add files”: anything in the workspace, the newest first, found by words of its name or folder.
import { useMemo, useRef, useState } from "preact/hooks";
import { Button, Dialog, Field, Icon, Spinner } from "@mini/kit";
import { fileIcon, fileTone } from "../core";
import { missingWords, type FileFact } from "../finder/model";
import { fold } from "../finder/words";
import { leaf, placeOf, plural, type Adding } from "./model";

const ROWS = 80;
interface One extends Adding { mtime: number; fact: FileFact }

export function AddFiles({ name, files, folders, looking, has, onAdd, onClose }: { name: string; files?: readonly FileFact[]; folders: readonly string[]; looking: boolean; has: (path: string) => boolean; onAdd: (items: Adding[]) => void; onClose: () => void }) {
  const [query, setQuery] = useState(""), [picked, setPicked] = useState<ReadonlyMap<string, Adding>>(new Map()), list = useRef<HTMLUListElement>(null);
  const all = useMemo(() => [
    ...(files ?? []).map((f): One => ({ path: f.path, kind: "file", size: f.size, mtime: f.mtime, fact: f })).sort((a, b) => b.mtime - a.mtime),
    ...folders.map((path): One => ({ path, kind: "dir", mtime: 0, fact: { path, name: leaf(path), size: 0, mtime: 0 } })),
  ], [files, folders]);
  const words = fold(query).split(/\s+/).filter(Boolean), found = useMemo(() => all.filter((f) => !missingWords(f.fact, words, 0).length), [all, words.join(" ")]);
  // One whose own name has every word comes before one that is only in a folder called that.
  const shown = useMemo(() => words.length ? [...found.filter((f) => words.every((w) => fold(f.fact.name).includes(w))), ...found.filter((f) => !words.every((w) => fold(f.fact.name).includes(w)))].slice(0, ROWS) : found.slice(0, ROWS), [found]);
  const toggle = (f: One) => setPicked((p) => { const next = new Map(p); if (!next.delete(f.path)) next.set(f.path, { path: f.path, kind: f.kind, size: f.size }); return next; });
  const onKey = (e: KeyboardEvent) => {
    if (!/^(ArrowDown|ArrowUp)$/.test(e.key)) return;
    const rows = [...(list.current?.querySelectorAll<HTMLElement>("button:not(:disabled)") ?? [])], at = rows.indexOf(document.activeElement as HTMLElement);
    e.preventDefault();
    rows[Math.max(0, Math.min(rows.length - 1, at + (e.key === "ArrowDown" ? 1 : -1)))]?.focus();
  };
  return <Dialog title={`Add to ${name}`} sub="They stay in their folders." width={520} class="coll-adding" typed={[...picked.keys()]} onClose={onClose} first="input"
    footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!picked.size} onClick={() => onAdd([...picked.values()])}>{picked.size ? `Add ${plural(picked.size, "item")}` : "Add"}</Button></>}>
    {/* biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys go from the field into the list and along it; both are controls of their own. */}
    <div class="coll-choose" onKeyDown={onKey}>
      <Field icon="search" ariaLabel="Find files and folders" placeholder="Find files and folders" value={query} onInput={setQuery} />
      {!files && <p class="coll-quiet coll-busy">{looking ? <><Spinner size={12} label="" /> Looking through your files…</> : "Files could not look through this workspace."}</p>}
      {files && !shown.length && <p class="coll-quiet" role="status">{words.length ? "Nothing fits. Try a shorter word." : "There are no files here yet."}</p>}
      <ul ref={list} class="coll-find">{shown.map((f) => {
        const entry = { kind: f.kind, name: f.fact.name }, inIt = has(f.path), on = picked.has(f.path);
        return <li key={f.path}><button type="button" aria-pressed={on || inIt} disabled={inIt} title={f.path} onClick={() => toggle(f)}>
          <span class="coll-tick" data-on={on || inIt ? "" : undefined} aria-hidden="true">{(on || inIt) && <Icon name="check" size={11} />}</span>
          <span class="coll-thumb" aria-hidden="true"><span class="coll-paper coll-mark" data-tone={fileTone(entry)}><Icon name={fileIcon(entry)} size={15} /></span></span>
          <span class="coll-row-what"><bdi class="coll-name">{f.fact.name}</bdi><span class="coll-sub"><span>{inIt ? "In it already" : placeOf(f)}</span></span></span></button></li>;
      })}</ul>
      {found.length > shown.length && <p class="coll-quiet">{(found.length - shown.length).toLocaleString("en-US")} more. Type part of a name to find one.</p>}
    </div>
  </Dialog>;
}
