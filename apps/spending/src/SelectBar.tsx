// What can be done with the entries that are chosen. It is there only while entries are being chosen, at the foot of the list, and stays in
// sight while the list scrolls.
import { Button, IconButton, MenuItem, Popover } from "@mini/kit";
import { useState } from "preact/hooks";
import type { EntryOut } from "./answers";
import { entriesWord } from "./importPlan";
import { type Desk, saveFile, signedOf, spending } from "./shared";

const MENU = 220;

export function SelectBar({ desk, picked, shown, deleting, onAll, onNone, onDone, remove }: {
  desk: Desk; picked: readonly EntryOut[]; /** How many are on screen. */ shown: number; deleting: boolean;
  onAll: () => void; onNone: () => void; onDone: () => void; remove: () => void;
}) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null), [moving, setBusy] = useState(false), busy = moving || deleting;
  const none = !picked.length, sum = desk.money.say(picked.reduce((n, e) => n + signedOf(e, desk.money), 0));
  const [first] = picked, same = first && picked.every((e) => e.category === first.category) ? first.category : null;

  async function move(category: string): Promise<void> {
    setMenu(null);
    setBusy(true);
    try {
      const r = await spending.call("spending.categories.set.v1", { entries: picked.map((e) => ({ id: e.id, category })) });
      onDone();
      desk.tell(r.message, r.undo);
      await desk.refresh();
    } catch (e) { desk.fail(e); } finally { setBusy(false); }
  }
  async function save(): Promise<void> {
    try {
      const f = await spending.call("spending.export.v1", { ids: picked.map((e) => e.id) });
      if (saveFile(f.name, f.csv)) desk.tell(`Saved ${entriesWord(f.rows)} as ${f.name}.`); else desk.fail(new Error("The file could not be saved from this window."));
    } catch (e) { desk.fail(e); }
  }

  return (
    <div class="pick-bar" role="toolbar" aria-label="Selected entries">
      <p class="pick-sum num" role="status">{deleting ? "Deleting…" : moving ? "Moving…" : none ? "Choose entries" : `${entriesWord(picked.length)}, ${sum}`}</p>
      <div class="pick-acts">
        <Button size="sm" kind="ghost" onClick={picked.length === shown ? onNone : onAll}>{picked.length === shown ? "Select none" : `Select all ${shown}`}</Button>
        <Button size="sm" haspopup="menu" expanded={!!menu} disabled={none || busy} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: r.left, y: r.top - 4 }); }}>Category</Button>
        <IconButton icon="download" label="Export selected as CSV" disabled={none} onClick={() => void save()} />
        <IconButton icon="trash" label="Delete selected" shortcut="Delete" disabled={none || busy} onClick={remove} />
        <Button size="sm" kind="primary" onClick={onDone}>Done</Button>
      </div>
      {menu && (
        <Popover label="Move to a category" x={menu.x} y={menu.y} up width={MENU} onClose={() => setMenu(null)}>
          {desk.setup.categories.filter((c) => !c.hidden).map((c) => <MenuItem key={c.id} check={c.name === same} onClick={() => void move(c.name)}>{c.name}</MenuItem>)}
        </Popover>
      )}
    </div>
  );
}
