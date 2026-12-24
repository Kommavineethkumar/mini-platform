// Folder layouts (Labs): how names with blanks are drawn, the tree with its ticks, and the small picture of a layout's tree.
import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { Checkbox, Icon } from "@mini/kit";
import { fileIcon } from "../core";
import type { Part } from "./blanks";
import { countOf, type Layout, type LayoutFolder, type Row } from "./model";

/** A name, each blank in it as a small label; with `value`, as the words filled in so far. */
export function Name({ parts, called, value }: { parts: readonly Part[]; called: (blank: string) => string; value?: (blank: string) => string }) {
  return <span class="lay-name" dir="auto">{parts.map((part, i) => {
    if (typeof part === "string") return part;
    const filled = value?.(part.blank);
    return filled ? <b key={i}>{filled}</b> : <i key={i} class="lay-blank">{called(part.blank)}</i>;
  })}</span>;
}

/** Up and Down go from tick to tick, as in a list; Tab still visits each. */
export const stepTicks = (e: KeyboardEvent) => {
  if ((e.key !== "ArrowDown" && e.key !== "ArrowUp") || e.altKey || e.ctrlKey || e.metaKey || !(e.target instanceof HTMLInputElement) || e.target.type !== "checkbox") return;
  const ticks = [...(e.currentTarget as HTMLElement).querySelectorAll<HTMLInputElement>('input[type="checkbox"]:not(:disabled)')];
  const next = ticks[ticks.indexOf(e.target) + (e.key === "ArrowDown" ? 1 : -1)];
  e.preventDefault();
  next?.focus();
};

export function TreeRow({ depth, kind, file, on, onToggle, label, children, note, tone, tick = true, fold }: {
  depth: number; kind: "dir" | "file"; /** The name that says which kind of file. */ file: string; on: boolean; onToggle?: (on: boolean) => void;
  /** Said for the tick, where the row's own name is not enough. */ label?: string;
  children: ComponentChildren; note?: ComponentChildren; tone?: "warn" | "here"; tick?: boolean; fold?: { open: boolean; name: string; toggle: () => void };
}) {
  const body = <span class="lay-item"><Icon name={fileIcon({ kind, name: file })} size={14} />{children}</span>;
  return <div class="lay-row" data-tone={tone} data-off={on ? undefined : ""} style={{ "--depth": depth }}>
    {fold ? <button type="button" class="lay-fold" aria-expanded={fold.open} aria-label={`${fold.open ? "Close" : "Open"} ${fold.name}`} onClick={fold.toggle}><Icon name="right" size={12} /></button> : <span class="lay-fold" aria-hidden="true" />}
    {tick ? <Checkbox checked={on} onChange={onToggle} disabled={!onToggle} label={<>{label && <span class="sr-only">{label}</span>}{body}</>} /> : <span class="lay-still">{tone === "here" ? <Icon name="check" size={12} /> : null}{body}</span>}
    {note && <span class="lay-note">{note}</span>}
  </div>;
}

/** What a new one will hold, in the order it is made. */
export function PlanTree({ rows, said, called, value, onToggle, inside }: { rows: readonly Row[]; /** What is wrong with a row, short where its field says why. */ said: (row: Row) => string; called: (blank: string) => string; value: (blank: string) => string; onToggle: (row: Row, on: boolean) => void; /** What is filled in inside a file, in words. */ inside: (row: Row) => string }) {
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const hidden = (key: string) => { for (let at = key.lastIndexOf("/"); at > 0; at = key.lastIndexOf("/", at - 1)) if (closed.has(key.slice(0, at))) return true; return false; };
  const holds = new Set(rows.map((row) => row.key.slice(0, row.key.lastIndexOf("/"))));
  // biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys only move between the ticks in it
  return <div class="lay-tree" onKeyDown={stepTicks}>{rows.filter((row) => !hidden(row.key)).map((row) => {
    const here = row.state === "here", shut = row.state === "clash" || row.state === "under";
    return <TreeRow key={row.key} depth={row.depth} kind={row.kind} file={row.name} on={!row.off && !shut} tick={!here && !shut} tone={row.problem || row.state === "clash" ? "warn" : here ? "here" : undefined} onToggle={(on) => onToggle(row, on)}
      fold={holds.has(row.key) ? { open: !closed.has(row.key), name: row.name || "this folder", toggle: () => setClosed((was) => { const next = new Set(was); if (!next.delete(row.key)) next.add(row.key); return next; }) } : undefined}
      note={row.off ? undefined : row.problem ? said(row) : here ? "Already here, left alone" : row.state === "clash" ? `A ${row.kind === "dir" ? "file" : "folder"} has this name, so it is left out` : row.state === "under" ? "Left out" : inside(row) || undefined}>
      <Name parts={row.parts} called={called} value={value} />
    </TreeRow>;
  })}</div>;
}

const LINES = 7;
/** A layout's first folders and files, small. The words beside it say the same, so it is left out for a screen reader. */
export function TreePicture({ layout }: { layout: Layout }) {
  const called = (id: string) => layout.blanks.find((b) => b.id === id)?.name ?? "";
  const lines: { parts: Part[]; kind: "dir" | "file"; depth: number }[] = [{ parts: layout.root.name, kind: "dir", depth: 0 }];
  // The top level first: it is what tells one layout from another. What is inside the first folders shows where there is room.
  const top = layout.root.folders.length + layout.root.files.length;
  let room = LINES - 1 - top;
  const kids = (at: LayoutFolder, depth: number) => {
    for (const kid of at.folders) {
      lines.push({ parts: kid.name, kind: "dir", depth });
      for (const file of kid.files) if (depth === 1 && room-- > 0) lines.push({ parts: file.name, kind: "file", depth: 2 });
    }
    for (const file of at.files) lines.push({ parts: file.name, kind: "file", depth });
  };
  kids(layout.root, 1);
  return <span class="lay-picture" aria-hidden="true" data-more={lines.length > LINES || undefined}>
    {lines.slice(0, LINES).map((line, i) => <span key={i} class="lay-line" style={{ "--depth": line.depth }}><Icon name={line.kind === "dir" ? "folder" : "doc"} size={11} /><Name parts={line.parts} called={called} /></span>)}
  </span>;
}

export const blankNames = (names: readonly string[]): string => names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
/** "6 folders, 3 files. Asks for Client and Year." */
export const aboutLayout = (layout: Layout): string => {
  const { folders, files } = countOf(layout.root), said = [...(folders || !files ? [`${folders} ${folders === 1 ? "folder" : "folders"}`] : []), ...(files ? [`${files} ${files === 1 ? "file" : "files"}`] : [])].join(", ");
  return said + (layout.blanks.length ? `. Asks for ${blankNames(layout.blanks.map((b) => b.name))}` : "");
};
