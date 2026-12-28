// The saved views in the menu of the view button: the list, what can be done with the one that is on, and a page of its own for each
// ("More for Open orders") that takes the place of the menu's rows. Also the box that asks for a name. What a press does is shelf.ts's.
import { Button, Checkbox, Dialog, Field, Icon, MenuItem, MenuSep, useScrollEdges } from "@mini/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Desk, OpenFile, SheetView } from "../desk";
import { cleanName, freeName, holds, holdsAll, LONGEST_NAME, MOST_VIEWS, nameProblem, pack, type SavedView, sheetOf, suggestName } from "./saved";

/** What a view is called and drawn with; the table for one that is not here any more. */
export type KindOf = (id: string) => { name: string; icon: string };
/** The box that asks for a name: for a new view, or for one that is there. */
export type Naming = { is: "new" } | { is: "rename"; id: string };

/** Whether its views are there the next time: a file of this computer has no place to know it by. */
const stays = (f: OpenFile): boolean => !!f.path || !!f.made;

interface ListProps {
  desk: Desk; file: OpenFile; view: SheetView; kindOf: KindOf;
  /** The row the keyboard comes back to from its page. */
  back?: string;
  onOpen: (id: string) => void; onPlain: () => void; onUpdate: () => void; onNew: () => void; onMore: (id: string) => void;
}
export function SavedList({ desk, file, view, kindOf, back, onOpen, onPlain, onUpdate, onNew, onMore }: ListProps) {
  const { saved } = desk, list = saved.of(file), on = saved.on(file, view), moved = !!on && saved.moved(view, on), sheets = file.table?.sheets ?? [];
  const box = useRef<HTMLDivElement>(null);
  useScrollEdges(box);
  // The one that is on is in sight when the menu opens, also when it is the twentieth.
  useLayoutEffect(() => {
    const row = box.current?.querySelector<HTMLElement>(back ? `[data-view="${back}"]` : '[aria-checked="true"]');
    if (row && box.current) box.current.scrollTop = Math.max(0, row.offsetTop - box.current.offsetTop - row.offsetHeight * 2);
    if (back) row?.focus({ preventScroll: true });
  }, []);
  // Those of the sheet in front come first: the others are a way to another sheet too.
  const rows = [...list.views].sort((a, b) => Number(sheetOf(a, sheets) !== file.sheet) - Number(sheetOf(b, sheets) !== file.sheet)), full = list.views.length >= MOST_VIEWS;
  return <>
    <div class="sv-head" id="sv-head"><span>Saved views</span>{list.views.length > 8 && <span class="sv-n">{list.views.length}</span>}</div>
    {rows.length > 0 ? (
      // biome-ignore lint/a11y/useSemanticElements: a group of menu rows, which no element of HTML is
      <div ref={box} class="sv-list mini-scroll-fade" role="group" aria-labelledby="sv-head">
        {rows.map((v) => {
          const kind = kindOf(v.kind), sheet = sheetOf(v, sheets), here = v.id === on?.id;
          const says = [...(sheet !== file.sheet ? [`On ${sheets[sheet]?.name || `Sheet ${sheet + 1}`}`] : []), ...(here && moved ? ["Changed since you saved it"] : [holds(v, kind.name)])].join(", ");
          return (
            <div key={v.id} class="sv-row" role="none" data-on={here ? "" : undefined}>
              <button type="button" role="menuitemradio" aria-checked={here} class="sv-open" data-view={v.id} data-line="" onClick={() => onOpen(v.id)} title={here && moved ? `Back to “${v.name}” as you saved it` : undefined}>
                <span class="sv-ic"><Icon name={kind.icon} size={15} /></span>
                <span class="sv-t"><span class="sv-name" data-cut-tip="">{v.name}</span><span class="sr-only">, </span><span class="sv-says" data-cut-tip="">{says}</span></span>
                {list.first === v.id && <span class="sv-first" title="The file opens with this view"><Icon name="pin" size={12} /><span class="sr-only">, the file opens with it</span></span>}
                {here && <span class="sv-check" aria-hidden="true">{moved ? <span class="view-dot" /> : <Icon name="check" size={14} />}</span>}
              </button>
              <button type="button" role="menuitem" aria-haspopup="menu" class="sv-more" aria-label={`More for ${v.name}`} title="More" onClick={() => onMore(v.id)}><Icon name="more" size={14} /></button>
            </div>
          );
        })}
      </div>
    ) : <p class="sv-none">Save how you see this table now, with its order and conditions, and come back to it in one press.</p>}
    <div class="sv-does">
      {on && moved && <Does icon="update" onClick={onUpdate}>Update “{on.name}”</Does>}
      {full ? <p class="sv-none">A file can have {MOST_VIEWS} saved views. Delete one to save another.</p>
        : <Does icon="plus" onClick={onNew}>{on ? "Save as a new view…" : "Save this view…"}</Does>}
      {on && <Does icon="grid" says="Every row, in the file’s own order" onClick={onPlain}>Plain table</Does>}
    </div>
  </>;
}
function Does({ icon, says, onClick, children }: { icon: string; says?: string; onClick: () => void; children: preact.ComponentChildren }) {
  return <button type="button" role="menuitem" class="sv-do" data-line="" onClick={onClick}><span class="sv-ic"><Icon name={icon} size={14} /></span><span class="sv-t"><span class="sv-name" data-cut-tip="">{children}</span>{says && <><span class="sr-only">, </span><span class="sv-says">{says}</span></>}</span></button>;
}

