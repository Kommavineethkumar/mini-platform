// A tile's own menu, outside edit mode: send what it says to another app, change it, take it off. One popover for the whole grid.
import { signal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import { MenuItem, MenuSep, Popover } from "@mini/kit";
import { asDashError } from "../client";
import { toTop } from "../core/doc";
import { isPin } from "../core/pins";
import { tileSend, type TileSend } from "../core/tileText";
import type { Instance } from "../core/types";
import type { Store } from "../store";
import { editing as editSignal, modal, openSending } from "./ctx";
import { canSend } from "./SendTile";
import { pinShown } from "./PinTiles";
import { ProjectItems } from "./ProjectTiles";
import { audience, redact } from "./Redacted";
import { canChooseTile } from "./tileChoice";
import { bringForward, canStack, membersOf, stackChoices } from "./Stack";

export const TILE_MENU_WIDTH = 210;
/** `pick`: the menu shows the widgets this one can share a spot with. */
const menu = signal<{ id: string; x: number; y: number; pick?: boolean } | null>(null);
export function openTileMenu(id: string, at: { x: number; y: number }): void { menu.value = { id, x: Math.max(8, at.x), y: Math.max(8, at.y) }; }
/** A menu shows about ten rows: eight widgets, the way back, and the way to the rest. */
const PICK_ROWS = 8;

/**
 * What a tile can hand to another app, or null. Only what the person sees in it now: a widget that shows less because someone
 * else may be looking, or that its app calls secret, sends nothing.
 */
export function sendable(store: Store, inst: Instance): TileSend | null {
  void audience.value; // subscribe: what may be read follows the audience
  if (!store.host.sendIntent) return null;
  // A pinned thing is sent as the tile shows it now: a live note with the words it has, not the ones it was pinned with.
  if (isPin(inst.ref)) { const p = pinShown() ? store.pins.current(inst) : null; return p && tileSend(p.kind === "note" ? { ...inst, input: { ...inst.input, text: p.text } } : inst, undefined, store.titleOf(inst)); }
  if (inst.ref.t === "builtin") return tileSend(inst, undefined, store.titleOf(inst));
  const st = store.state(inst.id).value, privacy = store.decl(inst)?.privacy;
  if (privacy === "secret" || st.data === undefined || st.data === null) return null;
  const r = redact(st.data, privacy);
  if (r.level !== "full") return null;
  const shown = r.data as { title?: string } | undefined;
  return tileSend(inst, shown, inst.title ?? shown?.title ?? store.titleOf(inst));
}

/** Mini's chooser says where it went, that nobody takes it, or that it failed; only no answer at all is left for us to say. */
export async function sendOn(store: Store, s: TileSend): Promise<void> {
  try { await store.host.sendIntent?.(s.intent, s.data, true); }
  catch (e) { store.say(`Couldn't send that: ${asDashError(e).message}`, "warn"); }
}

/** What to call a tile in words others may read: a pinned one is only Note or Page while its title must not show. */
const nameOf = (store: Store, inst: Instance): string => (isPin(inst.ref) && !pinShown() ? store.titleOf({ id: inst.id, ref: inst.ref, size: inst.size }) : store.titleOf(inst));

/** Take a tile off, with a way back in the notice. */
function takeOff(store: Store, inst: Instance): void {
  const title = nameOf(store, inst);
  store.remove(inst.id, title);
  store.did(`${title} removed.`);
}

export function TileMenu({ store }: { store: Store }) {
  const m = menu.value, gone = !!m && store.aside.value.has(m.id);
  useEffect(() => { if (gone) menu.value = null; }, [gone]);
  const inst = m && store.doc.value?.items.find((i) => i.id === m.id);
  if (!m || !inst || store.editing.value || gone) return null;
  const close = () => { menu.value = null; };
  const send = sendable(store, inst), canEdit = !store.fixed.value;
  const left = Math.max(8, Math.min(m.x, window.innerWidth - TILE_MENU_WIDTH - 8));
  const stacked = canEdit && !!membersOf(store, inst), name = nameOf(store, inst);
  const choices = canEdit && !stacked && canStack(store, inst) ? stackChoices(store, inst) : [];
  const share = (onto: Instance) => {
    close();
    if (!store.stackWith(inst.id, onto.id)) return;
    bringForward(inst, store.doc.value?.items.find((i) => i.id === inst.id)?.stack);
    store.did(`${name} shares a spot with ${store.titleOf(onto)}.`);
  };
  if (m.pick) return (
    <Popover x={left} y={m.y} width={TILE_MENU_WIDTH} label={`Share a spot: ${name}`} onClose={close}>
      <MenuItem icon="left" onClick={() => { menu.value = { ...m, pick: false }; }}>Back</MenuItem>
      <MenuSep />
      {choices.slice(0, PICK_ROWS).map((c) => <MenuItem key={c.id} onClick={() => share(c)}>{store.titleOf(c)}</MenuItem>)}
      {choices.length > PICK_ROWS && <MenuItem icon="more" onClick={() => { close(); editSignal.value = { id: inst.id, x: left, y: m.y }; }}>More in Edit widget…</MenuItem>}
    </Popover>
  );
  return (
    <Popover x={left} y={m.y} width={TILE_MENU_WIDTH} label={`More for ${nameOf(store, inst)}`} onClose={close}>
      {send && <MenuItem icon="send" onClick={() => { close(); void sendOn(store, send); }}>Send to…</MenuItem>}
      {send && canEdit && <MenuSep />}
      {canChooseTile(store, inst) && <MenuItem icon="sliders" onClick={() => { close(); modal.value = { t: "choices", id: inst.id }; }}>Choose what it shows…</MenuItem>}
      {canEdit && <MenuItem icon="edit" onClick={() => { close(); editSignal.value = { id: inst.id, x: left, y: m.y }; }}>Edit widget…</MenuItem>}
      {canEdit && toTop(store.doc.value?.items ?? [], inst.id) && <MenuItem icon="up" onClick={() => { close(); store.moveToTop(inst.id, nameOf(store, inst)); }}>Move to top</MenuItem>}
      {canSend(store) && <MenuItem icon="move" onClick={() => { close(); openSending(inst.id, left, m.y); }}>Move or copy to…</MenuItem>}
      {choices.length > 0 && <MenuItem icon="plus" onClick={() => { menu.value = { ...m, pick: true }; }}>Share a spot with…</MenuItem>}
      {stacked && <MenuItem icon="pin" onClick={() => { close(); const on = !inst.stackPin; store.pinInStack(inst.id, on); store.did(on ? `${name} stays in front.` : "The stack chooses again."); }}>{inst.stackPin ? "Unpin from the front" : "Pin in front"}</MenuItem>}
      {stacked && <MenuItem icon="popout" onClick={() => { close(); store.unstack(inst.id); store.did(`${name} has its own spot.`); }}>Take out of the stack</MenuItem>}
      <ProjectItems store={store} inst={inst} title={nameOf(store, inst)} done={close} />
      {canEdit && <MenuItem icon="trash" onClick={() => { close(); takeOff(store, inst); }}>Remove</MenuItem>}
    </Popover>
  );
}
