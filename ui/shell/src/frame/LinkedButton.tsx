// The count beside a pane's name when what it shows is linked to items of other apps. Nothing shows until something is; "Linked
// items" in View options, and in the command bar, starts one.
import { Icon } from "@mini/kit";
import { closeLinkedSheet, linkableOf, linkedNotes, linkedOf, linkedSheet, openLinkedSheet } from "../state/linkedItems";
import { paletteOpen, focused } from "../state/store";
import "./discussionButton.css";

/** One name for it everywhere: the menu, the command bar and the sheet. */
export const LINKED_ITEMS = "Linked items";
export const LINKED_COMMAND = "linked.items";

export function LinkedButton({ itemId }: { itemId: string }) {
  const v = linkableOf(itemId), items = (v && linkedOf(v)?.rows.length) || 0, notes = (v && linkedNotes(v)?.notes.length) || 0, n = items + notes;
  if (!v || !n) return null;
  const on = linkedSheet.value, open = !!on && on.appId === v.appId && on.key === v.key;
  const label = [items && `${items} linked ${items === 1 ? "item" : "items"}`, notes && `${notes} ${notes === 1 ? "note" : "notes"} about this`].filter(Boolean).join(", ");
  return (
    <button type="button" class="ph-talk" aria-label={label} title={label} aria-haspopup="dialog" aria-expanded={open} onClick={() => { if (open) closeLinkedSheet(); else openLinkedSheet(v); }}>
      <Icon name="link" size={14} /><span>{n > 99 ? "99+" : n}</span>
    </button>
  );
}

/** In the command bar while the pane in front shows an item that can be linked. */
export function linkedPaletteCommands() {
  const v = linkableOf(focused.value?.id);
  return v ? [{
    name: LINKED_COMMAND, title: `${LINKED_ITEMS} of ${v.title}`, sub: "What belongs with it in other apps",
    keywords: ["link", "linked", "related", "connect", "attach", "together", ...v.title.toLowerCase().split(/\s+/)], icon: "link", available: () => !!linkableOf(focused.value?.id),
  }] : [];
}
export function runLinkedCommand(): boolean {
  const v = linkableOf(focused.value?.id);
  if (!v) return false;
  paletteOpen.value = false;
  openLinkedSheet(v);
  return true;
}
