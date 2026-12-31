// The person's own lists, like "Book club" or "Halloween": which of them a title is on, and one of them looked at, with how much of it
// is finished. A list is there as long as a title is on it.
import { BusyButton, Button, Chip, ChipGroup, Dialog, ErrorNote, Field, IconButton, MenuItem, Popover, RollingFigures, SETTLE_SM, useSettle } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { explain } from "./api";
import { useEscapeHere } from "./escapeHere";
import type { OwnList, Row } from "./rows";
import { fold, LIST_MAX } from "./title";

const MENU = 200;
const isOn = (row: Pick<Row, "lists">, name: string): boolean => !!row.lists?.some((l) => fold(l) === fold(name));

/** On a title's page: every list as a chip that is pressed when the title is on it, and a box for a new one. */
export function ListChips({ row, all, onChange }: { row: Row; all: readonly OwnList[]; onChange: (lists: string[]) => Promise<void> }) {
  const [adding, setAdding] = useState(false), [name, setName] = useState(""), box = useRef<HTMLElement>(null), was = useRef(false);
  // The keyboard goes into the box, and back to its button when the box goes.
  useEffect(() => { if (adding) box.current?.querySelector("input")?.focus(); else if (was.current) box.current?.querySelector<HTMLElement>(".wr-new-list")?.focus(); was.current = adding; }, [adding]);
  useEscapeHere(box, adding, () => { setAdding(false); setName(""); });
  const on = row.lists ?? [], toggle = (l: string) => void onChange(isOn(row, l) ? on.filter((x) => fold(x) !== fold(l)) : [...on, l]);
  const add = () => { const said = name.trim(); setAdding(false); setName(""); if (said && !isOn(row, said)) void onChange([...on, all.find((l) => fold(l.name) === fold(said))?.name ?? said]); };
  return (
    <section ref={box}><h3 class="lbl" id="wr-own">On your lists</h3>
      <div class="wr-own">
        {all.length > 0 && <ChipGroup labelledBy="wr-own">{all.map((l) => <Chip key={l.name} pressed={isOn(row, l.name)} onClick={() => toggle(l.name)}>{l.name}</Chip>)}</ChipGroup>}
        {adding ? <form class="wr-own-new" onSubmit={(e) => { e.preventDefault(); add(); }}>
          <Field ariaLabel="Name of the new list" value={name} onInput={(v) => setName(v.slice(0, LIST_MAX))} placeholder="Book club" onEnter={add} /><Button onClick={add}>Add</Button></form>
          : <Button size="sm" kind="ghost" icon="plus" class="wr-new-list" onClick={() => setAdding(true)}>New list</Button>}
      </div>
    </section>
  );
}

/** Over the titles while one list is looked at. */
export function ListCard({ list, onCopy, onRename, onRemove, onClose }: { list: OwnList; onCopy: () => void; onRename: () => void; onRemove: () => void; onClose: () => void }) {
  const card = useRef<HTMLElement>(null), [menu, setMenu] = useState<{ x: number; y: number } | null>(null), pick = (what: () => void) => () => { setMenu(null); what(); };
  useSettle(card, list.name, SETTLE_SM);
  return (
    <section ref={card} class="wr-list mini-home-card" aria-label={`List: ${list.name}`}>
      <div class="wr-list-words">
        <h2>{list.name}</h2>
        <p class="muted"><RollingFigures text={`${list.count} ${list.count === 1 ? "title" : "titles"}, ${list.finished} finished`} /></p>
        <span class="wr-bar" aria-hidden="true"><i style={{ inlineSize: `${Math.round((list.finished / list.count) * 100)}%` }} /></span>
      </div>
      <IconButton icon="more" label={`More for ${list.name}`} haspopup="menu" onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: Math.max(8, r.right - MENU), y: r.bottom + 4 }); }} />
      <IconButton icon="x" label="Show every list" onClick={onClose} />
      {menu && <Popover x={menu.x} y={menu.y} width={MENU} label={`More for ${list.name}`} onClose={() => setMenu(null)}>
        <MenuItem icon="edit" onClick={pick(onRename)}>Rename</MenuItem>
        <MenuItem icon="copy" onClick={pick(onCopy)}>Copy as text</MenuItem>
        <MenuItem icon="trash" onClick={pick(onRemove)}>Remove the list</MenuItem>
      </Popover>}
    </section>
  );
}

export function RenameDialog({ list, onRename, onClose }: { list: string; onRename: (to: string) => Promise<void>; onClose: () => void }) {
  const form = useRef<HTMLFormElement>(null), [name, setName] = useState(list), [busy, setBusy] = useState(false), [error, setError] = useState("");
  async function save() {
    if (busy) return;
    if (!name.trim()) { setError("Give the list a name, like “Book club”."); form.current?.querySelector("input")?.focus(); return; }
    setBusy(true); setError("");
    try { await onRename(name.trim()); } catch (e) { setError(explain(e)); setBusy(false); }
  }
  return (
    <Dialog title="Rename list" width={380} typed={[name]} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save()}>Rename</BusyButton></>}>
      <form ref={form} class="wr-form" onSubmit={(e) => { e.preventDefault(); void save(); }}><Field label="Name" value={name} onInput={(v) => { setName(v.slice(0, LIST_MAX)); setError(""); }} onEnter={() => void save()} autoFocus invalid={!!error && !name.trim()} describedBy="wr-rename-says" /><ErrorNote id="wr-rename-says" error={error} /></form>
    </Dialog>
  );
}
