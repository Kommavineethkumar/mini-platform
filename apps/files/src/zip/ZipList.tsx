// Look inside a zip (Labs): what is inside, as a tree that keys walk and ticks pick from. Only the rows in view are drawn, so a zip of
// many thousand files scrolls like one of ten.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import type { JSX, RefObject } from "preact";
import { Icon, useMakesRoom } from "@mini/kit";
import { fileIcon, fileTone, formatBytes, relativeTime } from "../core";
import { windowOf } from "../tables/table";
import type { State } from "./here";
import type { Item } from "./paths";
import type { Row } from "./rows";

const coarse = () => typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
/** With more rows than this some that come up from under a folder are not on the page yet, so nothing slides. */
const FOLLOWED = 60;
const STATES: Record<State, string> = { same: "Already here", changed: "Changed", unsure: "Not compared", new: "New" };
export const stateWords = (state: State | undefined): string => state ? STATES[state] : "";

export function ZipList({ rows, items, states, ticked, cursor, label, boxRef, top, onCursor, onTick, onToggle, onOpen, onClear }: {
  rows: readonly Row[]; items: readonly Item[]; states?: readonly State[]; ticked: ReadonlySet<number>; cursor: string | undefined; label: string; boxRef: RefObject<HTMLDivElement>;
  /** Where the list was scrolled to, kept while a file is shown in its place. */
  top: { current: number };
  onCursor: (path: string) => void; onTick: (row: Row) => void; onToggle: (row: Row) => void; onOpen: (row: Row) => void; onClear: () => void;
}) {
  const [size] = useState(() => coarse() ? 44 : 30);
  const [view, setView] = useState({ top: top.current, height: 800 });
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    if (top.current) box.scrollTop = top.current;
    const look = () => { top.current = box.scrollTop; setView((v) => { const next = { top: Math.floor(box.scrollTop / (size * 4)) * size * 4, height: box.clientHeight || 800 }; return next.top === v.top && next.height === v.height ? v : next; }); };
    look();
    box.addEventListener("scroll", look, { passive: true });
    const ro = new ResizeObserver(look);
    ro.observe(box);
    return () => { box.removeEventListener("scroll", look); ro.disconnect(); };
  }, []);
  const [from, to] = windowOf(view.top, view.height, size, rows.length, 12);
  const at = rows.findIndex((row) => row.path === cursor), id = (path: string) => `zip-row-${rows.findIndex((row) => row.path === path)}`;
  const typed = useRef(false);
  // A key moved the cursor: its row comes into sight, drawn or not yet.
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!typed.current || !box || at < 0) return;
    typed.current = false;
    const y = at * size;
    if (y < box.scrollTop) box.scrollTop = y; else if (y + size > box.scrollTop + box.clientHeight) box.scrollTop = y + size - box.clientHeight;
  }, [at]);

  // The folder that was pressed: its files drop in under it, and the rows below slide down, or back up.
  const folder = useRef(""), was = useRef({ open: "", rows: rows.length });
  const open = rows.filter((row) => row.open).map((row) => row.path).join("\n");
  if (Math.max(rows.length, was.current.rows) <= FOLLOWED) was.current.open = open;
  was.current.rows = rows.length;
  useMakesRoom(boxRef, was.current.open || " ", ":scope > [data-under]");
  const toggle = (row: Row) => { folder.current = row.path; onToggle(row); };

  const pickable = (row: Row) => row.folder ? row.under.some((i) => !items[i]?.why) : !items[row.item ?? -1]?.why;
  const tickOf = (row: Row): "all" | "some" | "none" => {
    if (!row.folder) return ticked.has(row.item ?? -1) ? "all" : "none";
    if (!ticked.size) return "none";
    const can = row.under.filter((i) => !items[i]?.why), have = can.filter((i) => ticked.has(i)).length;
    return have === 0 ? "none" : have === can.length ? "all" : "some";
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    const row = rows[at], go = (index: number) => { const next = rows[Math.max(0, Math.min(rows.length - 1, index))]; if (next) { typed.current = true; onCursor(next.path); } };
    switch (event.key) {
      case "ArrowDown": go(at + 1); break;
      case "ArrowUp": go(at < 0 ? 0 : at - 1); break;
      case "PageDown": go(at + 10); break;
      case "PageUp": go(at - 10); break;
      case "Home": go(0); break;
      case "End": go(rows.length - 1); break;
      case "ArrowRight": if (row?.folder && !row.open) toggle(row); else if (row?.folder) go(at + 1); else return; break;
      case "ArrowLeft": {
        if (row?.folder && row.open) { toggle(row); break; }
        let up = row ? at - 1 : -1;
        while (up >= 0 && (rows[up]?.depth ?? 0) >= (row?.depth ?? 0)) up--;
        if (up < 0) return;
        go(up); break;
      }
      case "Enter": if (!row) return; if (row.folder) toggle(row); else onOpen(row); break;
      case " ": if (row && !event.repeat && pickable(row)) onTick(row); break;
      case "Escape": if (!ticked.size) return; onClear(); break;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
  };
  return <div ref={boxRef} class={`zip-list${rows.some((row) => row.folder) ? "" : " flat"}`} role="tree" aria-label={label} aria-multiselectable="true" tabIndex={0} aria-activedescendant={at >= from && at < to && cursor ? id(cursor) : undefined}
    onKeyDown={onKey} onFocus={() => { if (at < 0 && rows[0]) onCursor(rows[0].path); }}>
    <div style={{ height: from * size }} aria-hidden="true" />
    {rows.slice(from, to).map((row, i) => {
      const item = row.item === undefined ? undefined : items[row.item], tick = tickOf(row), can = pickable(row), state = row.item === undefined ? undefined : states?.[row.item];
      const kind = row.folder ? "dir" : "file", why = item?.why, date = item?.entry.mtime;
      const press: JSX.MouseEventHandler<HTMLDivElement> = (e) => {
        onCursor(row.path);
        if (can && e.target instanceof Element && e.target.closest("[data-tick]")) onTick(row); else if (row.folder) toggle(row); else onOpen(row);
      };
      // biome-ignore lint/a11y/useFocusableInteractive lint/a11y/useKeyWithClickEvents: the tree has the focus and the keys, and points at the row.
      return <div key={row.path} id={`zip-row-${from + i}`} role="treeitem" data-under={folder.current && row.path.startsWith(`${folder.current}/`) ? "" : undefined} aria-level={row.depth + 1} aria-posinset={row.at} aria-setsize={row.of} aria-expanded={row.open} aria-checked={can ? tick === "some" ? "mixed" : tick === "all" : undefined}
        class={`zip-row${row.path === cursor ? " at-cursor" : ""}${tick === "all" ? " ticked" : ""}${why ? " closed" : ""}${state === "same" ? " same" : ""}`} style={{ height: size, "--depth": Math.min(row.depth, 12) } as JSX.CSSProperties} onClick={press} title={why ?? (row.sub ? `${row.sub}/${row.name}` : row.name)}>
        <span class="zip-tick" data-tick={can ? "" : undefined} data-on={tick === "none" ? undefined : tick} aria-hidden="true">{can && <i>{tick === "all" ? <Icon name="check" size={11} /> : tick === "some" ? <Icon name="minus" size={11} /> : null}</i>}</span>
        <span class="zip-step" aria-hidden="true">{row.folder && <span class="tree-arrow" data-open={row.open ? "" : undefined}><Icon name="right" size={12} /></span>}</span>
        <span class={`ficon tone-${why ? "blocked" : fileTone({ kind, name: row.name })}`} aria-hidden="true"><Icon name={why ? "lock" : fileIcon({ kind, name: row.name })} size={14} /></span>
        <span class="zip-name">{row.name}{row.sub && <span class="zip-sub">{row.sub}</span>}</span>
        {item?.program && <span class="zip-mark">Program</span>}
        {why ? <span class="zip-mark">{item.entry.locked ? "Needs a password" : "Stays closed"}</span> : state && <span class={`zip-state ${state}`}>{stateWords(state)}</span>}
        <span class="zip-size">{row.folder ? `${row.under.length.toLocaleString("en-US")} ${row.under.length === 1 ? "file" : "files"}` : formatBytes(row.size)}</span>
        <span class="zip-date" title={date ? new Date(date).toLocaleString() : undefined}>{date ? relativeTime(date) : ""}</span>
      </div>;
    })}
    <div style={{ height: (rows.length - to) * size }} aria-hidden="true" />
  </div>;
}
