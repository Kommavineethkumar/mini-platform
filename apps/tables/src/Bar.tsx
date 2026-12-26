// The bar over a table: which file, Find, Save when there is something to save, and More. Sheets of a workbook have a row of their
// own under it. Budgets are docs/dev/SIMPLE_FIRST.md's: about six controls, five tabs, ten menu rows.
import { BusyButton, formatShortcut, Icon, IconButton, MenuItem, MenuSep, Popover, RollingNumber, Tabs } from "@mini/kit";
import { MAKE_APP_LABEL } from "@mini/sdk";
import type { RefObject } from "preact";
import { useRef, useState } from "preact/hooks";
import type { OnBoard } from "@mini/sdk/onBoards";
import type { Bringing } from "./Bring";
import type { Desk, OpenFile } from "./desk";
import { useArrived } from "./motion";
import { boardPath, LayOutRow, OnBoardRows, onBoardRows } from "./onBoards";
import { folderOf } from "./policy";
import { ViewSwitch } from "./views/Switch";
import { count } from "./words";

type At = { x: number; y: number };
const under = (el: HTMLElement): At => { const r = el.getBoundingClientRect(); return { x: r.left, y: r.bottom + 4 }; };
const atEnd = (el: HTMLElement, width: number): At => { const r = el.getBoundingClientRect(); return { x: Math.max(8, r.right - width), y: r.bottom + 4 }; };

export interface BarProps {
  desk: Desk; file: OpenFile; unsaved: number; canSave: boolean;
  /** The boards in Canvas this file is on (onBoards.tsx); null where that is not offered. */
  onBoards: readonly OnBoard[] | null;
  words: string; onWords: (words: string) => void; finding: boolean; onFinding: (on: boolean) => void; findRef: RefObject<HTMLInputElement>;
  onLeaveFind: () => void; onSave: () => void; onCopy: () => void; onHome: () => void; onNew: () => void; onTidy: () => void; onClose: (f: OpenFile) => void; onUndo: () => void; onRedo: () => void; onBring: (what: Bringing) => void;
  /** The table or its summary as a file, on the clipboard or on paper (out/Out.tsx). */
  onOut: () => void;
  /** The team workspace or project a copy can go to, and the way there. Left out in a personal one. */
  shareWith?: string; onShare: () => void;
  /** The table is about to be seen as a saved view has it. */
  onPut: () => void;
  /** Hands the table to Builder. Left out while that is not offered. */
  onMakeApp?: () => void;
}

export function Bar(p: BarProps) {
  const { desk, file } = p, ready = file.status === "ready", saving = useRef<HTMLSpanElement>(null);
  useArrived(saving, ready && p.unsaved > 0);
  return (
    <div class="tbar" role="toolbar" aria-label={`Table ${file.name}`}>
      <FileButton {...p} />
      <span class="grow" />
      {ready && (desk.view(file)?.shown.columns.length ?? 0) > 0 && <ViewSwitch kind={desk.view(file)?.look.kind ?? ""} onKind={(kind) => desk.setLook(kind)} desk={desk} file={file} onPut={p.onPut} />}
      {ready && <>
        <div class="find" data-open={p.finding || p.words ? "" : undefined}>
          <Icon name="search" size={14} />
          <input ref={p.findRef} class="inp" type="text" value={p.words} placeholder="Find" aria-label="Find in this table" autoComplete="off" spellcheck={false}
            onInput={(e) => p.onWords(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.isComposing) return;
              if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (p.words) p.onWords(""); else p.onFinding(false); if (!p.words) p.onLeaveFind(); }
              else if (e.key === "Enter" || e.key === "ArrowDown") { e.preventDefault(); p.onLeaveFind(); }
            }} />
          {p.words && <button type="button" class="find-x" aria-label="Clear the words" title="Clear the words" onClick={() => { p.onWords(""); p.findRef.current?.focus(); }}><Icon name="x" size={12} /></button>}
        </div>
        <span class="find-open"><IconButton icon="search" label="Find" shortcut="Mod+F" pressed={p.finding || !!p.words} onClick={() => p.onFinding(!(p.finding || p.words))} /></span>
      </>}
      {ready && p.unsaved > 0 && <span ref={saving} class="save">
        <span class="save-n num" id="save-n">{file.made ? "Not saved" : <><RollingNumber value={p.unsaved.toLocaleString("en-US")} /> {p.unsaved === 1 ? "change" : "changes"}</>}</span>
        <BusyButton kind="primary" size="sm" busy={file.saving} busyLabel="Saving…" disabled={!p.canSave} title={`Save (${formatShortcut("Mod+S")})`} describedBy="save-n" onClick={p.onSave}>Save</BusyButton>
      </span>}
      <MoreMenu {...p} desk={desk} />
    </div>
  );
}

