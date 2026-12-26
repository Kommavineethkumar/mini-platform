// One of the two folders as it is drawn: where it is, what is in it, and what that comes to.
import { EmptyPanel, Icon, IconButton, Spinner } from "@mini/kit";
import { useRowHeight, useRowWindow } from "@mini/kit/src/json/rowWindow";
import type { ComponentChildren, JSX } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { fileIcon, fileTone, folderSummary, formatBytes, orderWords, rowTime, SORT_CHOICES, type FileEntry } from "../core";
import { useRowMenu } from "../handoff/useRowMenu";
import { MoreMenu, type MoreRow } from "../MoreMenu";
import { PickBox } from "../pick/usePicking";
import { leafName, type PickRow } from "../pick/usePicks";
import { useToName } from "../toName";
import type { Side } from "./model";
import type { PaneData } from "./usePane";

export interface PaneHost {
  pane: PaneData;
  active: boolean;
  /** Where something dragged would land in this pane now: a folder's path. */
  over: string | undefined;
  open(entry: FileEntry): void;
  /** Keys of the whole view that the list hears first. True when it was one. */
  keyed(e: KeyboardEvent): boolean;
  focus(side: Side): void;
  /** This is the side in use now. */
  activate(side: Side): void;
  rowMenu(entry: FileEntry): MoreRow[][];
  more: MoreRow[][];
  drag(entry: FileEntry): JSX.HTMLAttributes<HTMLDivElement>;
  listRef(el: HTMLDivElement | null): void;
}

export const placeName = (path: string) => (path ? leafName(path) : "Workspace");
const nameId = (side: Side, index: number) => `two-${side}-${index}`;

/** The folder's place, from the workspace on. A deep one keeps its two last parts, and the ones left out are one step up. */
function Crumbs({ pane, over }: { pane: PaneData; over: string | undefined }) {
  const parts = pane.path.split("/").filter(Boolean), at = (n: number) => parts.slice(0, n).join("/");
  const steps = [{ to: "", name: "Workspace" }, ...parts.map((name, i) => ({ to: at(i + 1), name }))];
  const hidden = steps.length > 4 ? steps[steps.length - 3] : undefined;
  const shown = hidden ? [steps[0], { to: hidden.to, name: "…" }, ...steps.slice(-2)] : steps;
  return <nav class="two-crumbs" aria-label={`Where the ${pane.side} folder is`}>
    {shown.map((step, i) => step && <span key={step.to} class="crumb">
      {i > 0 && <span aria-hidden="true">/</span>}
      <button type="button" data-two-drop={step.to} data-two-over={over === step.to ? "" : undefined} aria-current={i === shown.length - 1 ? "location" : undefined}
        aria-label={step.name === "…" ? `Go to ${leafName(step.to)}` : undefined} title={step.to || "Workspace"} onClick={() => pane.go(step.to)}>{step.name}</button>
    </span>)}
  </nav>;
}