interface PageProps { desk: Desk; file: OpenFile; one: SavedView; kindOf: KindOf; canAct: () => boolean; onBack: () => void; onRename: () => void; onCopy: () => void; onDelete: () => void }
/** What one view holds, in full, and what can be done with it. */
export function SavedPage({ desk, file, one, kindOf, canAct, onBack, onRename, onCopy, onDelete }: PageProps) {
  const { saved } = desk, list = saved.of(file), sheets = file.table?.sheets ?? [], sheet = sheetOf(one, sheets), shown = file.sheets.get(sheet)?.shown, first = list.first === one.id, back = useRef<HTMLDivElement>(null), kind = kindOf(one.kind);
  useLayoutEffect(() => { back.current?.querySelector("button")?.focus({ preventScroll: true }); }, []);
  return <>
    <div ref={back} role="none"><button type="button" role="menuitem" class="sv-back" data-line="" onClick={onBack}><Icon name="left" size={14} /><span>Saved views</span></button></div>
    <div class="sv-card" role="none">
      <span class="sv-ic"><Icon name={kind.icon} size={15} /></span>
      <div class="sv-card-t"><b>{one.name}</b><span>{kind.name}{sheet !== file.sheet ? ` on ${sheets[sheet]?.name || `Sheet ${sheet + 1}`}` : ""}</span>
        {shown ? holdsAll(shown, one).map((t, i) => <span key={i}>{t}</span>) : <span>{holds(one, kind.name)}</span>}
      </div>
    </div>
    <MenuSep />
    <MenuItem icon="edit" onClick={onRename}>Rename…</MenuItem>
    <MenuItem icon="copy" disabled={list.views.length >= MOST_VIEWS} onClick={onCopy}>Duplicate</MenuItem>
    {stays(file) && <MenuItem icon="pin" check={first} onClick={() => { if (canAct()) saved.first(file, first ? undefined : one.id); }}>Open the file with this view</MenuItem>}
    <MenuSep />
    <MenuItem icon="trash" danger onClick={onDelete}>Delete</MenuItem>
  </>;
}

/** Asks for a name, with a good one there already: the first key replaces it. */
export function NameView({ desk, file, view, naming, kindOf, canAct, onClose }: { desk: Desk; file: OpenFile; view: SheetView; naming: Naming; kindOf: KindOf; canAct: () => boolean; onClose: () => void }) {
  const { saved } = desk, list = saved.of(file), id = naming.is === "rename" ? naming.id : undefined, one = list.views.find((v) => v.id === id), now = one ?? pack(view.shown, view), kind = kindOf(now.kind);
  const [name, setName] = useState(() => one?.name ?? freeName(list, suggestName(view.shown, view, kind.name))), [first, setFirst] = useState(false), [error, setError] = useState("");
  const box = useRef<HTMLDivElement>(null), finished = useRef(false);
  useLayoutEffect(() => { finished.current = false; return () => { finished.current = true; }; }, []);
  useEffect(() => { const frame = requestAnimationFrame(() => box.current?.querySelector("input")?.select()); return () => cancelAnimationFrame(frame); }, []);
  const close = () => { finished.current = true; onClose(); };
  const go = () => {
    if (finished.current || !canAct()) return;
    const current = saved.of(file);
    if (id && !current.views.some((v) => v.id === id)) { setError("This view is no longer there."); return; }
    const wrong = nameProblem(current, cleanName(name), id);
    if (wrong) { setError(wrong); return; }
    if (id) saved.rename(file, id, name); else if (!saved.save(name, first)) return;
    close();
  };
  const all = id ? [] : holdsAll(view.shown, now);
  return (
    <Dialog title={id ? "Rename view" : "Save this view"} width={400} onClose={close} footer={<><Button onClick={close}>Cancel</Button><Button kind="primary" onClick={go}>{id ? "Rename" : "Save view"}</Button></>}>
      <div ref={box}><Field label="Name" value={name} onInput={(v) => { setName(v.slice(0, LONGEST_NAME)); setError(""); }} onEnter={go} error={error || undefined} autoFocus /></div>
      {!id && <>
        <div class="sv-card sv-keeps"><span class="sv-ic"><Icon name={kind.icon} size={15} /></span><div class="sv-card-t"><b>{kind.name}</b>{all.length ? all.map((t, i) => <span key={i}>{t}</span>) : <span>Every row, in the order of the file</span>}</div></div>
        {stays(file) && <Checkbox checked={first} onChange={setFirst} label="Open the file with this view" />}
        <p class="hint">{stays(file) ? "Views stay on this device. The file itself does not change." : "This file is outside your workspace, so its views are here for as long as it is open. They go along when you save a copy."}</p>
      </>}
    </Dialog>
  );
}