const placeOf = (f: OpenFile): string => (f.made ? "Not saved yet" : folderOf(f.path) || (f.path ? "Workspace folder" : "This computer"));

function FileButton({ desk, file, onBoards, onHome, onNew, unsaved }: BarProps) {
  const [at, setAt] = useState<At>();
  const others = desk.files.filter((f) => f !== file), close = () => setAt(undefined);
  const pick = (go: () => void) => () => { close(); go(); };
  return <>
    <button type="button" class="file" aria-haspopup="menu" aria-expanded={!!at} aria-label={`${file.name}${unsaved ? ", not saved" : ""}. Switch file`} title={file.path || file.name} onClick={(e) => setAt(at ? undefined : under(e.currentTarget))}>
      <span class="file-name">{file.name}</span>
      {unsaved > 0 && <span class="file-dot" aria-hidden="true" />}
      <Icon name="down" size={12} />
    </button>
    {at && <Popover x={at.x} y={at.y} width={320} label="Files" onClose={close}>
      <MenuItem icon="grid" check sub={placeOf(file)} onClick={close}>{file.name}</MenuItem>
      <OnBoardRows on={onBoards} close={close} />
      {others.slice(0, 7 - onBoardRows(onBoards)).map((f) => <MenuItem key={f.id} icon="grid" sub={desk.unsaved(f) ? "Not saved" : placeOf(f)} onClick={pick(() => { desk.show(f); void desk.look(f); })}>{f.name}</MenuItem>)}
      <MenuSep />
      <MenuItem icon="plus" onClick={pick(onNew)}>New table</MenuItem>
      <MenuItem icon="folder" shortcut={formatShortcut("Mod+O")} onClick={pick(onHome)}>Open another file</MenuItem>
    </Popover>}
  </>;
}

