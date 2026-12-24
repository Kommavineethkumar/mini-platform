// Compare two files (Labs): choose the other file. This folder's files first, the most alike name on top; a search looks everywhere.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Dialog, Icon } from "@mini/kit";
import { api, explain } from "../api";
import { fileIcon, fileTone, formatBytes, relativeTime, rowTime } from "../core";
import { useRowKeys } from "../focus";
import { parentPath } from "../policy";
import { useEscapeClears } from "../SearchField";
import { nameLikeness } from "./compare";
import "./compare.css";

interface Choice { path: string; name: string; size: number; mtime?: number | null }
const leaf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const SHOWN = 60;

export function ComparePicker({ path, onPick, onClose }: { path: string; onPick: (path: string) => void; onClose: () => void }) {
  const folder = parentPath(path), name = leaf(path);
  const [here, setHere] = useState<Choice[]>();
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{ query: string; rows: Choice[]; part: boolean }>();
  const [failed, setFailed] = useState("");
  const [turn, setTurn] = useState(0);
  const words = query.trim();
  const list = useRef<HTMLElement>(null), field = useRef<HTMLInputElement>(null);
  const keys = useRowKeys(list, "button.file-row"); // one Tab stop, and Home and End; `step` below also goes to the field and back
  useEscapeClears(() => field.current, query, () => setQuery(""));

  useEffect(() => {
    const workspace = mini.context?.workspace;
    let live = true;
    setHere(undefined); setFailed("");
    api.list(folder, false).then((reply) => {
      if (!live || workspace !== mini.context?.workspace) return;
      if (!Array.isArray(reply?.entries)) throw new Error("Files could not read this folder.");
      setHere(reply.entries.filter((e) => e.kind === "file" && !e.hidden && !e.blocked && e.path !== path)
        .map((e) => ({ path: e.path, name: e.name, size: e.size, mtime: e.mtime })));
    }).catch((e) => { if (live) { setHere([]); setFailed(explain(e)); } });
    return () => { live = false; };
  }, [folder, path, turn]);

  useEffect(() => {
    if (!words) return;
    let live = true;
    const workspace = mini.context?.workspace;
    const timer = setTimeout(() => {
      setFailed("");
      api.search(words, "").then((reply) => {
        if (!live || workspace !== mini.context?.workspace) return;
        if (!Array.isArray(reply?.results)) throw new Error("Files could not read these search results.");
        setFound({ query: words, part: reply.truncated === true, rows: reply.results.filter((r) => r.kind === "file" && r.path !== path).map((r) => ({ path: r.path, name: leaf(r.path), size: r.size })) });
      }).catch((e) => { if (live) { setFound({ query: words, rows: [], part: false }); setFailed(explain(e)); } });
    }, 250);
    return () => { live = false; clearTimeout(timer); };
  }, [words, path, turn]);

  const best = (rows: readonly Choice[]) => rows.map((row) => ({ row, like: nameLikeness(name, row.name) })).sort((a, b) => b.like - a.like || a.row.name.localeCompare(b.row.name, undefined, { numeric: true })).map((x) => x.row);
  const near = useMemo(() => {
    const parts = words.toLowerCase().split(/\s+/).filter(Boolean);
    return best((here ?? []).filter((row) => parts.every((part) => row.name.toLowerCase().includes(part))));
  }, [here, words, name]);
  const far = useMemo(() => words && found?.query === words ? best(found.rows.filter((row) => !near.some((n) => n.path === row.path))) : [], [found, words, near]);
  const searching = !!words && found?.query !== words;

  // The arrows move between the field and the rows, which are ordinary buttons.
  const step = (event: KeyboardEvent) => {
    if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    const rows = [...(list.current?.querySelectorAll<HTMLElement>("button.file-row") ?? [])], at = rows.indexOf(event.currentTarget as HTMLElement);
    if (event.key === "ArrowDown") { event.preventDefault(); rows[Math.min(rows.length - 1, at + 1)]?.focus(); }
    else if (event.key === "ArrowUp" && at >= 0) { event.preventDefault(); if (at) rows[at - 1]?.focus(); else field.current?.focus(); }
    else if (event.key === "Enter" && event.currentTarget === field.current && !searching && rows[0]) { event.preventDefault(); rows[0].click(); }
  };
  const row = (item: Choice, where: boolean) => <button key={item.path} type="button" class={`file-row${where ? " with-sub" : ""}`} title={item.path} onKeyDown={step} onClick={() => onPick(item.path)}>
    <span class={`ficon tone-${fileTone({ kind: "file", name: item.name })}`} aria-hidden="true"><Icon name={fileIcon({ kind: "file", name: item.name })} size={14} /></span>
    {where ? <span class="file-text"><span class="file-name">{item.name}</span><span class="file-sub">{parentPath(item.path) || "Workspace"}</span></span> : <span class="file-name">{item.name}</span>}
    {relativeTime(item.mtime) && <span class="row-meta cmp-when">{rowTime(item.mtime)}</span>}<span class="row-meta row-size">{formatBytes(item.size)}</span>
  </button>;
  const place = folder ? leaf(folder) : "Workspace";
  return <Dialog title={`Compare ${name} with…`} sub="Nothing is changed in either file." width={480} onClose={onClose} footer={<Button onClick={onClose}>Cancel</Button>}>
    <div class="cmp-pick">
      <label class="search-row"><Icon name="search" size={14} /><input ref={field} onKeyDown={step} value={query} onInput={(e) => setQuery(e.currentTarget.value)} placeholder="Search every folder…" aria-label="Search for the other file" /></label>
      <section ref={list} {...keys} class="picker-list" aria-label="Files to compare with">
        {near.length > 0 && <h3 class="cmp-group">In {place}</h3>}
        {near.slice(0, SHOWN).map((item) => row(item, false))}
        {far.length > 0 && <h3 class="cmp-group">In other folders</h3>}
        {far.slice(0, SHOWN).map((item) => row(item, true))}
        {here === undefined && <p class="muted" role="status">Reading {place}…</p>}
        {searching && !failed && <p class="muted" role="status">Searching…</p>}
        {!searching && !failed && here && !near.length && !far.length && <p class="muted" role="status">{words ? "No file matches." : `No other files in ${place}. Search to find one in another folder.`}</p>}
        {(near.length > SHOWN || far.length > SHOWN || (!searching && !!words && found?.part)) && <p class="muted">There may be more. Type more of the name to find one.</p>}
      </section>
      {failed && <div class="error-note" role="alert"><Icon name="warn" size={13} />{failed} <Button size="sm" onClick={() => { setFound(undefined); setTurn((n) => n + 1); }}>Retry</Button></div>}
    </div>
  </Dialog>;
}
