// "Outline of a long note" (labs): the list itself, as a quiet column beside the text or as a menu from one toolbar button
// where there is no room for a column. useOutline.ts says which, and where the person is.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { IconButton, MenuItem, Popover } from "@mini/kit";
import { doneWords } from "./headings";
import type { Outline } from "./useOutline";
import "./outline.css";

const MENU_WIDTH = 280;

export function OutlineColumn({ outline: { shown, headings, current, go } }: { outline: Outline }) {
  const list = useRef<HTMLElement>(null);
  // The marked row stays in view as the person moves through the note; only this list scrolls for it.
  useLayoutEffect(() => {
    const el = list.current, row = el?.querySelector<HTMLElement>('[aria-current="location"]');
    if (!el || !row) return;
    const above = row.offsetTop - el.scrollTop, below = above + row.offsetHeight - el.clientHeight;
    if (above < 0) el.scrollTop += above - row.offsetHeight;
    else if (below > 0) el.scrollTop += below + row.offsetHeight;
  }, [current, headings]);
  if (shown !== "column") return null;
  // One stop for Tab: the row the person is under. The arrows go on from there.
  const stop = Math.max(0, Math.min(current, headings.length - 1));
  const onKey = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey || !["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    const rows = [...(list.current?.querySelectorAll<HTMLElement>("button") ?? [])];
    const at = rows.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    e.preventDefault();
    const to = e.key === "Home" ? 0 : e.key === "End" ? rows.length - 1 : at + (e.key === "ArrowDown" ? 1 : -1);
    rows[to]?.focus();
  };
  return (
    <nav ref={list} class="note-outline" aria-label="Outline" onKeyDown={onKey}>
      <div class="outline-cap" aria-hidden="true">Outline</div>
      <ul>
        {headings.map((h, i) => (
          <li key={`${i}:${h.title}`}>
            <button type="button" class="outline-row" style={{ "--depth": h.depth }} title={h.title} tabIndex={i === stop ? 0 : -1} aria-current={i === current ? "location" : undefined} onClick={() => go(i)}>
              <span class="outline-title" dir="auto">{h.title}</span>
              {h.total > 0 && <span class="outline-count" data-done={h.done === h.total ? "" : undefined}><span aria-hidden="true">{h.done}/{h.total}</span><span class="sr-only">{doneWords(h)}</span></span>}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export function OutlineButton({ outline: { shown, headings, current, go } }: { outline: Outline }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  if (shown !== "button") return null;
  return (
    <>
      <IconButton icon="list" label="Outline" haspopup="menu" expanded={!!at} onClick={(e) => {
        const b = (e.currentTarget as HTMLElement).getBoundingClientRect();
        setAt(at ? null : { x: Math.max(8, b.right - MENU_WIDTH), y: b.bottom + 4 });
      }} />
      {at && (
        <Popover x={at.x} y={at.y} width={MENU_WIDTH} label="Outline" onClose={() => setAt(null)}>
          {headings.map((h, i) => (
            // The menu gives the keyboard back to its button as it closes; the note takes it after that.
            <MenuItem key={`${i}:${h.title}`} indent={h.depth * 12} selected={i === current} check={i === current} shortcut={h.total ? `${h.done}/${h.total}` : undefined} onClick={() => { setAt(null); setTimeout(() => go(i), 0); }}>{h.title}</MenuItem>
          ))}
        </Popover>
      )}
    </>
  );
}