const MORE_W = 272;
function MoreMenu({ desk, file, onBoards, unsaved, onTidy, onCopy, onClose, onHome, onUndo, onRedo, onMakeApp, onBring, onOut, shareWith, onShare }: BarProps) {
  const [at, setAt] = useState<At>();
  const close = () => setAt(undefined), rows = (desk.view(file)?.shown.rows ?? 0) > 0, ready = file.status === "ready";
  const pick = (go: () => void) => () => { close(); go(); };
  const back = ready && file.edits.canUndo, again = ready && file.edits.canRedo;
  // Ten rows at most. What there is another way to goes first: "Open another file" is in the file's own menu, Redo has its keys, and
  // taking everything back is Undo again and again.
  const whole = unsaved > 0 && !file.made, types = ready && desk.canType(file);
  const others = [back, types && (desk.view(file)?.shown.rows ?? 0) > 1, types && rows, ready && rows, ready && rows, ready && !file.made, ready && rows && !!shareWith, !!onBoards && !!boardPath(file), !!onMakeApp, true].filter(Boolean).length;
  const room = 10 - others, redo = again && room > 0, all = whole && room > (redo ? 1 : 0), home = !(ready && rows && shareWith) && room > (redo ? 1 : 0) + (all ? 1 : 0);
  return <>
    <IconButton icon="more" label="More" haspopup="menu" expanded={!!at} onClick={(e) => setAt(at ? undefined : atEnd(e.currentTarget as HTMLElement, MORE_W))} />
    {at && <Popover x={at.x} y={at.y} width={MORE_W} label="More" onClose={close}>
      {back && <MenuItem icon="undo" shortcut={formatShortcut("Mod+Z")} onClick={pick(onUndo)}>Undo</MenuItem>}
      {redo && <MenuItem icon="redo" shortcut={formatShortcut("Mod+Shift+Z")} onClick={pick(onRedo)}>Redo</MenuItem>}
      {all && <MenuItem icon="history" onClick={pick(() => desk.leaveChanges())}>{unsaved === 1 ? "Take back the change" : `Take back all ${count(unsaved, "change")}`}</MenuItem>}
      {(back || redo || all) && <MenuSep />}
      {ready && desk.canType(file) && (desk.view(file)?.shown.rows ?? 0) > 1 && <MenuItem icon="wand" onClick={pick(onTidy)}>Tidy up…</MenuItem>}
      {ready && rows && desk.canType(file) && <MenuItem icon="columns" onClick={pick(() => onBring("add"))}>Add columns from another table…</MenuItem>}
      {ready && rows && <MenuItem icon="beside" onClick={pick(() => onBring("compare"))}>Compare with another table…</MenuItem>}
      {ready && rows && <MenuSep />}
      {ready && rows && <MenuItem icon="download" onClick={pick(onOut)}>Export or print…</MenuItem>}
      {ready && !file.made && <MenuItem icon="copy" onClick={pick(onCopy)}>Save a copy…</MenuItem>}
      {ready && rows && shareWith && <MenuItem icon="share" onClick={pick(onShare)}>Share with {shareWith}…</MenuItem>}
      <LayOutRow on={onBoards} path={boardPath(file)} unsaved={unsaved > 0} close={close} />
      {onMakeApp && <MenuItem icon="puzzle" onClick={pick(onMakeApp)}>{MAKE_APP_LABEL}</MenuItem>}
      {home && <MenuItem icon="folder" shortcut={formatShortcut("Mod+O")} onClick={pick(onHome)}>Open another file</MenuItem>}
      <MenuItem icon="x" onClick={pick(() => onClose(file))}>{file.made ? "Close table" : "Close file"}</MenuItem>
    </Popover>}
  </>;
}

/** What a sheet's tab says. */
export const sheetName = (sheets: readonly { readonly name: string }[], i: number): string => sheets[i]?.name || `Sheet ${i + 1}`;
/** Tabs that are always in sight; the rest wait under More, and the one in front is always one of these. */
const TABS = 5;
export function SheetTabs({ file, onSheet }: { file: OpenFile; onSheet: (i: number) => void }) {
  const [at, setAt] = useState<At>();
  const more = useRef<HTMLSpanElement>(null);
  const sheets = file.table?.sheets ?? [];
  if (sheets.length < 2) return null;
  const every = sheets.map((_, i) => i), first = every.slice(0, TABS);
  const shown = first.includes(file.sheet) ? first : [...first.slice(0, TABS - 1), file.sheet];
  const rest = every.filter((i) => !shown.includes(i));
  const name = (i: number) => sheetName(sheets, i);
  return (
    <div class="sheets">
      <Tabs key={shown.join()} label="Sheets" value={String(file.sheet)} onChange={(v) => onSheet(Number(v))} items={shown.map((i) => ({ value: String(i), label: <span class="sheet-name" title={name(i)}>{name(i)}</span> }))} />
      {rest.length > 0 && <span ref={more}>
        <button type="button" class="sheets-more" aria-haspopup="menu" aria-expanded={!!at} onClick={(e) => setAt(at ? undefined : under(e.currentTarget))}>{rest.length} more<Icon name="down" size={12} /></button>
      </span>}
      {at && <Popover x={at.x} y={at.y} width={230} label="More sheets" onClose={() => setAt(undefined)}>
        {rest.map((i) => <MenuItem key={i} onClick={() => { setAt(undefined); onSheet(i); }}>{name(i)}</MenuItem>)}
      </Popover>}
    </div>
  );
}