export function Pane({ pane, active, over, open, keyed, focus, activate, rowMenu, more, drag, listRef }: PaneHost) {
  const { side, rows, picks, cursor } = pane;
  const box = useRef<HTMLDivElement | null>(null), probe = useRef<HTMLDivElement>(null);
  const rowH = useRowHeight(probe, 32), view = useRowWindow(box, rows.length, rowH), toName = useToName();
  const at = rows.findIndex((row) => row.path === cursor);
  // The row the keys are on stays in sight, also when the folder is read again or another one opens.
  useEffect(() => { if (at >= 0) view.reveal(at); }, [at, rows]);
  const menu = useRowMenu({ workspace: undefined, shown: rows, rows: rowMenu, point: (path) => pane.setCursor(path) });
  const asRow = (row: FileEntry): PickRow => row;

  const move = (to: number, e: KeyboardEvent) => {
    const row = rows[Math.max(0, Math.min(rows.length - 1, to))];
    if (!row) return;
    e.preventDefault();
    if (e.shiftKey) picks.range(row.path, cursor); else picks.startAt(row.path);
    pane.setCursor(row.path);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.isComposing || e.defaultPrevented) return;
    if (menu.onKey(e, cursor) || keyed(e)) return;
    const mod = e.metaKey || e.ctrlKey, row = rows[at];
    if (mod && !e.shiftKey && e.key.toLowerCase() === "a") { e.preventDefault(); picks.all(); return; }
    if (e.key === " " && !e.metaKey && !e.altKey) {
      const letters = toName(e, rows.map((r) => leafName(r.path)), at);
      if (letters === null) { e.preventDefault(); if (row && !e.repeat) { if (e.shiftKey) picks.range(row.path, cursor); else picks.toggle(asRow(row)); } return; }
    }
    if ((e.key === "ArrowUp" && (e.altKey || e.metaKey)) || (e.key === "Backspace" && !mod)) { e.preventDefault(); pane.up(); return; }
    if (mod || e.altKey) return;
    if (e.key === "Escape" && picks.picked.length) { e.preventDefault(); picks.clear(); return; }
    if (e.key === "Enter") { e.preventDefault(); if (row) open(row); return; }
    const step = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: rows.length - 1, PageDown: at + view.page, PageUp: at - view.page }[e.key];
    if (step !== undefined) { move(step, e); return; }
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); focus(e.key === "ArrowLeft" ? "left" : "right"); return; }
    const named = toName(e, rows.map((r) => leafName(r.path)), at);
    if (named !== null) { e.preventDefault(); const to = rows[named]; if (to) pane.setCursor(to.path); }
  };
  const press = (e: MouseEvent, row: FileEntry) => {
    pane.setCursor(row.path);
    box.current?.focus({ preventScroll: true });
    if (row.blocked) { picks.toggle(asRow(row)); return; }
    if (e.shiftKey) { picks.range(row.path, cursor); return; }
    if (e.metaKey || e.ctrlKey || (e.target instanceof Element && e.target.closest("[data-pick-box]"))) { picks.toggle(asRow(row)); return; }
    if (row.kind === "dir") { pane.go(row.path); return; }
    // A press on a file picks it and nothing else; twice opens it.
    picks.clear(); picks.toggle(asRow(row));
  };

  const name = placeName(pane.path), picked = picks.picked.length;
  let list: ComponentChildren;
  if (pane.failed) list = <EmptyPanel fill size="compact" kind="error" title={`${name} can't be shown`} body={pane.failed} action={{ label: "Try again", onClick: pane.read }} secondary={pane.path ? { label: "Go up", onClick: pane.up } : undefined} />;
  else if (pane.loading) list = <div class="loading"><Spinner /></div>;
  else if (!rows.length) list = <EmptyPanel fill size="compact" icon="folder" title="Nothing in here" body="Drag files here, or copy them from the other side." />;

  return <section class={`two-pane${active ? " active" : ""}`} aria-label={`${side === "left" ? "Left" : "Right"} folder: ${name}`} data-side={side} data-two-list={pane.path} data-two-over={over === pane.path ? "" : undefined}
    onPointerDown={() => { if (!active) activate(side); }} onFocusCapture={() => { if (!active) activate(side); }}>
    <header class="two-place">
      <span class="two-tile" aria-hidden="true"><Icon name="folder" size={16} /></span>
      <div class="two-where"><strong title={pane.path || "Workspace"}>{name}</strong><Crumbs pane={pane} over={over === pane.path ? undefined : over} /></div>
      <IconButton icon="up" label="Go to parent folder" disabled={!pane.path} onClick={() => { pane.up(); box.current?.focus({ preventScroll: true }); }} />
      <MoreMenu label={`More for ${name}`} menuLabel={`${name} actions`} groups={[
        SORT_CHOICES.map((by) => ({ key: `sort:${by}`, label: `Sort by ${by}`, selected: pane.order.by === by, ...(pane.order.by === by ? { sub: orderWords(pane.order) } : {}), onSelect: () => pane.sort({ by, back: pane.order.by === by && !pane.order.back }) })),
        ...more,
      ]} />
    </header>
    <div ref={(el) => { box.current = el; listRef(el); }} class={`two-list mini-scroll-fade${picked ? " picking" : ""}`} role="listbox" aria-multiselectable="true" aria-label={`Files in ${name}`} tabIndex={0}
      aria-activedescendant={at >= 0 ? nameId(side, at) : undefined} onKeyDown={onKey} onContextMenu={menu.onMenu}>
      <div ref={probe} class="two-probe" aria-hidden="true" />
      {list ?? <div class="two-rows" style={{ height: `${view.height}px` }}>
        {rows.slice(view.from, view.to).map((row, i) => {
          const index = view.from + i, blocked = !!row.blocked, on = picks.has(row.path), name = leafName(row.path);
          // biome-ignore lint/a11y/useKeyWithClickEvents: the list has the keyboard, and moves between its rows
          return <div key={row.path} id={nameId(side, index)} role="option" tabIndex={-1} aria-selected={on} aria-posinset={index + 1} aria-setsize={rows.length} aria-disabled={blocked || undefined} title={blocked ? row.blockReason : name}
            data-flip-key={row.path} data-two-drop={row.kind === "dir" && !blocked ? row.path : undefined} data-two-over={over === row.path ? "" : undefined}
            class={`file-row${blocked ? " blocked" : " pickable"}${on ? " picked" : ""}${index === at ? " at-cursor" : ""}`} style={{ top: `${view.top(index)}px` }}
            {...(blocked ? {} : drag(row))} onClick={(e) => press(e, row)} onDblClick={(e) => { if (row.kind !== "dir" && !blocked && !(e.target instanceof Element && e.target.closest("[data-pick-box]"))) open(row); }}>
            {!blocked && <PickBox picked={on} />}
            <span class={`ficon tone-${blocked ? "blocked" : fileTone({ kind: row.kind, name })}`} aria-hidden="true"><Icon name={blocked ? "lock" : fileIcon({ kind: row.kind, name })} size={14} /></span>
            <span class="file-name">{name}</span>
            <span class="row-meta two-date">{rowTime(row.mtime)}</span>
            <span class="row-meta row-size">{row.kind === "dir" ? "" : formatBytes(row.size)}</span>
          </div>;
        })}
      </div>}
    </div>
    <p class="two-sum">{rows.length ? folderSummary(rows) : "Empty"}{picks.note && <span> {picks.note}</span>}</p>
    {menu.layer}
  </section>;
}
