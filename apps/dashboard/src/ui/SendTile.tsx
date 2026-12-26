// "Move or copy to…" for one tile: the other dashboards, and whether it leaves this one. Opened from the tile's own menu and Edit widget.
import { useState } from "preact/hooks";
import { Popover, Segmented } from "@mini/kit";
import type { Store } from "../store";
import { sending } from "./ctx";
import { PageTile } from "./pageIcons";
import "../pages.css";

/** Whether there is anywhere for a tile to go. */
export const canSend = (store: Store): boolean => store.pages.several.value;

export function SendTile({ store }: { store: Store }) {
  const [how, setHow] = useState<"move" | "copy">("move");
  const s = sending.value, inst = s && store.doc.value?.items.find((i) => i.id === s.id);
  if (!s || !inst || !canSend(store)) return null;
  const others = store.pages.list.value.filter((p) => p.id !== store.page.value), close = () => { sending.value = null; };
  return (
    <Popover x={Math.max(8, Math.min(s.x, window.innerWidth - 268))} y={s.y} width={260} role="dialog" modal label={`Move or copy ${store.titleOf(inst)}`} onClose={close}>
      <div class="st">
        <Segmented<"move" | "copy"> label="What to do" kind="choice" value={how} onChange={setHow} items={[{ value: "move", label: "Move" }, { value: "copy", label: "Copy" }]} />
        <ul class="st-list">
          {others.map((p) => <li key={p.id}><button type="button" class="st-row" aria-label={`${how === "move" ? "Move" : "Copy"} to ${p.name}`} onClick={() => { close(); void store.send(inst.id, p.id, how === "copy"); }}><PageTile page={p} /><span class="dt-name">{p.name}</span></button></li>)}
        </ul>
      </div>
    </Popover>
  );
}
